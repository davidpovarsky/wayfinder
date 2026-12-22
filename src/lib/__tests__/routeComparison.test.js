/* eslint-disable no-restricted-syntax */
import { describe, it, expect, vi } from 'vitest';
import { encodeRoutePolyline } from '../boardingApproach.js';
import {
	parseComparisonRouteIds,
	comparisonRoute,
	sharedComparisonStops,
	loadRouteComparison
} from '../routeComparison.js';

const ids = ['mot:route:33285', 'mot:route:10459', 'mot:route:44444', 'mot:route:55555'];
const shape = encodeRoutePolyline([
	{ lat: 31.8, lon: 35.2 },
	{ lat: 31.79, lon: 35.21 }
]);
const outside = encodeRoutePolyline([
	{ lat: 47.6, lon: -122.3 },
	{ lat: 47.7, lon: -122.4 }
]);
const stops = ['mot:stop:5997:11622', 'mot:stop:5998:11623'];
const params = (values) => new URLSearchParams(values.map((id) => ['route', id]));
function data(id, override = {}) {
	return {
		data: {
			entry: { routeId: id, stopIds: stops, polylines: [{ points: shape }], ...override },
			references: { routes: [{ id, shortName: '31', longName: 'ירושלים' }] }
		}
	};
}
function provider() {
	return {
		createPolyline: vi.fn((_, options) => ({ color: options.color })),
		removePolyline: vi.fn(),
		fitToPolylines: vi.fn().mockResolvedValue(true)
	};
}
describe('exact route comparison link', () => {
	it('accepts 2 to 4 exact distinct provider route IDs in order', () => {
		expect(parseComparisonRouteIds(params(ids.slice(0, 2)))).toEqual(ids.slice(0, 2));
		expect(parseComparisonRouteIds(params(ids))).toEqual(ids);
	});
	it.each(
		[
			[],
			[ids[0]],
			[ids[0], ids[0]],
			[ids[0], '31'],
			[ids[0], 'https://example.com'],
			[...ids, 'mot:route:66666']
		].map((values) => ({ values }))
	)('rejects ambiguous, duplicate or out-of-range list $values', ({ values }) => {
		expect(parseComparisonRouteIds(params(values))).toBeNull();
	});
	it('requires both entry and route reference to match exactly', () => {
		expect(comparisonRoute(ids[0], data(ids[1]), 0).geometry).toEqual([]);
		expect(comparisonRoute(ids[0], data(ids[0], { routeId: ids[1] }), 0).stopIds).toBeNull();
	});
	it('preserves provider geometry; out-of-region or malformed shapes are partial', () => {
		const row = comparisonRoute(
			ids[0],
			data(ids[0], { polylines: [{ points: shape }, { points: outside }, { points: 'bad' }] }),
			0
		);
		expect(row.geometry).toEqual([shape]);
		expect(row.totalShapes).toBe(3);
		expect(row.status).toBe('partial');
	});
	it('counts exact common stops only when all lists are known', () => {
		const a = comparisonRoute(ids[0], data(ids[0]), 0);
		const b = comparisonRoute(
			ids[1],
			data(ids[1], { stopIds: [stops[0], 'mot:stop:5998:99999'] }),
			1
		);
		expect(sharedComparisonStops([a, b])).toEqual([stops[0]]);
		expect(sharedComparisonStops([a, comparisonRoute(ids[1], null, 1)])).toBeNull();
	});
});
describe('comparison map lifecycle', () => {
	it('draws all exact routes using different colors and layered weights, fits once and never polls vehicles', async () => {
		const map = provider();
		const addLine = vi.fn();
		const fetcher = vi.fn(async (url) => ({
			ok: true,
			json: async () => data(decodeURIComponent(url.split('/').at(-1)))
		}));
		const rows = await loadRouteComparison(
			ids,
			map,
			new AbortController().signal,
			addLine,
			fetcher
		);
		expect(fetcher).toHaveBeenCalledTimes(4);
		expect(fetcher.mock.calls.every(([url]) => url.startsWith('/api/oba/stops-for-route/'))).toBe(
			true
		);
		expect(map.createPolyline.mock.calls.map(([, o]) => o.weight)).toEqual([10, 7, 5, 3]);
		expect(new Set(map.createPolyline.mock.calls.map(([, o]) => o.color)).size).toBe(4);
		expect(addLine).toHaveBeenCalledTimes(4);
		expect(map.fitToPolylines).toHaveBeenCalledTimes(1);
		expect(rows.map((r) => r.status)).toEqual(['ready', 'ready', 'ready', 'ready']);
	});
	it('keeps a valid route visible when another provider response is unavailable', async () => {
		const map = provider();
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce({ ok: false })
			.mockResolvedValueOnce({ ok: true, json: async () => data(ids[1]) });
		const rows = await loadRouteComparison(
			ids.slice(0, 2),
			map,
			new AbortController().signal,
			vi.fn(),
			fetcher
		);
		expect(rows.map((r) => r.status)).toEqual(['unavailable', 'ready']);
		expect(sharedComparisonStops(rows)).toBeNull();
		expect(map.createPolyline).toHaveBeenCalledTimes(1);
	});
	it('removes a polyline that resolves after cancellation and never fits the stale map', async () => {
		const map = provider();
		const ctrl = new AbortController();
		const line = { id: 'late' };
		map.createPolyline.mockImplementationOnce(async () => {
			ctrl.abort();
			return line;
		});
		const fetcher = vi.fn(async (url) => ({
			ok: true,
			json: async () => data(decodeURIComponent(url.split('/').at(-1)))
		}));
		const addLine = vi.fn();
		expect(
			await loadRouteComparison(ids.slice(0, 2), map, ctrl.signal, addLine, fetcher)
		).toBeNull();
		expect(map.removePolyline).toHaveBeenCalledWith(line);
		expect(addLine).not.toHaveBeenCalled();
		expect(map.fitToPolylines).not.toHaveBeenCalled();
	});
	it('reports an unavailable line when the map provider cannot draw it', async () => {
		const map = provider();
		map.createPolyline.mockReturnValueOnce(null);
		const fetcher = vi.fn(async (url) => ({
			ok: true,
			json: async () => data(decodeURIComponent(url.split('/').at(-1)))
		}));
		const rows = await loadRouteComparison(
			ids.slice(0, 2),
			map,
			new AbortController().signal,
			vi.fn(),
			fetcher
		);
		expect(rows.map((r) => r.status)).toEqual(['unavailable', 'ready']);
	});
});
