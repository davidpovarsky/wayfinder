"""Consume the existing, read-only TransitIL/Comma address engine on the same host.

No new geocoding provider, credentials, HTTP authentication bypass, or remote
module loading. Production owns /opt/transit-shared. A missing shared runtime
is explicitly unavailable, never proof that an address does not exist.
"""
import asyncio
from collections import deque
from functools import lru_cache
import importlib
import math
from pathlib import Path
import sys
import threading
import time

SHARED_DIR = Path("/opt/transit-shared")
WINDOW_SECONDS = 60
MAX_REQUESTS = 20
_MAX_IN_FLIGHT = 2
_gate = threading.BoundedSemaphore(_MAX_IN_FLIGHT)
_lock = threading.Lock()
_recent = deque()


@lru_cache(maxsize=1)
def _shared_reverse():
    # This is an existing root-owned installation, not a user-supplied path.
    expected = SHARED_DIR / "transit_intelligence.py"
    if not expected.is_file():
        raise ImportError("Shared TransitIL engine is not installed")
    with _lock:
        sys.path.insert(0, str(SHARED_DIR))
        try:
            shared = importlib.import_module("transit_shared")
            engine = importlib.import_module("transit_intelligence")
        finally:
            sys.path.remove(str(SHARED_DIR))
        if (Path(shared.__file__).resolve() != (SHARED_DIR / "transit_shared.py").resolve()
                or Path(engine.__file__).resolve() != expected.resolve()):
            raise ImportError("Unexpected shared TransitIL module origin")
        return engine.reverse


def _text(value):
    if not isinstance(value, (str, int)) or isinstance(value, bool):
        return ""
    text = str(value).strip()
    if len(text) > 300 or text in ("כתובת לא ידועה", "Unknown address", "unknown", "None"):
        return ""
    return text


def normalize_address(result, lat, lon):
    """Keep the requested coordinates; display only fields from the shared engine."""
    if not isinstance(result, dict):
        return None
    point = result.get("location")
    if not isinstance(point, dict):
        return None
    if point.get("lat") != lat or point.get("lon") != lon:
        return None
    street = _text(result.get("street"))
    city = _text(result.get("city"))
    number = _text(result.get("house_number"))
    label = _text(result.get("address"))
    if not (street or city or label):
        return None
    if street:
        street_label = " ".join(filter(None, (street, number)))
        label = ", ".join(filter(None, (street_label, city)))
        precision = "house" if number else "street"
    elif label:
        # Keep a named place rather than inventing a street or number.
        precision = "place"
    else:
        label, precision = city, "city"
    return {
        "name": label,
        "formatted_address": label,
        "source": "israel_mot_address",
        "precision": precision,
        "approximate": precision != "house",
        "street": street or None,
        "house_number": number or None,
        "city": city or None,
        "geometry": {"location": {"lat": lat, "lng": lon}},
    }


def lookup_shared_address(lat, lon):
    if not (math.isfinite(lat) and math.isfinite(lon) and 29 <= lat <= 34 and 34 <= lon <= 37):
        return "no_match", None
    try:
        reverse = _shared_reverse()
    except (ImportError, OSError, AttributeError):
        return "unavailable", None
    if not _gate.acquire(blocking=False):
        return "unavailable", None
    try:
        with _lock:
            now = time.monotonic()
            while _recent and now - _recent[0] >= WINDOW_SECONDS:
                _recent.popleft()
            if len(_recent) >= MAX_REQUESTS:
                return "unavailable", None
            _recent.append(now)
        try:
            result = asyncio.run(asyncio.wait_for(
                reverse({"location": {"lat": lat, "lon": lon}}), timeout=9.0
            ))
        except Exception:
            # Provider denial, rate limiting and network outages are not no-match.
            # Do not retry or switch to a different provider.
            return "unavailable", None
        if (not isinstance(result, dict)
                or result.get("location") != {"lat": lat, "lon": lon}):
            return "unavailable", None
        normalized = normalize_address(result, lat, lon)
        return ("matched", normalized) if normalized else ("no_match", None)
    finally:
        _gate.release()
