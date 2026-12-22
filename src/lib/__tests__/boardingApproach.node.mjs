/* eslint-disable no-restricted-syntax */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	decodeRoutePolyline,
	encodeRoutePolyline,
	plannedBoardingApproach
} from '../boardingApproach.js';

const points = [
	{ lat: 31.815, lon: 35.199 },
	{ lat: 31.814, lon: 35.1995 },
	{ lat: 31.813, lon: 35.2 },
	{ lat: 31.812, lon: 35.2005 },
	{ lat: 31.811, lon: 35.201 }
];
const route = {
	routeId: 'mot:route:33285',
	stopIds: ['mot:stop:5997:33', 'mot:stop:5998:34', 'mot:stop:5999:35'],
	polylines: [{ points: encodeRoutePolyline(points) }]
};
const leg = {
	mode: 'BUS',
	routeId: 'mot:route:33285',
	from: { stopId: 'mot:stop:5998', lat: 31.813, lon: 35.2 }
};

describe('planned non-live bus approach route', () => {
	it('decodes/encodes an E5 route without moving points', () => {
		assert.deepEqual(decodeRoutePolyline(encodeRoutePolyline(points)), points);
	});
	it('draws only the prefix of the actual route through a unique boarding stop', () => {
		const approach = plannedBoardingApproach(route, leg);
		assert.ok(approach);
		assert.deepEqual(decodeRoutePolyline(approach), points.slice(0, 3));
	});
	it('refuses a different route ID, unknown stop and a boarding terminus', () => {
		assert.equal(plannedBoardingApproach(route, { ...leg, routeId: 'mot:route:33286' }), null);
		assert.equal(
			plannedBoardingApproach(route, {
				...leg,
				from: { ...leg.from, stopId: 'mot:stop:1111' }
			}),
			null
		);
		assert.equal(
			plannedBoardingApproach(route, {
				...leg,
				from: { stopId: 'mot:stop:5997', lat: 31.815, lon: 35.199 }
			}),
			null
		);
	});
	it('refuses repeated boarding stop on a loop and nonunique geometry', () => {
		assert.equal(
			plannedBoardingApproach(
				{
					...route,
					stopIds: [...route.stopIds, 'mot:stop:5998:36']
				},
				leg
			),
			null
		);
		assert.equal(
			plannedBoardingApproach(
				{
					...route,
					polylines: [route.polylines[0], route.polylines[0]]
				},
				leg
			),
			null
		);
	});
	it('never invents an approach for missing/far geometry, a walking leg or invalid shape', () => {
		assert.equal(plannedBoardingApproach({ ...route, polylines: [] }, leg), null);
		assert.equal(plannedBoardingApproach(route, { ...leg, mode: 'WALK' }), null);
		assert.equal(
			plannedBoardingApproach(route, {
				...leg,
				from: { ...leg.from, lat: 31.93, lon: 35.03 }
			}),
			null
		);
		assert.deepEqual(decodeRoutePolyline('??bad!'), []);
	});
});
