/* eslint-disable no-restricted-syntax */
import { decodeRoutePolyline } from './boardingApproach.js';

export const ROUTE_COMPARISON_COLORS = ['#2563eb', '#b45309', '#15803d', '#9333ea'];

/**
 * Two to four distinct actual MOT route IDs. A public line number alone is
 * not enough to select a direction or variant; callers must obtain the ID
 * from the transport service. Never accept an arbitrary remote URL.
 */
export function parseComparisonRouteIds(params) {
	const raw = params.getAll('route');
	if (raw.length < 2 || raw.length > 4) return null;
	const ids = raw.map((id) => (/^mot:route:[1-9]\d{0,7}$/.test(id) ? id : null));
	if (ids.some((id) => id === null) || new Set(ids).size !== ids.length) return null;
	return ids;
}

/** Normalize only a response whose exact route identity can be verified. */
export function comparisonRoute(id, body, index) {
	const fallback = {
		id,
		shortName: null,
		description: '',
		color: ROUTE_COMPARISON_COLORS[index],
		geometry: [],
		stopIds: null,
		totalShapes: 0,
		status: 'unavailable'
	};
	const entry = body?.data?.entry;
	const route = body?.data?.references?.routes?.find((r) => r?.id === id);
	if (entry?.routeId !== id || !route) return fallback;
	const shapes = Array.isArray(entry.polylines) ? entry.polylines : [];
	const geometry = shapes
		.map((shape) => shape?.points)
		.filter((encoded) => {
			const points = decodeRoutePolyline(encoded);
			return (
				points.length >= 2 &&
				points.every(({ lat, lon }) => lat >= 29 && lat <= 34 && lon >= 34 && lon <= 37)
			);
		});
	const stopIds =
		Array.isArray(entry.stopIds) &&
		entry.stopIds.every((s) => typeof s === 'string' && /^mot:stop:[1-9]\d*(?::[1-9]\d*)?$/.test(s))
			? [...new Set(entry.stopIds)]
			: null;
	return {
		...fallback,
		shortName: typeof route.shortName === 'string' ? route.shortName : null,
		description: typeof route.longName === 'string' ? route.longName : '',
		geometry,
		stopIds,
		totalShapes: shapes.length,
		status:
			geometry.length === 0
				? 'unavailable'
				: geometry.length === shapes.length
					? 'ready'
					: 'partial'
	};
}

/** Count exact common stop IDs only when every requested route has a verified list. */
export function sharedComparisonStops(rows) {
	if (rows.length < 2 || rows.some((row) => !Array.isArray(row.stopIds))) return null;
	const rest = rows.slice(1).map((row) => new Set(row.stopIds));
	return rows[0].stopIds.filter((id) => rest.every((set) => set.has(id)));
}

/**
 * Bounded, read-only requests against the existing route endpoint. Draw in
 * selection order with decreasing weights so shared segments remain visible.
 * No live vehicle polling and no synthetic lines.
 */
export async function loadRouteComparison(ids, mapProvider, signal, addLine, fetcher = fetch) {
	const rows = await Promise.all(
		ids.map(async (id, index) => {
			const controller = new AbortController();
			const abort = () => controller.abort();
			if (signal.aborted) abort();
			else signal.addEventListener('abort', abort, { once: true });
			const timer = setTimeout(abort, 12000);
			try {
				const response = await fetcher('/api/oba/stops-for-route/' + encodeURIComponent(id), {
					signal: controller.signal
				});
				if (!response.ok) return comparisonRoute(id, null, index);
				return comparisonRoute(id, await response.json(), index);
			} catch {
				return comparisonRoute(id, null, index);
			} finally {
				clearTimeout(timer);
				signal.removeEventListener('abort', abort);
			}
		})
	);
	if (signal.aborted) return null;
	let count = 0;
	for (const [i, row] of rows.entries()) {
		let drawn = 0;
		for (const shape of row.geometry) {
			if (signal.aborted) return null;
			try {
				const line = await mapProvider.createPolyline(shape, {
					color: row.color,
					weight: [10, 7, 5, 3][i],
					withArrow: false,
					opacity: 0.95
				});
				if (signal.aborted) {
					if (line) mapProvider.removePolyline(line);
					return null;
				}
				if (line) {
					addLine(line);
					drawn++;
					count++;
				}
			} catch {
				// A missing shape must never be presented as a complete route.
			}
		}
		row.status = drawn === 0 ? 'unavailable' : drawn === row.totalShapes ? 'ready' : 'partial';
	}
	if (count > 0 && !signal.aborted) await mapProvider.fitToPolylines?.();
	return signal.aborted ? null : rows;
}
