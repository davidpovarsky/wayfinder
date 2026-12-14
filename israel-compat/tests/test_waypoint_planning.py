"""Regression tests for the deployed Comma waypoint contract preserved in Git."""
from datetime import datetime, timedelta
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from otp_adapter import plan_with_waypoints


class WaypointPlanningTests(unittest.TestCase):
    def request(self, **changes):
        q = {"fromPlace": ["31.812345678,35.201234567"],
             "toPlace": ["31.792345678,35.221234567"],
             "via": ["31.802345678,35.211234567"],
             "date": ["12-14-2026"], "time": ["9:00 AM"]}
        q.update(changes)
        return q

    def provider(self, calls, missing_at=None):
        def fetch(body):
            route = body["route"]
            origin = route["origin"]["coordinates"]
            destination = route["destination"]["coordinates"]
            options = route["options"]
            calls.append((origin, destination, options))
            if missing_at is not None and len(calls) == missing_at:
                return []
            if options["arrivalTime"] is not None:
                end = datetime.fromisoformat(options["arrivalTime"])
                start = end - timedelta(minutes=10)
            else:
                start = datetime.fromisoformat(options["departureTime"])
                end = start + timedelta(minutes=10)
            return [{"sections": [{"type": "walk",
                     "departure": {"time": start.isoformat(), "place": {"location": origin}},
                     "arrival": {"time": end.isoformat(), "place": {"location": destination}},
                     "travelSummary": {"duration": 600, "length": 300}}]}]
        return fetch

    def plan(self, q, fetch):
        return plan_with_waypoints(q, fetch, lambda _: [], lambda _: "")

    def test_departure_preserves_exact_waypoint_and_segment_order(self):
        calls = []
        result = self.plan(self.request(), self.provider(calls))
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0][1], {"lat": 31.802345678, "lng": 35.211234567})
        self.assertEqual(calls[1][0], calls[0][1])
        self.assertEqual(calls[0][2]["departureTime"], "2026-12-14T07:00:00.000Z")
        self.assertEqual(calls[1][2]["departureTime"], "2026-12-14T07:10:00.000Z")
        itinerary = result["plan"]["itineraries"][0]
        self.assertEqual(len(itinerary["legs"]), 2)
        self.assertEqual(itinerary["duration"], 1200)

    def test_arrive_by_queries_reverse_but_returns_chronological_legs(self):
        calls = []
        result = self.plan(self.request(arriveBy=["true"]), self.provider(calls))
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0][2]["arrivalTime"], "2026-12-14T07:00:00.000Z")
        self.assertEqual(calls[1][2]["arrivalTime"], "2026-12-14T06:50:00.000Z")
        itinerary = result["plan"]["itineraries"][0]
        self.assertEqual(itinerary["legs"][0]["from"]["lat"], 31.812345678)
        self.assertEqual(itinerary["legs"][-1]["to"]["lat"], 31.792345678)
        self.assertEqual(itinerary["legs"][0]["endTime"], itinerary["legs"][1]["startTime"])

    def test_missing_segment_never_returns_partial_journey_as_complete(self):
        calls = []
        result = self.plan(self.request(), self.provider(calls, missing_at=2))
        self.assertEqual(result["plan"]["itineraries"], [])
        self.assertEqual(len(calls), 2)

    def test_invalid_options_rejected_before_provider(self):
        for changes in [{"via": ["bad"]}, {"via": ["31.8,35.2"] * 4},
                        {"rank_by": ["bad"]}, {"max_results": ["6"]},
                        {"date": ["invalid"]}]:
            calls = []
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.plan(self.request(**changes), self.provider(calls))
            self.assertEqual(calls, [])


if __name__ == "__main__":
    unittest.main()
