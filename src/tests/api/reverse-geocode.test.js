/* eslint-disable no-restricted-syntax */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { lookup, isIsraelTransit } = vi.hoisted(() => ({
	lookup: vi.fn(),
	isIsraelTransit: vi.fn()
}));

vi.mock('$lib/server/israelGeocoder', () => ({
	getIsraelReverseLocation: lookup,
	isIsraelTransit
}));

const endpoint = (lat, lng) =>
	new URL('https://test.invalid/api/oba/reverse-geocode?' + new URLSearchParams({ lat, lng }));

const house = (lat, lng) => ({
	location: {
		name: 'רחוב לדוגמה 12, ירושלים',
		formatted_address: 'רחוב לדוגמה 12, ירושלים',
		source: 'israel_mot_address',
		precision: 'house',
		approximate: false,
		street: 'רחוב לדוגמה',
		house_number: '12',
		city: 'ירושלים',
		geometry: { location: { lat, lng } }
	},
	address_status: 'matched'
});

describe('shared reverse-geocoding API', () => {
	let GET;

	beforeEach(async () => {
		vi.resetModules();
		lookup.mockReset();
		isIsraelTransit.mockReset().mockReturnValue(true);
		({ GET } = await import('../../routes/api/oba/reverse-geocode/+server.js'));
	});

	it('returns the existing engine address without replacing the input point', async () => {
		const expected = house(31.8, 35.2);
		lookup.mockResolvedValue(expected);
		const response = await GET({ url: endpoint('31.8', '35.2') });
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual(expected);
		expect(lookup).toHaveBeenCalledTimes(1);
		expect(lookup).toHaveBeenCalledWith(31.8, 35.2);
	});

	it('rejects blank, non-finite and out-of-range coordinates before lookup', async () => {
		for (const [lat, lng] of [
			[' ', '35'],
			['NaN', '35'],
			['31', 'Infinity'],
			['91', '35'],
			['31', '181']
		]) {
			const response = await GET({ url: endpoint(lat, lng) });
			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({ error: 'INVALID_COORDINATES' });
		}
		expect(lookup).not.toHaveBeenCalled();
	});

	it('never calls the Israel provider in another region', async () => {
		isIsraelTransit.mockReturnValue(false);
		const response = await GET({ url: endpoint('31.8', '35.2') });
		expect(await response.json()).toEqual({ location: null, address_status: 'no_match' });
		expect(lookup).not.toHaveBeenCalled();
	});

	it('does not share a house address between two different nearby coordinates', async () => {
		lookup.mockImplementation(async (lat, lng) => house(lat, lng));
		const p = endpoint('31.800001', '35.2');
		const q = endpoint('31.800002', '35.2');
		const a = await (await GET({ url: p })).json();
		const b = await (await GET({ url: q })).json();
		expect(a.location.geometry.location.lat).toBe(31.800001);
		expect(b.location.geometry.location.lat).toBe(31.800002);
		await GET({ url: p });
		expect(lookup).toHaveBeenCalledTimes(2);
	});

	it('deduplicates simultaneous requests for the exact same point', async () => {
		let finish;
		lookup.mockImplementation(
			() =>
				new Promise((resolve) => {
					finish = resolve;
				})
		);
		const url = endpoint('31.8', '35.2');
		const a = GET({ url });
		const b = GET({ url });
		expect(lookup).toHaveBeenCalledTimes(1);
		finish(house(31.8, 35.2));
		expect(await (await a).json()).toEqual(await (await b).json());
	});

	it('does not misrepresent a provider outage as a verified no-match', async () => {
		lookup.mockRejectedValueOnce(new Error('provider unavailable'));
		const response = await GET({ url: endpoint('31.8', '35.2') });
		expect(await response.json()).toEqual({ location: null, address_status: 'unavailable' });
		lookup.mockResolvedValueOnce({ location: null, address_status: 'no_match' });
		const noMatch = await GET({ url: endpoint('31.81', '35.2') });
		expect(await noMatch.json()).toEqual({ location: null, address_status: 'no_match' });
	});
});
