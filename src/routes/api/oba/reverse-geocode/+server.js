import { getIsraelReverseLocation, isIsraelTransit } from '$lib/server/israelGeocoder';
import { json } from '@sveltejs/kit';

const cache = new Map();
const TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_SIZE = 500;

// Shared API surface for browser and native clients. Never expose the private
// loopback adapter or credentials, and never move the original coordinate.
export async function GET({ url }) {
    const latParam = url.searchParams.get('lat');
    const lngParam = url.searchParams.get('lng');
    const lat = Number(latParam);
    const lng = Number(lngParam);
    if (!latParam || !lngParam || !Number.isFinite(lat) || !Number.isFinite(lng)
        || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        return json({ error: 'INVALID_COORDINATES' }, { status: 400 });
    }
    if (!isIsraelTransit()) return json({ location: null });
    const key = lat.toFixed(5) + ',' + lng.toFixed(5);
    const cached = cache.get(key);
    if (cached && cached.expires > Date.now()) return json({ location: cached.location });
    try {
        const location = await getIsraelReverseLocation(lat, lng);
        if (cache.size >= MAX_CACHE_SIZE) cache.clear();
        cache.set(key, { location, expires: Date.now() + TTL_MS });
        return json({ location });
    } catch {
        // A provider outage cannot block planning or pretend a real address.
        return json({ location: null }, { status: 503 });
    }
}
