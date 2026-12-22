/* eslint-disable no-restricted-syntax */
/**
 * Planned pre-boarding route segment. The path is NOT a vehicle GPS trace:
 * never render it as a live vehicle location or predicted ETA.
 * An exact route and a unique boarding stop in its ordered pattern are required.
 */
export function decodeRoutePolyline(encoded) {
	if (typeof encoded !== 'string' || encoded.length < 2 || encoded.length > 500000) return [];
	const out = [];
	let index = 0;
	let latitude = 0;
	let longitude = 0;
	while (index < encoded.length) {
		const values = [];
		for (let coord = 0; coord < 2; coord++) {
			let value = 0;
			let shift = 0;
			let chunk;
			do {
				if (index >= encoded.length || shift > 30) return [];
				chunk = encoded.charCodeAt(index++) - 63;
				if (chunk < 0 || chunk > 63) return [];
				value |= (chunk & 31) << shift;
				shift += 5;
			} while (chunk >= 32);
			values.push(value & 1 ? ~(value >> 1) : value >> 1);
		}
		latitude += values[0];
		longitude += values[1];
		const lat = latitude / 1e5;
		const lon = longitude / 1e5;
		if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)
			return [];
		out.push({ lat, lon });
		if (out.length > 20000) return [];
	}
	return out;
}

export function encodeRoutePolyline(points) {
	let previousLat = 0;
	let previousLon = 0;
	let result = '';
	for (const point of points) {
		if (!Number.isFinite(point.lat) || !Number.isFinite(point.lon)) return null;
		const lat = Math.round(point.lat * 1e5);
		const lon = Math.round(point.lon * 1e5);
		for (let value of [lat - previousLat, lon - previousLon]) {
			value = value < 0 ? ~(value << 1) : value << 1;
			while (value >= 32) {
				result += String.fromCharCode((32 | (value & 31)) + 63);
				value >>>= 5;
			}
			result += String.fromCharCode(value + 63);
		}
		previousLat = lat;
		previousLon = lon;
	}
	return result;
}

function distanceMeters(a, b) {
	const radians = (deg) => (deg * Math.PI) / 180;
	const deltaLat = radians(b.lat - a.lat);
	const deltaLon = radians(b.lon - a.lon);
	const part =
		Math.sin(deltaLat / 2) ** 2 +
		Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(deltaLon / 2) ** 2;
	return 12742000 * Math.atan2(Math.sqrt(Math.min(1, part)), Math.sqrt(Math.max(0, 1 - part)));
}

function stopCode(id) {
	const match = /^(?:mot:stop:)?(\d+)(?::\d+)?$/.exec(String(id || ''));
	return match?.[1] || null;
}

/**
 * @param {object} entry OneBusAway stopsForRoute.data.entry for an exact MOT route ID.
 * @param {object} leg OTP transit leg with from.stopId (or stopCode) and coordinates.
 * @returns {string|null} Encoded E5 planned pre-boarding geometry, never a live GPS position.
 */
export function plannedBoardingApproach(entry, leg) {
	if (!entry || !leg || leg.mode === 'WALK' || !/^mot:route:\d+$/.test(leg.routeId || ''))
		return null;
	if (entry.routeId !== leg.routeId) return null;
	const boardingCode = stopCode(leg.from?.stopId || leg.from?.stopCode);
	if (!boardingCode || !Number.isFinite(leg.from?.lat) || !Number.isFinite(leg.from?.lon))
		return null;
	const ordered = entry.stopIds;
	if (!Array.isArray(ordered) || ordered.length < 2) return null;
	const matches = ordered.reduce((indices, id, index) => {
		if (stopCode(id) === boardingCode) indices.push(index);
		return indices;
	}, []);
	// Repeated stops can be from different loops; do not choose arbitrarily.
	if (matches.length !== 1 || matches[0] === 0) return null;
	const shapes = entry.polylines;
	if (!Array.isArray(shapes) || shapes.length !== 1) return null;
	const decoded = decodeRoutePolyline(shapes[0]?.points);
	if (decoded.length < 3) return null;
	let bestIndex = -1;
	let nearest = Infinity;
	for (let i = 0; i < decoded.length; i++) {
		const distance = distanceMeters(decoded[i], { lat: leg.from.lat, lon: leg.from.lon });
		if (distance < nearest) {
			nearest = distance;
			bestIndex = i;
		}
	}
	// A very distant geometry cannot safely identify the boarding point.
	// Several nearby vertices may be normal curve detail, so only reject
	// distinct repeated loops through the boarding stop below.
	if (bestIndex < 2 || nearest > 180) return null;
	const closeIndices = decoded
		.map((point, index) =>
			distanceMeters(point, { lat: leg.from.lat, lon: leg.from.lon }) < 50 ? index : -1
		)
		.filter((index) => index >= 0);
	if (closeIndices.length && closeIndices.at(-1) - closeIndices[0] > 60) return null;
	return encodeRoutePolyline(decoded.slice(0, bestIndex + 1));
}
