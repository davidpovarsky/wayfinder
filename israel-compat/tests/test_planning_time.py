"""Wayfinder planning-time parity with the verified TransitIL 2.0.2 contract.

The fixtures exercise only the adapter. They never call the public MOT service.
See Asana 1221458138330333 for the original provider/browser time contract.
"""
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import otp_adapter


class FixedClock(datetime):
    @classmethod
    def now(cls, tz=None):
        instant = cls(2026, 12, 14, 7, 0, 0, tzinfo=timezone.utc)
        return instant.astimezone(tz) if tz else instant.replace(tzinfo=None)


class PlanningTimeContractTests(unittest.TestCase):
    def request(self, **changes):
        q = {"fromPlace": ["31.812345678,35.201234567"],
             "toPlace": ["31.792345678,35.221234567"],
             "date": ["12-14-2026"], "time": ["9:00 AM"]}
        q.update(changes)
        return q

    def payload(self, **changes):
        with patch("datetime.datetime", FixedClock):
            return otp_adapter.request_payload(self.request(**changes))[2]

    def test_selected_jerusalem_clock_serializes_utc_milliseconds(self):
        cases = [
            ("01-15-2027", "4:10 PM", "2027-01-15T14:10:00.000Z"),
            ("07-15-2027", "4:10 PM", "2027-07-15T13:10:00.000Z"),
            ("12-14-2026", "12:10 AM", "2026-12-13T22:10:00.000Z"),
            ("07-15-2027", "12:10 AM", "2027-07-14T21:10:00.000Z"),
        ]
        for day, clock, expected in cases:
            for arriving in (False, True):
                with self.subTest(day=day, clock=clock, arriving=arriving):
                    payload = self.payload(date=[day], time=[clock],
                                           arriveBy=[str(arriving).lower()])
                    options = payload["route"]["options"]
                    key = "arrivalTime" if arriving else "departureTime"
                    other = "departureTime" if arriving else "arrivalTime"
                    self.assertEqual(options[key], expected)
                    self.assertIsNone(options[other])
                    self.assertIsNone(payload["route"]["stop"])

    def test_departure_future_search_uses_sixty_minute_boundary(self):
        cases = [
            ("2026-12-14T08:50:00+02:00", False),
            ("2026-12-14T09:00:00+02:00", False),
            ("2026-12-14T09:10:00+02:00", False),
            ("2026-12-14T10:00:00+02:00", False),
            ("2026-12-14T10:00:00.001+02:00", True),
            ("2026-12-14T10:01:00+02:00", True),
        ]
        for instant, expected in cases:
            with self.subTest(instant=instant):
                payload = self.payload(_segment_at=[instant])
                self.assertEqual(payload["returnedRouteOptions"]["isFutureSearch"],
                                 expected)

    def test_arrive_by_is_future_search_even_before_now(self):
        payload = self.payload(time=["8:50 AM"], arriveBy=["true"])
        self.assertTrue(payload["returnedRouteOptions"]["isFutureSearch"])
        self.assertEqual(payload["route"]["options"]["arrivalTime"],
                         "2026-12-14T06:50:00.000Z")

    def test_now_keeps_the_same_instant_without_selected_clock(self):
        payload = self.payload(date=[""], time=[""])
        self.assertEqual(payload["route"]["options"]["departureTime"],
                         "2026-12-14T07:00:00.000Z")
        self.assertFalse(payload["returnedRouteOptions"]["isFutureSearch"])

    def test_connected_segment_instant_preserves_milliseconds(self):
        payload = self.payload(_segment_at=["2027-07-15T16:10:20.456+03:00"])
        self.assertEqual(payload["route"]["options"]["departureTime"],
                         "2027-07-15T13:10:20.456Z")

    def test_segment_time_must_have_an_explicit_offset(self):
        with self.assertRaises(ValueError):
            self.payload(_segment_at=["2027-07-15T16:10:20"])

    def test_waypoint_boundaries_keep_instant_and_cross_midnight(self):
        for arriving in (False, True):
            with self.subTest(arriving=arriving):
                calls = []
                def fetch(body):
                    options = body["route"]["options"]
                    key = "arrivalTime" if arriving else "departureTime"
                    calls.append(options[key])
                    requested = datetime.fromisoformat(options[key])
                    self.assertIsNotNone(requested.utcoffset())
                    start = requested - timedelta(minutes=10) if arriving else requested
                    end = requested if arriving else requested + timedelta(minutes=10)
                    return [{"sections": [{
                        "type": "walk",
                        "departure": {"time": start.isoformat(), "place": {
                            "location": body["route"]["origin"]["coordinates"]}},
                        "arrival": {"time": end.isoformat(), "place": {
                            "location": body["route"]["destination"]["coordinates"]}},
                        "travelSummary": {"duration": 600, "length": 300}
                    }]}]

                q = self.request(date=["12-14-2026"], time=["12:05 AM"],
                                 via=["31.802345678,35.211234567"],
                                 arriveBy=[str(arriving).lower()])
                result = otp_adapter.plan_with_waypoints(q, fetch, lambda _: [], lambda _: "")
                self.assertEqual(calls, [
                    "2026-12-13T22:05:00.000Z",
                    "2026-12-13T21:55:00.000Z" if arriving else "2026-12-13T22:15:00.000Z"
                ])
                itinerary = result["plan"]["itineraries"][0]
                self.assertEqual(itinerary["duration"], 1200)
                self.assertEqual(itinerary["legs"][0]["endTime"],
                                 itinerary["legs"][1]["startTime"])
                expected_boundary = int(datetime(2026, 12, 13, 22, 5,
                                                 tzinfo=timezone.utc).timestamp() * 1000)
                self.assertEqual(itinerary["endTime" if arriving else "startTime"],
                                 expected_boundary)


if __name__ == "__main__":
    unittest.main()
