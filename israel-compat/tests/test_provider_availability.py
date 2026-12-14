"""Public loopback regressions for unavailable MOT data versus explicit empty data."""
import importlib.util
import json
from pathlib import Path
import sys
import threading
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import urlopen

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
SPEC = importlib.util.spec_from_file_location("provider_availability_bridge", HERE / "server.py")
bridge = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(bridge)

STOP = "mot:stop:5997:11622"
LOCAL_STOP = {"stop_code": 5997, "stop_id": 11622, "name_he": "Test stop",
              "lat": 31.8, "lon": 35.2}
ROUTE = {"routeId": 33285, "routeDesc": "15031-1-0", "routeName": "31",
         "routeLongName": "Test destination"}
ARRIVALS_PATH = f"/api/where/arrivals-and-departures-for-stop/{STOP}.json"


class ProviderAvailabilityTests(unittest.TestCase):
    def setUp(self):
        self.routes_patch = patch.object(bridge, "_known_routes", {})
        self.routes_patch.start()
        self.addCleanup(self.routes_patch.stop)

    def request(self, path):
        with patch.object(bridge.Handler, "log_message"):
            server = bridge.ThreadingHTTPServer(("127.0.0.1", 0), bridge.Handler)
            thread = threading.Thread(target=server.serve_forever,
                                      kwargs={"poll_interval": 0.01}, daemon=True)
            thread.start()
            try:
                try:
                    response = urlopen(f"http://127.0.0.1:{server.server_port}{path}", timeout=2)
                except HTTPError as error:
                    response = error
                with response:
                    return response.status, json.load(response)
            finally:
                server.shutdown()
                server.server_close()
                thread.join(timeout=2)
                self.assertFalse(thread.is_alive())

    def assert_unavailable(self, status, body):
        self.assertEqual(status, 503)
        self.assertIn("error", body)
        self.assertNotIn("data", body)

    def test_search_outage_does_not_return_cached_matches_as_success(self):
        bridge._known_routes["mot:route:33285"] = bridge.route_summary(ROUTE)
        with patch.object(bridge, "fetch_mot", side_effect=bridge.MOTUnavailable("offline")) as fetch:
            status, body = self.request("/api/where/routes-for-location.json?query=31")
        self.assert_unavailable(status, body)
        fetch.assert_called_once()
        self.assertIn("mot:route:33285", bridge._known_routes)

    def test_confirmed_empty_search_does_not_resurrect_old_cached_matches(self):
        bridge._known_routes["mot:route:33285"] = bridge.route_summary(ROUTE)
        with patch.object(bridge, "fetch_mot", return_value=[]):
            status, body = self.request("/api/where/routes-for-location.json?query=31")
        self.assertEqual(status, 200)
        self.assertEqual(body["data"]["list"], [])

    def test_search_uses_provider_matches_without_an_extra_name_filter(self):
        other = {**ROUTE, "routeId": 10459}
        bridge._known_routes["mot:route:10459"] = bridge.route_summary(other)
        with patch.object(bridge, "fetch_mot", return_value=[ROUTE]):
            status, body = self.request("/api/where/routes-for-location.json?query=operator")
        self.assertEqual(status, 200)
        self.assertEqual([r["id"] for r in body["data"]["list"]], ["mot:route:33285"])

    def test_missing_or_malformed_search_collection_is_unavailable(self):
        for data in [None, {}, "bad", [None]]:
            with self.subTest(data=data), patch.object(bridge, "fetch_mot", return_value=data):
                self.assert_unavailable(*self.request(
                    "/api/where/routes-for-location.json?query=31"))

    def test_catalog_route_list_without_a_query_remains_local(self):
        bridge._known_routes["mot:route:33285"] = bridge.route_summary(ROUTE)
        with patch.object(bridge, "fetch_mot") as fetch:
            status, body = self.request("/api/where/routes-for-location.json")
        self.assertEqual(status, 200)
        self.assertEqual([r["id"] for r in body["data"]["list"]], ["mot:route:33285"])
        fetch.assert_not_called()

    def test_primary_arrivals_outage_is_reported_once_without_a_retry(self):
        with patch.object(bridge, "lookup_stop", return_value=LOCAL_STOP), \
             patch.object(bridge, "stop_details", side_effect=bridge.MOTUnavailable("offline")) as fetch:
            status, body = self.request(ARRIVALS_PATH)
        self.assert_unavailable(status, body)
        fetch.assert_called_once_with(5997)

    def test_missing_primary_arrival_collections_are_unavailable(self):
        for data in [None, [], {}, {"routesInStop": None}]:
            with self.subTest(data=data), \
                 patch.object(bridge, "lookup_stop", return_value=LOCAL_STOP), \
                 patch.object(bridge, "stop_details", return_value=data):
                self.assert_unavailable(*self.request(ARRIVALS_PATH))

    def test_confirmed_empty_arrivals_remain_success_and_share_one_stop_snapshot(self):
        raw = {"routesInStop": [], "stopTimes": []}
        with patch.object(bridge, "lookup_stop", return_value=LOCAL_STOP), \
             patch.object(bridge, "stop_details", return_value=raw) as fetch:
            status, body = self.request(ARRIVALS_PATH)
        self.assertEqual(status, 200)
        self.assertEqual(body["data"]["entry"]["arrivalsAndDepartures"], [])
        fetch.assert_called_once_with(5997)

    def test_static_stop_metadata_remains_available_offline(self):
        with patch.object(bridge, "lookup_stop", return_value=LOCAL_STOP), \
             patch.object(bridge, "stop_details", side_effect=bridge.MOTUnavailable("offline")):
            status, body = self.request(f"/api/where/stop/{STOP}.json")
        self.assertEqual(status, 200)
        self.assertEqual(body["data"]["entry"]["name"], LOCAL_STOP["name_he"])

    def test_per_route_arrivals_outage_is_not_an_empty_timetable(self):
        with patch.object(bridge, "lookup_stop", return_value=LOCAL_STOP), \
             patch.object(bridge, "stop_details", return_value={"routesInStop": [ROUTE]}), \
             patch.object(bridge, "fetch_mot", side_effect=bridge.MOTUnavailable("offline")) as fetch:
            status, body = self.request(ARRIVALS_PATH)
        self.assert_unavailable(status, body)
        fetch.assert_called_once()

    def test_partial_route_failure_is_not_reported_as_a_complete_arrival_list(self):
        second = {**ROUTE, "routeId": 10459, "routeDesc": "15064-1-0"}
        def response(_which, _endpoint, *, body, ttl):
            if body["routeDesc"] == ROUTE["routeDesc"]:
                return {"5997": {"stopTimes": []}}
            raise bridge.MOTUnavailable("second route offline")
        with patch.object(bridge, "lookup_stop", return_value=LOCAL_STOP), \
             patch.object(bridge, "stop_details", return_value={"routesInStop": [ROUTE, second]}), \
             patch.object(bridge, "fetch_mot", side_effect=response):
            self.assert_unavailable(*self.request(ARRIVALS_PATH))

    def test_confirmed_empty_per_route_times_remain_success(self):
        with patch.object(bridge, "lookup_stop", return_value=LOCAL_STOP), \
             patch.object(bridge, "stop_details", return_value={"routesInStop": [ROUTE]}), \
             patch.object(bridge, "fetch_mot", return_value={"5997": {"stopTimes": []}}):
            status, body = self.request(ARRIVALS_PATH)
        self.assertEqual(status, 200)
        self.assertEqual(body["data"]["entry"]["arrivalsAndDepartures"], [])

    def test_missing_per_route_time_collection_is_unavailable(self):
        for data in [None, {}, {"5997": None}, {"5997": {}},
                     {"5997": {"stopTimes": None}}, {"5997": {"stopTimes": [None]}}]:
            with self.subTest(data=data), \
                 patch.object(bridge, "lookup_stop", return_value=LOCAL_STOP), \
                 patch.object(bridge, "stop_details", return_value={"routesInStop": [ROUTE]}), \
                 patch.object(bridge, "fetch_mot", return_value=data):
                self.assert_unavailable(*self.request(ARRIVALS_PATH))

    def test_falsey_route_collections_are_invalid_even_with_valid_stop_times(self):
        for routes in [0, False, {}, ""]:
            with self.subTest(routes=routes), \
                 patch.object(bridge, "lookup_stop", return_value=LOCAL_STOP), \
                 patch.object(bridge, "stop_details", return_value={
                     "routesInStop": routes, "stopTimes": []}):
                self.assert_unavailable(*self.request(ARRIVALS_PATH))

    def test_invalid_top_level_stop_times_are_rejected_even_with_valid_routes(self):
        for times in [0, False, {}, "", [None], ["bad"], [3]]:
            with self.subTest(times=times), \
                 patch.object(bridge, "lookup_stop", return_value=LOCAL_STOP), \
                 patch.object(bridge, "stop_details", return_value={
                     "routesInStop": [], "stopTimes": times}):
                self.assert_unavailable(*self.request(ARRIVALS_PATH))

    def test_null_collection_can_use_another_explicitly_valid_collection(self):
        for raw in [{"routesInStop": None, "stopTimes": []},
                    {"routesInStop": [], "stopTimes": None},
                    {"stopTimes": []}]:
            with self.subTest(raw=raw), \
                 patch.object(bridge, "lookup_stop", return_value=LOCAL_STOP), \
                 patch.object(bridge, "stop_details", return_value=raw) as fetch:
                status, body = self.request(ARRIVALS_PATH)
                self.assertEqual(status, 200)
                self.assertEqual(body["data"]["entry"]["arrivalsAndDepartures"], [])
                fetch.assert_called_once_with(5997)


if __name__ == "__main__":
    unittest.main()
