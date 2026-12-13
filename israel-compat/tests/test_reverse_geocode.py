"""Offline reverse-geocoding contract: verified proximity, not an invented address."""
import importlib.util
from pathlib import Path
from unittest.mock import patch
import sys
import unittest

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
spec = importlib.util.spec_from_file_location("reverse_bridge", HERE / "server.py")
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)

import reverse_address


class ReverseGeocodeTests(unittest.TestCase):
    def setUp(self):
        # Never call the live provider in deterministic tests.
        self.lookup = patch.object(bridge, "lookup_shared_address",
                                   return_value=("no_match", None))
        self.address_lookup = self.lookup.start()
        self.addCleanup(self.lookup.stop)

    def test_real_street_address_takes_precedence_over_stop(self):
        lat, lon = 31.8, 35.2
        result = reverse_address.normalize_address({
            "location": {"lat": lat, "lon": lon},
            "address": "רחוב לדוגמה 12, ירושלים",
            "street": "רחוב לדוגמה", "house_number": "12", "city": "ירושלים"
        }, lat, lon)
        self.address_lookup.return_value = ("matched", result)
        with patch.object(bridge, "query_stops") as stop_query:
            code, body = bridge.path_result("/geo/reverse", {
                "lat": [str(lat)], "lng": [str(lon)]})
        stop_query.assert_not_called()
        self.assertEqual(code, 200)
        self.assertEqual(body["address_status"], "matched")
        self.assertEqual(body["location"]["name"], "רחוב לדוגמה 12, ירושלים")
        self.assertEqual(body["location"]["source"], "israel_mot_address")
        self.assertEqual(body["location"]["precision"], "house")
        self.assertEqual(body["location"]["geometry"]["location"], {"lat": lat, "lng": lon})

    def test_no_match_and_provider_unavailable_are_distinct(self):
        for status in ("no_match", "unavailable"):
            self.address_lookup.return_value = (status, None)
            with self.subTest(status=status), patch.object(bridge, "query_stops", return_value=[]):
                code, body = bridge.path_result("/geo/reverse", {
                    "lat": ["31.8"], "lng": ["35.2"]})
            self.assertEqual(code, 200)
            self.assertEqual(body["address_status"], status)
            self.assertIsNone(body["location"])

    def test_outage_fallback_is_not_an_address(self):
        self.address_lookup.return_value = ("unavailable", None)
        with patch.object(bridge, "query_stops", return_value=[
                {"lat": 31.8, "lon": 35.2, "name_he": "ניסוי", "city": "ירושלים"}]):
            code, body = bridge.path_result("/geo/reverse", {
                "lat": ["31.8"], "lng": ["35.2"]})
        self.assertEqual(code, 200)
        self.assertEqual(body["address_status"], "unavailable")
        self.assertEqual(body["location"]["precision"], "nearby_stop")
        self.assertTrue(body["location"]["approximate"])

    def test_nearby_verified_stop_is_explicitly_approximate(self):
        candidate = {"lat": 31.81482, "lon": 35.19971,
                     "name_he": "ניסוי", "city": "ירושלים"}
        with patch.object(bridge, "query_stops", return_value=[candidate]):
            code, data = bridge.path_result("/geo/reverse", {
                "lat": ["31.81482"], "lng": ["35.19971"]})
        self.assertEqual(code, 200)
        self.assertEqual(data["location"]["source"], "verified_stop_catalog")
        self.assertEqual(data["location"]["name"], "ליד תחנת ניסוי, ירושלים")
        self.assertTrue(data["location"]["approximate"])
        self.assertEqual(data["location"]["distanceMeters"], 0)

    def test_far_away_stop_does_not_fake_an_address(self):
        with patch.object(bridge, "query_stops",
                          return_value=[{"lat": 31.82, "lon": 35.21,
                                         "name_he": "רחוקה", "city": "ירושלים"}]):
            code, data = bridge.path_result("/geo/reverse", {
                "lat": ["31.81482"], "lng": ["35.19971"]})
        self.assertEqual(code, 200)
        self.assertIsNone(data["location"])

    def test_no_stop_and_empty_name_are_not_addresses(self):
        for entries in ([], [{"lat": 31.81482, "lon": 35.19971, "name_he": ""}]):
            with self.subTest(entries=entries), patch.object(
                    bridge, "query_stops", return_value=entries):
                self.assertIsNone(bridge.path_result("/geo/reverse", {
                    "lat": ["31.81482"], "lng": ["35.19971"]})[1]["location"])

    def test_link_coordinates_resolve_against_bundled_catalog(self):
        # Coordinates from the reported Telegram journey. The exact point
        # stays untouched; only the approximate display label is derived.
        samples = [
            ("31.81482", "35.19971", "שיבת ציון/טללים"),
            ("31.77496", "35.21928", "קרן היסוד/אחד העם"),
        ]
        for lat, lng, stop in samples:
            with self.subTest(lat=lat, lng=lng):
                code, data = bridge.path_result("/geo/reverse", {
                    "lat": [lat], "lng": [lng]})
                self.assertEqual(code, 200)
                self.assertIn(stop, data["location"]["name"])
                self.assertTrue(data["location"]["approximate"])
                self.assertLessEqual(data["location"]["distanceMeters"], 150)

    def test_reject_bad_coordinates_before_catalog(self):
        for lat, lng in [("", "35"), ("NaN", "35"), ("Infinity", "35"),
                         ("90", "35"), ("31.8", "-1"), ("31", "200")]:
            with self.subTest(lat=lat, lng=lng), patch.object(
                    bridge, "query_stops") as db:
                code, _ = bridge.path_result("/geo/reverse", {
                    "lat": [lat], "lng": [lng]})
                self.assertEqual(code, 400)
                db.assert_not_called()
                self.address_lookup.assert_not_called()


class SharedAddressTests(unittest.TestCase):
    def setUp(self):
        reverse_address._recent.clear()

    def payload(self, **fields):
        return {"location": {"lat": 31.8, "lon": 35.2},
                "city": None, "street": None, "address": None, "house_number": None,
                **fields}

    def test_street_without_number_does_not_invent_one(self):
        result = reverse_address.normalize_address(self.payload(
            street="לינקולן", city="ירושלים"), 31.8, 35.2)
        self.assertEqual(result["name"], "לינקולן, ירושלים")
        self.assertEqual(result["precision"], "street")
        self.assertIsNone(result["house_number"])

    def test_unknown_label_and_empty_fields_are_no_match(self):
        self.assertIsNone(reverse_address.normalize_address(
            self.payload(address="כתובת לא ידועה"), 31.8, 35.2))

    def test_refuses_mismatched_point(self):
        self.assertIsNone(reverse_address.normalize_address(
            self.payload(street="דוגמה"), 31.81, 35.2))

    def test_existing_engine_called_with_original_point(self):
        from unittest.mock import AsyncMock
        fn = AsyncMock(return_value=self.payload(
            street="דוגמה", house_number="3", city="ירושלים"))
        with patch.object(reverse_address, "_shared_reverse", return_value=fn):
            status, result = reverse_address.lookup_shared_address(31.8, 35.2)
        fn.assert_awaited_once_with({"location": {"lat": 31.8, "lon": 35.2}})
        self.assertEqual(status, "matched")
        self.assertEqual(result["name"], "דוגמה 3, ירושלים")
        self.assertEqual(result["geometry"]["location"], {"lat": 31.8, "lng": 35.2})

    def test_missing_shared_engine_is_unavailable(self):
        with patch.object(reverse_address, "_shared_reverse", side_effect=ImportError):
            self.assertEqual(reverse_address.lookup_shared_address(31.8, 35.2),
                             ("unavailable", None))

    def test_no_match_does_not_claim_outage(self):
        from unittest.mock import AsyncMock
        with patch.object(reverse_address, "_shared_reverse", return_value=AsyncMock(
                return_value=self.payload())):
            self.assertEqual(reverse_address.lookup_shared_address(31.8, 35.2),
                             ("no_match", None))

    def test_provider_failure_is_unavailable_and_not_retried(self):
        from unittest.mock import AsyncMock
        fn = AsyncMock(side_effect=RuntimeError("provider unavailable"))
        with patch.object(reverse_address, "_shared_reverse", return_value=fn):
            self.assertEqual(reverse_address.lookup_shared_address(31.8, 35.2),
                             ("unavailable", None))
        fn.assert_awaited_once()

    def test_rate_budget_never_calls_provider_after_limit(self):
        from unittest.mock import AsyncMock
        fn = AsyncMock(return_value=self.payload())
        with patch.object(reverse_address, "_shared_reverse", return_value=fn), patch.object(
                reverse_address, "MAX_REQUESTS", 1):
            self.assertEqual(reverse_address.lookup_shared_address(31.8, 35.2),
                             ("no_match", None))
            self.assertEqual(reverse_address.lookup_shared_address(31.81, 35.2),
                             ("unavailable", None))
        fn.assert_awaited_once()


if __name__ == "__main__":
    unittest.main()
