/* eslint-disable no-restricted-syntax */
import { getIsraelReverseLocation, isIsraelTransit } from '$lib/server/israelGeocoder';
import { json } from '@sveltejs/kit';

const cache = new Map();
const pending = new Map();
const TTL_MS = 30 * 60 * 1000;
const UNAVAILABLE_TTL_MS = 15 * 1000;
const MAX_CACHE_SIZE = 500;
const MAX_PENDING = 8;

// Same endpoint for web and future native clients. Only the server talks to
// the private adapter. Exact coordinates are used as the address cache key.
export async function GET({ url }) {
	const latParam = url.searchParams.get('lat');
	const lngParam = url.searchParams.get('lng');
	const lat = Number(latParam);
	const lng = Number(lngParam);
	if (
		!latParam?.trim() ||
		!lngParam?.trim() ||
		!Number.isFinite(lat) ||
		!Number.isFinite(lng) ||
		Math.abs(lat) > 90 ||
		Math.abs(lng) > 180
	) {
		return json({ error: 'INVALID_COORDINATES' }, { status: 400 });
	}
	if (!isIsraelTransit()) return json({ location: null, address_status: 'no_match' });
	const key = String(lat) + ',' + String(lng);
	const cached = cache.get(key);
	if (cached && cached.expires > Date.now()) return json(cached.result);
	if (pending.has(key)) return json(await pending.get(key));
	if (pending.size >= MAX_PENDING)
		return json({ location: null, address_status: 'unavailable' }, { status: 503 });
	const request = (async () => {
		let result;
		try {
			result = await getIsraelReverseLocation(lat, lng);
		} catch {
			// Distinguish provider outage from no matching address.
			result = { location: null, address_status: 'unavailable' };
		}
		if (cache.size >= MAX_CACHE_SIZE) cache.delete(cache.keys().next().value);
		cache.set(key, {
			result,
			expires: Date.now() + (result.address_status === 'unavailable' ? UNAVAILABLE_TTL_MS : TTL_MS)
		});
		return result;
	})();
	pending.set(key, request);
	try {
		return json(await request);
	} finally {
		pending.delete(key);
	}
}
