/* eslint-disable no-restricted-syntax */
import { describe, it, expect, vi } from 'vitest';
import * as navigation from '$app/navigation';
import * as environment from '$app/environment';
import {
	formatCoord,
	parseCoord,
	parseTripParams,
	parseTripScheduleParams,
	applyTripParams,
	removeTripParams,
	hasTripParams,
	clearTripUrl
} from '../urlState';

vi.mock('$app/navigation', () => ({
	replaceState: vi.fn()
}));

describe('formatCoord', () => {
	it('rounds to 5 decimal places', () => {
		expect(formatCoord({ lat: 32.715739, lng: -117.161084 })).toBe('32.71574,-117.16108');
	});

	it('keeps the equator and prime meridian (0 values)', () => {
		expect(formatCoord({ lat: 0, lng: 0 })).toBe('0,0');
	});

	it('returns null for missing or invalid coords', () => {
		expect(formatCoord(null)).toBeNull();
		expect(formatCoord(undefined)).toBeNull();
		expect(formatCoord({ lat: 91, lng: 0 })).toBeNull();
		expect(formatCoord({ lat: 0, lng: 181 })).toBeNull();
		expect(formatCoord({ lat: NaN, lng: 0 })).toBeNull();
		expect(formatCoord({ lat: 'x', lng: 0 })).toBeNull();
	});
});

describe('parseCoord', () => {
	it('parses a valid "lat,lng" string', () => {
		expect(parseCoord('32.71574,-117.16108')).toEqual({ lat: 32.71574, lng: -117.16108 });
	});

	it('returns null for malformed input', () => {
		expect(parseCoord('')).toBeNull();
		expect(parseCoord(null)).toBeNull();
		expect(parseCoord('32.71574')).toBeNull();
		expect(parseCoord('32.71574,-117,5')).toBeNull();
		expect(parseCoord('abc,def')).toBeNull();
	});

	it('returns null for out-of-range coordinates', () => {
		expect(parseCoord('200,0')).toBeNull();
		expect(parseCoord('0,200')).toBeNull();
	});

	it('rejects trailing garbage instead of truncating it like parseFloat would', () => {
		// parseFloat('47.6xyz') === 47.6, which would silently reinterpret a
		// corrupted-but-in-range link as valid. Number() must reject it outright.
		expect(parseCoord('47.6xyz,-122.3junk')).toBeNull();
		expect(parseCoord('47.6,-122.3 ')).toEqual({ lat: 47.6, lng: -122.3 });
	});

	it('rejects a missing endpoint around the comma', () => {
		expect(parseCoord(',-117.1')).toBeNull();
		expect(parseCoord('32.7,')).toBeNull();
		expect(parseCoord(' , ')).toBeNull();
	});
});

describe('parseTripParams', () => {
	it('returns a restored trip when from and to are present', () => {
		const params = new URLSearchParams('from=32.7,-117.1&to=32.8,-117.2&fromName=Home&toName=Work');
		expect(parseTripParams(params)).toEqual({
			selectedFrom: { lat: 32.7, lng: -117.1 },
			selectedTo: { lat: 32.8, lng: -117.2 },
			fromPlace: 'Home',
			toPlace: 'Work'
		});
	});

	it('falls back to the formatted coord when names are missing', () => {
		const params = new URLSearchParams('from=32.7,-117.1&to=32.8,-117.2');
		const result = parseTripParams(params);
		expect(result.fromPlace).toBe('32.7,-117.1');
		expect(result.toPlace).toBe('32.8,-117.2');
	});

	it('returns null when either endpoint is missing or invalid', () => {
		expect(parseTripParams(new URLSearchParams('from=32.7,-117.1'))).toBeNull();
		expect(parseTripParams(new URLSearchParams('to=32.8,-117.2'))).toBeNull();
		expect(parseTripParams(new URLSearchParams('from=bad&to=32.8,-117.2'))).toBeNull();
		expect(parseTripParams(new URLSearchParams())).toBeNull();
		expect(parseTripParams(null)).toBeNull();
	});
});

describe('shared trip departure/arrival schedule', () => {
	it('parses Israel-local date/time and optional arriveBy', () => {
		expect(parseTripScheduleParams(new URLSearchParams('date=2026-11-08&time=09:30'))).toEqual({
			departureType: 'departAt',
			departureDate: '2026-11-08',
			departureTime: '09:30'
		});
		expect(
			parseTripScheduleParams(new URLSearchParams('departAt=2026-11-08T09:30&arriveBy=true'))
		).toEqual({
			departureType: 'arriveBy',
			departureDate: '2026-11-08',
			departureTime: '09:30'
		});
		expect(parseTripScheduleParams(new URLSearchParams())).toBeUndefined();
	});

	it('rejects incomplete, impossible and ambiguous timestamp values', () => {
		for (const query of [
			'date=2026-11-08',
			'time=09:30',
			'date=2026-11-08&time=9:30',
			'date=2026-11-08&time=24:00',
			'date=2026-11-08&time=09:60',
			'date=2026-02-29&time=09:30',
			'date=2026-11-31&time=09:30',
			'date=2026-11-08&time=09:30%2B02%3A00',
			'departAt=2026-11-08T09:30Z',
			'departAt=2026-11-08T09:30%2B02%3A00',
			'date=2026-11-08&time=09:30&arriveBy=maybe',
			'departAt=2026-11-08T09:30&time=09:30'
		]) {
			expect(parseTripScheduleParams(new URLSearchParams(query)), query).toBeNull();
		}
		expect(parseTripScheduleParams(new URLSearchParams('date=2028-02-29&time=00:00'))).toEqual({
			departureType: 'departAt',
			departureDate: '2028-02-29',
			departureTime: '00:00'
		});
	});

	it('parses a full scheduled route link while keeping old links compatible', () => {
		const loc = 'from=31.816586,35.202785&to=31.788564,35.224251';
		expect(parseTripParams(new URLSearchParams(loc))).not.toHaveProperty('departureType');
		expect(parseTripParams(new URLSearchParams(loc + '&date=2026-11-08&time=09:30'))).toMatchObject(
			{
				selectedFrom: { lat: 31.816586, lng: 35.202785 },
				departureType: 'departAt',
				departureDate: '2026-11-08',
				departureTime: '09:30'
			}
		);
		expect(parseTripParams(new URLSearchParams(loc + '&date=2026-11-31&time=09:30'))).toBeNull();
	});

	it('writes, reads and clears the scheduled time with other trip URL state', () => {
		const url = new URL('https://example.org/?keep=yes');
		const trip = {
			selectedFrom: { lat: 31.8, lng: 35.2 },
			selectedTo: { lat: 31.79, lng: 35.23 },
			departureType: 'arriveBy',
			departureDate: '2026-11-08',
			departureTime: '09:30'
		};
		applyTripParams(url, trip);
		expect(url.searchParams.get('date')).toBe('2026-11-08');
		expect(url.searchParams.get('time')).toBe('09:30');
		expect(url.searchParams.get('arriveBy')).toBe('true');
		expect(parseTripParams(url.searchParams)).toMatchObject({
			departureType: 'arriveBy',
			departureDate: '2026-11-08',
			departureTime: '09:30'
		});
		applyTripParams(url, { ...trip, departureType: 'now' });
		expect(url.searchParams.has('date')).toBe(false);
		expect(url.searchParams.has('time')).toBe(false);
		expect(url.searchParams.has('arriveBy')).toBe(false);
		applyTripParams(url, trip);
		removeTripParams(url);
		expect(url.searchParams.get('keep')).toBe('yes');
		for (const key of ['from', 'to', 'fromName', 'toName', 'date', 'time', 'departAt', 'arriveBy'])
			expect(url.searchParams.has(key)).toBe(false);
	});
});

describe('applyTripParams', () => {
	it('writes from, to, and names', () => {
		const url = new URL('https://example.com/');
		applyTripParams(url, {
			selectedFrom: { lat: 32.7, lng: -117.1 },
			selectedTo: { lat: 32.8, lng: -117.2 },
			fromPlace: 'Home',
			toPlace: 'Work'
		});
		expect(url.searchParams.get('from')).toBe('32.7,-117.1');
		expect(url.searchParams.get('to')).toBe('32.8,-117.2');
		expect(url.searchParams.get('fromName')).toBe('Home');
		expect(url.searchParams.get('toName')).toBe('Work');
	});

	it('round-trips through parseTripParams, rounding to 5 decimal places on write', () => {
		const url = new URL('https://example.com/');
		// Deliberately un-rounded (6+ decimal places) input, so this actually
		// exercises applyTripParams's rounding instead of asserting a
		// losslessness that only holds for already-rounded coordinates.
		applyTripParams(url, {
			selectedFrom: { lat: 32.715739, lng: -117.161084 },
			selectedTo: { lat: 32.800001, lng: -117.200009 },
			fromPlace: 'A',
			toPlace: 'B'
		});
		expect(parseTripParams(url.searchParams)).toEqual({
			selectedFrom: { lat: 32.71574, lng: -117.16108 },
			selectedTo: { lat: 32.8, lng: -117.20001 },
			fromPlace: 'A',
			toPlace: 'B'
		});
	});

	it('preserves exact Israel trip coordinates when requested', () => {
		const url = new URL('https://example.com/');
		const from = { lat: 31.812345678, lng: 35.201234567 };
		const to = { lat: 31.792345678, lng: 35.221234567 };
		applyTripParams(url, {
			selectedFrom: from,
			selectedTo: to,
			fromPlace: 'A',
			toPlace: 'B',
			preserveCoordinates: true
		});
		expect(parseTripParams(url.searchParams)).toEqual({
			selectedFrom: from,
			selectedTo: to,
			fromPlace: 'A',
			toPlace: 'B'
		});
	});

	it('does not write anything when coordinates are invalid', () => {
		const url = new URL('https://example.com/');
		applyTripParams(url, { selectedFrom: null, selectedTo: { lat: 32.8, lng: -117.2 } });
		expect(url.searchParams.has('from')).toBe(false);
		expect(url.searchParams.has('to')).toBe(false);
	});

	it('clears name params when labels are absent', () => {
		const url = new URL('https://example.com/?fromName=Old&toName=Stale');
		applyTripParams(url, {
			selectedFrom: { lat: 32.7, lng: -117.1 },
			selectedTo: { lat: 32.8, lng: -117.2 }
		});
		expect(url.searchParams.has('fromName')).toBe(false);
		expect(url.searchParams.has('toName')).toBe(false);
	});
});

describe('removeTripParams', () => {
	it('strips every trip param but leaves others intact', () => {
		const url = new URL('https://example.com/?from=1,1&to=2,2&fromName=A&toName=B&lat=32&lng=-117');
		removeTripParams(url);
		expect(url.searchParams.has('from')).toBe(false);
		expect(url.searchParams.has('to')).toBe(false);
		expect(url.searchParams.has('fromName')).toBe(false);
		expect(url.searchParams.has('toName')).toBe(false);
		expect(url.searchParams.get('lat')).toBe('32');
		expect(url.searchParams.get('lng')).toBe('-117');
	});
});

describe('hasTripParams', () => {
	it('returns true when from or to is present, even if unparsable', () => {
		expect(hasTripParams(new URLSearchParams('from=bad&to=32.8,-117.2'))).toBe(true);
		expect(hasTripParams(new URLSearchParams('from=1,1'))).toBe(true);
		expect(hasTripParams(new URLSearchParams('to=1,1'))).toBe(true);
	});

	it('returns false when neither is present', () => {
		expect(hasTripParams(new URLSearchParams())).toBe(false);
		expect(hasTripParams(new URLSearchParams('lat=32&lng=-117'))).toBe(false);
		expect(hasTripParams(null)).toBe(false);
	});
});

describe('clearTripUrl', () => {
	it('returns early without calling replaceState when browser is false', () => {
		clearTripUrl('https://example.com/?from=1,1&to=2,2');
		expect(navigation.replaceState).not.toHaveBeenCalled();
	});

	it('removes trip params and calls replaceState when browser is true', () => {
		vi.spyOn(environment, 'browser', 'get').mockReturnValue(true);
		clearTripUrl('https://example.com/?from=1,1&to=2,2&fromName=Home&toName=Work&keep=1');

		expect(navigation.replaceState).toHaveBeenCalled();
		const url = navigation.replaceState.mock.calls.at(-1)[0];
		expect(url.searchParams.has('from')).toBe(false);
		expect(url.searchParams.has('to')).toBe(false);
		expect(url.searchParams.has('fromName')).toBe(false);
		expect(url.searchParams.has('toName')).toBe(false);
		expect(url.searchParams.get('keep')).toBe('1');
	});

	it('defaults to window.location.href when url argument is omitted', () => {
		vi.spyOn(environment, 'browser', 'get').mockReturnValue(true);
		window.history.pushState({}, '', '/stops/42?from=1,1&to=2,2&keep=1');
		clearTripUrl();

		expect(navigation.replaceState).toHaveBeenCalled();
		const url = navigation.replaceState.mock.calls.at(-1)[0];
		expect(url.pathname).toBe('/stops/42');
		expect(url.searchParams.has('from')).toBe(false);
		expect(url.searchParams.has('to')).toBe(false);
		expect(url.searchParams.get('keep')).toBe('1');
	});
});

describe('Comma API journey link options', () => {
	it('restores ordered waypoints, limit and ranking, then round trips them', () => {
		const url = new URL(
			'https://example.org/?plan=1&from=31.8,35.2&to=31.77,35.22&via=31.79,35.21&via=31.78,35.22&date=2026-12-13&time=22:00&arriveBy=true&max_results=5&rank_by=walking'
		);
		const trip = parseTripParams(url.searchParams);
		expect(trip.waypoints).toEqual([
			{ lat: 31.79, lng: 35.21 },
			{ lat: 31.78, lng: 35.22 }
		]);
		expect(trip.maxResults).toBe(5);
		expect(trip.rankBy).toBe('walking');
		expect(trip.departureType).toBe('arriveBy');
		applyTripParams(url, trip);
		expect(url.searchParams.getAll('via')).toEqual(['31.79,35.21', '31.78,35.22']);
		expect(url.searchParams.get('max_results')).toBe('5');
		expect(url.searchParams.get('rank_by')).toBe('walking');
		removeTripParams(url);
		expect(url.searchParams.has('via')).toBe(false);
		expect(url.searchParams.has('max_results')).toBe(false);
		expect(url.searchParams.has('rank_by')).toBe(false);
	});
	it('rejects invalid or too many waypoints and invalid API options', () => {
		const base = 'from=31.8,35.2&to=31.77,35.22&';
		for (const extra of [
			'via=bad',
			'via=31.7,35.1&via=31.7,35.1&via=31.7,35.1&via=31.7,35.1',
			'max_results=0',
			'max_results=6',
			'rank_by=bad'
		])
			expect(parseTripParams(new URLSearchParams(base + extra))).toBeNull();
	});
});
