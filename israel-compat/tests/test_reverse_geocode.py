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


class ReverseGeocodeTests(unittest.TestCase):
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


if __name__ == "__main__":
    unittest.main()
