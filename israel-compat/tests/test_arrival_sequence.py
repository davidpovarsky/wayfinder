"""MOT arrival-order contract, including the actual loopback HTTP consumer."""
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
SPEC = importlib.util.spec_from_file_location("arrival_sequence_bridge", HERE / "server.py")
bridge = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(bridge)

NOW = 1797235200000  # 2026-12-14T08:00:00Z
STOP = "mot:stop:5997:11622"


def observed_arrival(**overrides):
    return {
        "routeId": 33285, "routeName": "31", "staticTripId": 12345,
        "arrivalTime": "2026-12-14T08:02:00Z", "isRealTime": False,
        **overrides,
    }


class ArrivalSequenceTests(unittest.TestCase):
    def arrivals(self, rows):
        with patch.object(bridge, "ms", return_value=NOW):
            return bridge.get_arrivals({"stopTimes": rows}, 5997, STOP)

    def test_missing_and_null_remain_unknown(self):
        for row in [observed_arrival(), observed_arrival(stopOrder=None)]:
            with self.subTest(row=row):
                arrivals, _ = self.arrivals([row])
                self.assertEqual(len(arrivals), 1)
                self.assertIsNone(arrivals[0]["stopSequence"])
                self.assertIsNone(json.loads(json.dumps(arrivals))[0]["stopSequence"])

    def test_zero_and_positive_stop_order_are_preserved(self):
        for order in [0, 1, 23]:
            with self.subTest(order=order):
                arrivals, _ = self.arrivals([observed_arrival(stopOrder=order)])
                self.assertEqual(arrivals[0]["stopSequence"], order)
                self.assertIs(type(arrivals[0]["stopSequence"]), int)

    def test_malformed_stop_order_is_provider_error(self):
        for order in [True, False, -1, 1.5, "2", {}, []]:
            with self.subTest(order=order):
                with self.assertRaises(bridge.MOTUnavailable):
                    self.arrivals([observed_arrival(stopOrder=order)])

    def test_unknown_visits_of_same_trip_remain_distinct(self):
        arrivals, trips = self.arrivals([
            observed_arrival(),
            observed_arrival(arrivalTime="2026-12-14T08:12:00Z"),
        ])
        self.assertEqual(len(arrivals), 2)
        self.assertEqual(len(trips), 1)
        self.assertEqual(arrivals[0]["tripId"], arrivals[1]["tripId"])
        self.assertNotEqual(arrivals[0]["scheduledArrivalTime"],
                            arrivals[1]["scheduledArrivalTime"])
        self.assertEqual([a["stopSequence"] for a in arrivals], [None, None])

    def test_nested_stop_times_preserve_zero_and_unknown(self):
        rows = [observed_arrival(stopOrder=0), observed_arrival(stopOrder=None)]
        live = {"routesInStop": [{"routeId": 33285, "routeName": "31",
                "stops": [{"stopcode": 5997, "nextStopsTimes": rows}]}]}
        with patch.object(bridge, "ms", return_value=NOW):
            arrivals, _ = bridge.get_arrivals(live, 5997, STOP)
        self.assertEqual([a["stopSequence"] for a in arrivals], [0, None])

    def test_http_reports_malformed_provider_order_as_unavailable(self):
        raw = {"stopTimes": [observed_arrival(stopOrder=True)]}
        with patch.object(bridge, "ms", return_value=NOW), \
             patch.object(bridge, "stop_and_routes", return_value=({"id": STOP}, [], [])), \
             patch.object(bridge, "stop_details", return_value=raw), \
             patch.object(bridge.Handler, "log_message"):
            server = bridge.ThreadingHTTPServer(("127.0.0.1", 0), bridge.Handler)
            thread = threading.Thread(target=server.serve_forever,
                                      kwargs={"poll_interval": 0.01}, daemon=True)
            thread.start()
            try:
                url = (f"http://127.0.0.1:{server.server_port}/api/where/"
                       f"arrivals-and-departures-for-stop/{STOP}.json")
                with self.assertRaises(HTTPError) as raised:
                    urlopen(url, timeout=2)
                self.assertEqual(raised.exception.code, 503)
                with raised.exception as response:
                    self.assertIn("error", json.load(response))
            finally:
                server.shutdown()
                server.server_close()
                thread.join(timeout=2)
                self.assertFalse(thread.is_alive())


if __name__ == "__main__":
    unittest.main()
