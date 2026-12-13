import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { tick } from 'svelte';
import TripPlan from '../TripPlan.svelte';
import * as navigation from '$app/navigation';
import { tripOptions } from '$stores/tripOptionsStore';
import { env } from '$env/dynamic/public';

vi.mock('$app/environment', () => ({
	browser: true,
	dev: false,
	building: false,
	version: '1.0.0'
}));

vi.mock('$app/navigation', () => ({
	replaceState: vi.fn(),
	pushState: vi.fn(),
	goto: vi.fn()
}));

/**
 * Populate the From and To pins by dispatching the same setTripPlanLocation event
 * the map context menu uses. This avoids mocking the geocode fetch and exercises
 * the real marker-creation path. Returns the two markers addPinMarker produced.
 */
async function selectFromAndTo(mapProvider) {
	window.dispatchEvent(
		new CustomEvent('setTripPlanLocation', { detail: { type: 'from', lat: 47.6, lng: -122.3 } })
	);
	window.dispatchEvent(
		new CustomEvent('setTripPlanLocation', { detail: { type: 'to', lat: 47.7, lng: -122.4 } })
	);
	await tick();

	const markers = mapProvider.addPinMarker.mock.results.map((r) => r.value);
	return { fromMarker: markers[0], toMarker: markers[1] };
}

describe('TripPlan pin cleanup', () => {
	let mapProvider;
	let props;

	beforeEach(() => {
		let markerId = 0;
		mapProvider = {
			addPinMarker: vi.fn(() => ({ id: `marker-${++markerId}` })),
			removePinMarker: vi.fn(),
			clearAllPolylines: vi.fn()
		};
		props = {
			handleTripPlan: vi.fn(),
			clearTripItineraries: vi.fn(),
			mapProvider
		};
	});

	afterEach(() => {
		vi.clearAllMocks();
	});

	it('removes both pins when the itineraries modal closes, but keeps the form inputs', async () => {
		const { container, unmount } = render(TripPlan, { props });

		const { fromMarker, toMarker } = await selectFromAndTo(mapProvider);
		expect(mapProvider.addPinMarker).toHaveBeenCalledTimes(2);

		window.dispatchEvent(new CustomEvent('tripPlanModalClosed'));
		await tick();

		expect(mapProvider.removePinMarker).toHaveBeenCalledTimes(2);
		expect(mapProvider.removePinMarker).toHaveBeenCalledWith(fromMarker);
		expect(mapProvider.removePinMarker).toHaveBeenCalledWith(toMarker);

		expect(container.querySelector('#from-location-input').value).toBe('47.60000, -122.30000');
		expect(container.querySelector('#to-location-input').value).toBe('47.70000, -122.40000');

		expect(mapProvider.addPinMarker).toHaveBeenCalledTimes(2);

		unmount();
	});

	it('removes any active pins when the component unmounts (tab switch safety net)', async () => {
		const { unmount } = render(TripPlan, { props });

		const { fromMarker, toMarker } = await selectFromAndTo(mapProvider);
		expect(mapProvider.addPinMarker).toHaveBeenCalledTimes(2);

		unmount();
		await tick();

		expect(mapProvider.removePinMarker).toHaveBeenCalledTimes(2);
		expect(mapProvider.removePinMarker).toHaveBeenCalledWith(fromMarker);
		expect(mapProvider.removePinMarker).toHaveBeenCalledWith(toMarker);
	});

	it('preserves trip URL query parameters when unmounted (e.g. responsive viewport switch)', async () => {
		const tripUrl = '/?from=47.6%2C-122.3&to=47.7%2C-122.4&fromName=FromPlace&toName=ToPlace';
		window.history.pushState({}, '', tripUrl);
		vi.mocked(navigation.replaceState).mockClear();

		const { unmount } = render(TripPlan, { props });
		unmount();
		await tick();

		expect(navigation.replaceState).not.toHaveBeenCalled();
	});
});

describe('TripPlan autocomplete dismissal', () => {
	let mapProvider;
	let props;

	beforeEach(() => {
		mapProvider = {
			addPinMarker: vi.fn(),
			removePinMarker: vi.fn(),
			clearAllPolylines: vi.fn()
		};
		props = {
			handleTripPlan: vi.fn(),
			clearTripItineraries: vi.fn(),
			mapProvider
		};
	});

	afterEach(() => {
		vi.clearAllMocks();
		vi.useRealTimers();
		delete global.fetch;
	});

	it('does not reopen results when a pending response resolves after Escape', async () => {
		vi.useFakeTimers();
		let resolveSuggestions;
		global.fetch = vi.fn(
			() =>
				new Promise((resolve) => {
					resolveSuggestions = () =>
						resolve({
							ok: true,
							json: () =>
								Promise.resolve({
									suggestions: [{ displayText: 'Capitol Hill', name: 'Capitol Hill' }]
								})
						});
				})
		);
		const { container, unmount } = render(TripPlan, { props });
		const input = container.querySelector('#from-location-input');

		await fireEvent.input(input, { target: { value: 'Capitol' } });
		await vi.advanceTimersByTimeAsync(500);
		expect(global.fetch).toHaveBeenCalledOnce();

		await fireEvent.keyDown(input, { key: 'Escape' });
		await tick();
		expect(screen.queryByRole('status')).not.toBeInTheDocument();

		resolveSuggestions();
		await vi.advanceTimersByTimeAsync(0);
		for (let i = 0; i < 4; i += 1) {
			await Promise.resolve();
		}
		await tick();

		expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
		unmount();
	});

	it('keeps each field loading until its own request completes', async () => {
		vi.useFakeTimers();
		const resolveSuggestions = [];
		global.fetch = vi.fn(
			() =>
				new Promise((resolve) => {
					resolveSuggestions.push(() =>
						resolve({
							ok: true,
							json: () => Promise.resolve({ suggestions: [] })
						})
					);
				})
		);
		const { container, unmount } = render(TripPlan, { props });
		const fromInput = container.querySelector('#from-location-input');
		const toInput = container.querySelector('#to-location-input');

		await fireEvent.input(fromInput, { target: { value: 'Capitol' } });
		await vi.advanceTimersByTimeAsync(500);
		await fireEvent.input(toInput, { target: { value: 'University' } });
		await vi.advanceTimersByTimeAsync(500);

		expect(global.fetch).toHaveBeenCalledTimes(2);
		expect(screen.getAllByRole('status')).toHaveLength(2);

		resolveSuggestions[0]();
		await vi.advanceTimersByTimeAsync(0);
		for (let i = 0; i < 4; i += 1) {
			await Promise.resolve();
		}
		await tick();

		expect(screen.getAllByRole('status')).toHaveLength(1);

		resolveSuggestions[1]();
		await vi.advanceTimersByTimeAsync(0);
		for (let i = 0; i < 4; i += 1) {
			await Promise.resolve();
		}
		await tick();

		expect(screen.queryByRole('status')).not.toBeInTheDocument();
		unmount();
	});

	it('does not strand a loading field when the other field is typed during its debounce', async () => {
		vi.useFakeTimers();
		const resolveSuggestions = [];
		global.fetch = vi.fn(
			() =>
				new Promise((resolve) => {
					resolveSuggestions.push(() =>
						resolve({
							ok: true,
							json: () => Promise.resolve({ suggestions: [] })
						})
					);
				})
		);
		const { container, unmount } = render(TripPlan, { props });
		const fromInput = container.querySelector('#from-location-input');
		const toInput = container.querySelector('#to-location-input');

		await fireEvent.input(fromInput, { target: { value: 'Capitol' } });
		await vi.advanceTimersByTimeAsync(500);
		expect(global.fetch).toHaveBeenCalledOnce();

		await fireEvent.input(fromInput, { target: { value: 'Capitol Hill' } });
		await vi.advanceTimersByTimeAsync(250);
		await fireEvent.input(toInput, { target: { value: 'University' } });
		await vi.advanceTimersByTimeAsync(500);

		// The To debounce must not cancel the superseding From lookup.
		expect(global.fetch).toHaveBeenCalledTimes(3);

		for (const resolveSuggestion of resolveSuggestions) {
			resolveSuggestion();
		}
		await vi.advanceTimersByTimeAsync(0);
		for (let i = 0; i < 4; i += 1) {
			await Promise.resolve();
		}
		await tick();

		expect(screen.queryByRole('status')).not.toBeInTheDocument();
		unmount();
	});
});

describe('TripPlan shared URL round trip', () => {
	let mapProvider;
	let props;
	const sharedTrip = {
		selectedFrom: { lat: 47.6, lng: -122.3 },
		selectedTo: { lat: 47.7, lng: -122.4 },
		fromPlace: 'Home',
		toPlace: 'Work'
	};

	beforeEach(() => {
		let markerId = 0;
		mapProvider = {
			addPinMarker: vi.fn(() => ({ id: `marker-${++markerId}` })),
			removePinMarker: vi.fn(),
			clearAllPolylines: vi.fn()
		};
		props = {
			handleTripPlan: vi.fn(),
			clearTripItineraries: vi.fn(),
			mapProvider
		};
	});

	afterEach(() => {
		tripOptions.resetSession();
		vi.clearAllMocks();
		delete global.fetch;
	});

	function mockPlanSuccess() {
		global.fetch = vi.fn().mockResolvedValue({
			ok: true,
			json: () => Promise.resolve({ plan: { itineraries: [{ id: 'itin-1' }] } })
		});
	}

	function mockPlanNetworkFailure() {
		global.fetch = vi.fn().mockRejectedValue(new Error('Network failure'));
	}

	it('restores a shared trip and re-syncs the URL once the itinerary loads', async () => {
		mockPlanSuccess();
		const { unmount } = render(TripPlan, { props });

		window.dispatchEvent(new CustomEvent('loadSharedTrip', { detail: sharedTrip }));

		await waitFor(() => expect(props.handleTripPlan).toHaveBeenCalled());

		expect(props.handleTripPlan).toHaveBeenCalledWith({
			data: { plan: { itineraries: [{ id: 'itin-1' }] } }
		});

		expect(navigation.replaceState).toHaveBeenCalled();
		const url = navigation.replaceState.mock.calls.at(-1)[0];
		expect(url.searchParams.get('from')).toBe('47.6,-122.3');
		expect(url.searchParams.get('to')).toBe('47.7,-122.4');
		expect(url.searchParams.get('fromName')).toBe('Home');
		expect(url.searchParams.get('toName')).toBe('Work');

		unmount();
	});

	it('restores a scheduled departure and sends it in the OTP request before planning', async () => {
		mockPlanSuccess();
		const { unmount } = render(TripPlan, { props });
		window.dispatchEvent(
			new CustomEvent('loadSharedTrip', {
				detail: {
					...sharedTrip,
					departureType: 'departAt',
					departureDate: '2026-11-08',
					departureTime: '09:30'
				}
			})
		);
		await waitFor(() => expect(global.fetch).toHaveBeenCalled());
		const request = new URL(global.fetch.mock.calls[0][0], 'https://example.org');
		expect(request.searchParams.get('date')).toBe('11-08-2026');
		expect(request.searchParams.get('time')).toMatch(/9:30\s*AM/i);
		expect(request.searchParams.get('arriveBy')).toBe('false');
		await waitFor(() => expect(navigation.replaceState).toHaveBeenCalled());
		const shared = navigation.replaceState.mock.calls.at(-1)[0];
		expect(shared.searchParams.get('date')).toBe('2026-11-08');
		expect(shared.searchParams.get('time')).toBe('09:30');
		unmount();
	});

	it('restores an arrive-by search and preserves it in the shared URL', async () => {
		mockPlanSuccess();
		const { unmount } = render(TripPlan, { props });
		window.dispatchEvent(
			new CustomEvent('loadSharedTrip', {
				detail: {
					...sharedTrip,
					departureType: 'arriveBy',
					departureDate: '2026-11-08',
					departureTime: '17:15'
				}
			})
		);
		await waitFor(() => expect(global.fetch).toHaveBeenCalled());
		const request = new URL(global.fetch.mock.calls[0][0], 'https://example.org');
		expect(request.searchParams.get('arriveBy')).toBe('true');
		expect(request.searchParams.get('date')).toBe('11-08-2026');
		await waitFor(() => expect(navigation.replaceState).toHaveBeenCalled());
		const shared = navigation.replaceState.mock.calls.at(-1)[0];
		expect(shared.searchParams.get('arriveBy')).toBe('true');
		expect(shared.searchParams.get('time')).toBe('17:15');
		unmount();
	});

	it('clears trip params from the URL when an input is cleared', async () => {
		mockPlanSuccess();
		const { container, unmount } = render(TripPlan, { props });

		window.dispatchEvent(new CustomEvent('loadSharedTrip', { detail: sharedTrip }));
		await waitFor(() => expect(navigation.replaceState).toHaveBeenCalled());

		const user = userEvent.setup();
		const clearButtons = container.querySelectorAll('#from-location-input ~ button');
		await user.click(clearButtons[0]);

		await waitFor(() => {
			const url = navigation.replaceState.mock.calls.at(-1)[0];
			expect(url.searchParams.has('from')).toBe(false);
			expect(url.searchParams.has('to')).toBe(false);
		});

		unmount();
	});

	it('surfaces an error via handleTripPlan instead of a blank state when the request fails outright', async () => {
		mockPlanNetworkFailure();
		const { unmount } = render(TripPlan, { props });

		window.dispatchEvent(new CustomEvent('loadSharedTrip', { detail: sharedTrip }));

		await waitFor(() => expect(props.handleTripPlan).toHaveBeenCalled());

		expect(props.handleTripPlan).toHaveBeenCalledWith({
			data: { error: { id: 'REQUEST_FAILED', msg: expect.any(String) } }
		});
		// A failed plan must not be treated as shareable/recent
		expect(navigation.replaceState).not.toHaveBeenCalled();

		unmount();
	});

	it('surfaces an error via handleTripPlan when a shared link has broken/invalid params', async () => {
		const { unmount } = render(TripPlan, { props });

		window.dispatchEvent(new CustomEvent('invalidSharedTrip'));
		await tick();

		expect(props.handleTripPlan).toHaveBeenCalledWith({
			data: { error: { id: 'INVALID_SHARED_LINK', msg: expect.any(String) } }
		});

		unmount();
	});

	it('does not throw when a loadSharedTrip event has a malformed detail payload', async () => {
		const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { unmount } = render(TripPlan, { props });

		expect(() => {
			window.dispatchEvent(new CustomEvent('loadSharedTrip', { detail: null }));
		}).not.toThrow();
		await tick();

		expect(props.handleTripPlan).not.toHaveBeenCalled();
		consoleSpy.mockRestore();
		unmount();
	});

	it('still saves the trip when replaceState throws before the router is initialized', async () => {
		mockPlanSuccess();
		const setItemSpy = vi.spyOn(global.localStorage, 'setItem');
		vi.mocked(navigation.replaceState).mockImplementationOnce(() => {
			throw new Error('Cannot call replaceState(...) before the router is initialized');
		});
		const { unmount } = render(TripPlan, { props });

		window.dispatchEvent(new CustomEvent('loadSharedTrip', { detail: sharedTrip }));

		await waitFor(() => expect(props.handleTripPlan).toHaveBeenCalled());
		await waitFor(() => expect(setItemSpy).toHaveBeenCalled());

		setItemSpy.mockRestore();
		unmount();
	});
});

describe('Israel address-first coordinate links', () => {
	const origin = { lat: 31.812345678, lng: 35.201234567 };
	const destination = { lat: 31.792345678, lng: 35.221234567 };
	let props;
	let originalRegion;

	beforeEach(() => {
		originalRegion = env.PUBLIC_OBA_REGION_NAME;
		env.PUBLIC_OBA_REGION_NAME = 'ישראל';
		props = {
			mapProvider: {
				addPinMarker: vi.fn(() => ({})),
				removePinMarker: vi.fn(),
				clearAllPolylines: vi.fn()
			},
			handleTripPlan: vi.fn(),
			clearTripItineraries: vi.fn()
		};
	});

	afterEach(() => {
		if (originalRegion === undefined) delete env.PUBLIC_OBA_REGION_NAME;
		else env.PUBLIC_OBA_REGION_NAME = originalRegion;
		tripOptions.resetSession();
		vi.clearAllMocks();
		vi.unstubAllGlobals();
	});

	function response(body) {
		return { ok: true, json: async () => body };
	}

	it('resolves both shared-link labels and plans and shares the exact points', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input) => {
				const url = new URL(input, 'https://example.org');
				if (url.pathname === '/api/oba/reverse-geocode') {
					return response({
						location: {
							name:
								Number(url.searchParams.get('lat')) === origin.lat
									? 'רחוב לדוגמה 12, ירושלים'
									: 'רחוב אחר 5, ירושלים'
						}
					});
				}
				return response({ plan: { itineraries: [{ id: 'itin-1' }] } });
			})
		);
		const { container, unmount } = render(TripPlan, { props });
		window.dispatchEvent(
			new CustomEvent('loadSharedTrip', {
				detail: {
					selectedFrom: origin,
					selectedTo: destination,
					fromPlace: origin.lat + ',' + origin.lng,
					toPlace: destination.lat + ',' + destination.lng
				}
			})
		);
		await waitFor(() => {
			expect(container.querySelector('#from-location-input').value).toBe('רחוב לדוגמה 12, ירושלים');
			expect(container.querySelector('#to-location-input').value).toBe('רחוב אחר 5, ירושלים');
			expect(props.handleTripPlan).toHaveBeenCalled();
		});
		const calls = global.fetch.mock.calls.map(([input]) => new URL(input, 'https://example.org'));
		const plan = calls.find((url) => url.pathname === '/api/otp/plan');
		expect(plan.searchParams.get('fromPlace')).toBe(origin.lat + ',' + origin.lng);
		expect(plan.searchParams.get('toPlace')).toBe(destination.lat + ',' + destination.lng);
		expect(props.mapProvider.addPinMarker).toHaveBeenCalledWith(origin, expect.any(String));
		expect(props.mapProvider.addPinMarker).toHaveBeenCalledWith(destination, expect.any(String));
		const shared = navigation.replaceState.mock.calls.at(-1)[0];
		expect(shared.searchParams.get('from')).toBe(origin.lat + ',' + origin.lng);
		expect(shared.searchParams.get('to')).toBe(destination.lat + ',' + destination.lng);
		unmount();
	});

	it('ignores a late address from a previous map selection', async () => {
		let finishOld;
		const oldResult = new Promise((resolve) => {
			finishOld = resolve;
		});
		vi.stubGlobal(
			'fetch',
			vi
				.fn()
				.mockImplementationOnce(() => oldResult)
				.mockResolvedValue(response({ location: { name: 'הכתובת החדשה' } }))
		);
		const { container, unmount } = render(TripPlan, { props });
		window.dispatchEvent(
			new CustomEvent('setTripPlanLocation', {
				detail: { type: 'from', ...origin }
			})
		);
		window.dispatchEvent(
			new CustomEvent('setTripPlanLocation', {
				detail: { type: 'from', ...destination }
			})
		);
		await waitFor(() =>
			expect(container.querySelector('#from-location-input').value).toBe('הכתובת החדשה')
		);
		finishOld(response({ location: { name: 'הכתובת הישנה' } }));
		await tick();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(container.querySelector('#from-location-input').value).toBe('הכתובת החדשה');
		unmount();
	});
});
