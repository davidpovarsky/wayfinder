<script>
	import { debounce } from '$lib/utils';
	import { onMount, onDestroy } from 'svelte';
	import TripPlanSearchField from './TripPlanSearchField.svelte';
	import OptionsPill from './OptionsPill.svelte';
	import { browser } from '$app/environment';
	import { t } from 'svelte-i18n';
	import { ArrowLeftRight, History } from '@lucide/svelte';
	import {
		tripOptions,
		showTripOptionsModal,
		formatWalkDistance,
		effectiveDistanceUnit,
		DEFAULT_WALK_DISTANCE_METERS
	} from '$stores/tripOptionsStore';
	import { formatDepartureDisplay } from '$lib/dateTimeFormat';
	import { env } from '$env/dynamic/public';
	import { createRequestFromTripOptions, buildOTPParams, validateCoordinates } from '$lib/otp';
	import { swapTripLocations, clearTripPlanPins } from '$lib/tripPlanUtils';
	import { recentTrips } from '$stores/recentTripsStore';
	import RecentTripsList from './RecentTripsList.svelte';
	import { replaceState } from '$app/navigation';
	import { page } from '$app/stores';
	import { applyTripParams, clearTripUrl, formatCoord, parseCoord } from '$lib/urlState';

	const regionTz = env.PUBLIC_OBA_TIMEZONE || undefined;

	let { handleTripPlan, mapProvider, clearTripItineraries } = $props();

	let fromPlace = $state('');
	let toPlace = $state('');
	let fromResults = $state([]);
	let toResults = $state([]);
	let selectedFrom = $state(null);
	let selectedTo = $state(null);
	let sharedWaypoints = $state([]);
	let sharedMaxResults = $state(undefined);
	let sharedRankBy = $state(undefined);
	let isLoadingFrom = $state(false);
	let isLoadingTo = $state(false);
	let fromMarker;
	let toMarker;
	let loading = $state(false);
	let fromRequestId = 0;
	let toRequestId = 0;
	let fromAutocompleteRequestId = 0;
	let toAutocompleteRequestId = 0;
	let fromReverseRequestId = 0;
	let toReverseRequestId = 0;
	let reverseMounted = true;

	// A separate epoch for each field rejects late replies after edit,
	// replace, swap, clearing the field or unmount.
	async function resolveCoordinateLabel(coords, isFrom) {
		const epoch = isFrom ? ++fromReverseRequestId : ++toReverseRequestId;
		const query = new URLSearchParams({ lat: String(coords.lat), lng: String(coords.lng) });
		let label = null;
		try {
			const response = await fetch('/api/oba/reverse-geocode?' + query);
			if (response.ok) {
				const body = await response.json();
				label = typeof body.location?.name === 'string' ? body.location.name.trim() : null;
			}
		} catch {
			// A network error leaves the precisely selected coordinates intact.
		}
		if (!reverseMounted) return;
		if (epoch !== (isFrom ? fromReverseRequestId : toReverseRequestId)) return;
		const selected = isFrom ? selectedFrom : selectedTo;
		if (selected?.lat !== coords.lat || selected?.lng !== coords.lng) return;
		const fallback = env.PUBLIC_OBA_REGION_NAME === 'ישראל' ? 'מיקום במפה' : null;
		if (!label && !fallback) return;
		if (isFrom) fromPlace = label || fallback;
		else toPlace = label || fallback;
	}

	function isRawCoordinateLabel(label, coords) {
		if (!coords) return false;
		const parsed = parseCoord(label);
		return (
			!!parsed &&
			Math.abs(parsed.lat - coords.lat) < 0.00001 &&
			Math.abs(parsed.lng - coords.lng) < 0.00001
		);
	}

	// Recent trips stay behind a compact control so the plan form doesn't grow
	// a tall history list under From/To (see #577).
	let showRecentTrips = $state(false);

	async function fetchAutocompleteResults(query) {
		const response = await fetch(`/api/oba/place-suggestions?query=${encodeURIComponent(query)}`);

		if (!response.ok) {
			throw new Error('Error fetching location results');
		}
		const data = await response.json();

		return data.suggestions;
	}

	function invalidateAutocompleteRequest(isFrom) {
		if (isFrom) {
			return ++fromAutocompleteRequestId;
		}

		return ++toAutocompleteRequestId;
	}

	function isCurrentAutocompleteRequest(isFrom, requestId) {
		return isFrom ? requestId === fromAutocompleteRequestId : requestId === toAutocompleteRequestId;
	}

	async function fetchLocationResults(query, isFrom, requestId) {
		if (!isCurrentAutocompleteRequest(isFrom, requestId)) return;

		if (isFrom) {
			isLoadingFrom = true;
		} else {
			isLoadingTo = true;
		}

		try {
			const results = await fetchAutocompleteResults(query);

			if (!isCurrentAutocompleteRequest(isFrom, requestId)) return;

			isFrom ? (fromResults = results) : (toResults = results);
		} catch (error) {
			if (isCurrentAutocompleteRequest(isFrom, requestId)) {
				console.error('Error fetching location results:', error);
			}
		} finally {
			if (isCurrentAutocompleteRequest(isFrom, requestId)) {
				if (isFrom) {
					isLoadingFrom = false;
				} else {
					isLoadingTo = false;
				}
			}
		}
	}

	// Each field needs its own timer so typing in one cannot discard a queued
	// lookup for the other after that field's request token has advanced.
	const fetchFromLocationResults = debounce(
		(query, requestId) => fetchLocationResults(query, true, requestId),
		500
	);
	const fetchToLocationResults = debounce(
		(query, requestId) => fetchLocationResults(query, false, requestId),
		500
	);

	async function geocodeLocation(locationName) {
		const response = await fetch(
			`/api/oba/geocode-location?query=${encodeURIComponent(locationName)}`
		);

		if (!response.ok) {
			throw new Error("Couldn't geocode location");
		}

		const geocodeLocationData = await response.json();

		return geocodeLocationData;
	}

	async function handleSearchInput(query, isFrom) {
		if (isFrom) ++fromReverseRequestId;
		else ++toReverseRequestId;
		// Retyping a field starts a new trip, so drop any prior results/empty-state
		// (and the parent's hasPlanned flag) instead of letting "No itineraries
		// found" linger under the form while the rider edits.
		clearTripItineraries();
		const requestId = invalidateAutocompleteRequest(isFrom);
		if (query.trim() === '') {
			if (isFrom) {
				fromResults = [];
				isLoadingFrom = false;
			} else {
				toResults = [];
				isLoadingTo = false;
			}
			return;
		}
		const fetchResults = isFrom ? fetchFromLocationResults : fetchToLocationResults;
		fetchResults(query, requestId);
	}

	async function selectLocation(suggestion, isFrom) {
		if (isFrom) ++fromReverseRequestId;
		else ++toReverseRequestId;
		const currentRequestId = isFrom ? ++fromRequestId : ++toRequestId;

		if (isFrom) {
			fromResults = [];
		} else {
			toResults = [];
		}

		try {
			// MOT suggestions include verified coordinates. Use the exact selected
			// suggestion rather than geocoding its potentially ambiguous name again.
			const direct = suggestion?.coordinates;
			const coordinates =
				direct && Number.isFinite(Number(direct.lat)) && Number.isFinite(Number(direct.lng))
					? { lat: Number(direct.lat), lng: Number(direct.lng) }
					: (await geocodeLocation(suggestion.name)).location?.geometry?.location;
			if (!coordinates) throw new Error('Selected location has no coordinates');

			const isStale = isFrom
				? currentRequestId !== fromRequestId
				: currentRequestId !== toRequestId;

			if (isStale) {
				return;
			}

			if (isFrom) {
				if (fromMarker) {
					mapProvider.removePinMarker(fromMarker);
				}
				selectedFrom = coordinates;
				fromMarker = mapProvider.addPinMarker(selectedFrom, $t('trip-planner.from'));
				fromPlace = suggestion.name;
			} else {
				if (toMarker) {
					mapProvider.removePinMarker(toMarker);
				}
				selectedTo = coordinates;
				toMarker = mapProvider.addPinMarker(selectedTo, $t('trip-planner.to'));
				toPlace = suggestion.name;
			}
		} catch (error) {
			console.error('Error selecting location:', error);
		}
	}

	function clearInput(isFrom) {
		if (isFrom) ++fromReverseRequestId;
		else ++toReverseRequestId;
		invalidateAutocompleteRequest(isFrom);
		if (isFrom) {
			fromPlace = '';
			fromResults = [];
			isLoadingFrom = false;
			selectedFrom = null;
			if (fromMarker) {
				mapProvider.removePinMarker(fromMarker);
				fromMarker = null;
			}
		} else {
			toPlace = '';
			toResults = [];
			isLoadingTo = false;
			selectedTo = null;
			if (toMarker) {
				mapProvider.removePinMarker(toMarker);
				toMarker = null;
			}
		}
		clearTripItineraries();
		clearTripUrl();
	}

	function dismissSearchResults(isFrom) {
		invalidateAutocompleteRequest(isFrom);
		if (isFrom) {
			fromResults = [];
			isLoadingFrom = false;
		} else {
			toResults = [];
			isLoadingTo = false;
		}
	}

	function swapLocations() {
		++fromReverseRequestId;
		++toReverseRequestId;
		const result = swapTripLocations({
			fromPlace,
			toPlace,
			selectedFrom,
			selectedTo,
			fromMarker,
			toMarker,
			mapProvider,
			t: $t
		});

		fromPlace = result.fromPlace;
		toPlace = result.toPlace;
		selectedFrom = result.selectedFrom;
		selectedTo = result.selectedTo;
		fromMarker = result.fromMarker;
		toMarker = result.toMarker;
		// A swap may interrupt an in-flight reverse lookup. Re-resolve only
		// coordinates still displayed as raw numbers in their new field.
		if (isRawCoordinateLabel(fromPlace, selectedFrom))
			void resolveCoordinateLabel(selectedFrom, true);
		if (isRawCoordinateLabel(toPlace, selectedTo)) void resolveCoordinateLabel(selectedTo, false);
		sharedWaypoints = [...sharedWaypoints].reverse();
	}

	// Always resolves to an OTP-response-shaped object ({ plan } or { error }),
	// never null. A shared link recipient has no context to recover from a
	// silent failure, so every failure path here (bad coordinates, network
	// error, non-2xx response) is surfaced as an { error } result instead of
	// being swallowed — the caller can then always call handleTripPlan and let
	// the itinerary modal show a message rather than leaving a blank screen.
	async function fetchTripPlan(from, to) {
		const fromValidation = validateCoordinates(from);
		const toValidation = validateCoordinates(to);

		if (!fromValidation.valid || !toValidation.valid) {
			const message = fromValidation.error || toValidation.error;
			console.error('Invalid coordinates:', message);
			return { error: { id: 'INVALID_COORDINATES', msg: $t('trip-planner.request_failed') } };
		}

		try {
			const request = createRequestFromTripOptions(from, to, $tripOptions);
			// Keep the original MOT planning point instead of rounding Israel
			// coordinates through the legacy four-decimal OTP serializer.
			if (env.PUBLIC_OBA_REGION_NAME === 'ישראל') {
				request.fromPlace = formatCoord(from, true);
				request.toPlace = formatCoord(to, true);
			}
			const params = buildOTPParams(request);
			for (const waypoint of sharedWaypoints)
				params.append('via', formatCoord(waypoint, env.PUBLIC_OBA_REGION_NAME === 'ישראל'));
			if (sharedMaxResults !== undefined) params.set('max_results', String(sharedMaxResults));
			if (sharedRankBy) params.set('rank_by', sharedRankBy);

			const url = `/api/otp/plan?${params}`;
			const response = await fetch(url);

			if (!response.ok) {
				throw new Error(`Error planning trip: ${response.statusText}`);
			}

			/** @type {import('$lib/types').TripPlanResponse} */
			const data = await response.json();

			return data;
		} catch (error) {
			console.error(error.message);
			return { error: { id: 'REQUEST_FAILED', msg: $t('trip-planner.request_failed') } };
		}
	}

	// Reflect the planned trip in the URL so it can be copied and shared. Uses
	// replaceState to keep the shareable link current without stacking history.
	// Guarded: replaceState throws if called before SvelteKit's router has
	// initialized, and failing to update the shareable link should never break
	// the actual trip the user just planned.
	function syncTripUrl() {
		if (!browser || !selectedFrom || !selectedTo) return;
		try {
			const base = window?.location?.href || $page.url;
			const url = new URL(base);
			applyTripParams(url, {
				selectedFrom,
				selectedTo,
				fromPlace,
				toPlace,
				preserveCoordinates: env.PUBLIC_OBA_REGION_NAME === 'ישראל',
				departureType: $tripOptions.departureType,
				departureDate: $tripOptions.departureDate,
				departureTime: $tripOptions.departureTime,
				waypoints: sharedWaypoints,
				maxResults: sharedMaxResults,
				rankBy: sharedRankBy
			});
			// using `resolve` would drop trip params
			// eslint-disable-next-line svelte/no-navigation-without-resolve
			replaceState(url, {});
		} catch (e) {
			console.warn('Failed to update shareable trip URL:', e);
		}
	}

	async function planTrip() {
		if (!selectedFrom || !selectedTo) {
			return;
		}

		loading = true;
		try {
			mapProvider.clearAllPolylines();

			if (fromMarker) {
				mapProvider.removePinMarker(fromMarker);
			}
			if (toMarker) {
				mapProvider.removePinMarker(toMarker);
			}

			fromMarker = mapProvider.addPinMarker(selectedFrom, $t('trip-planner.from'));
			toMarker = mapProvider.addPinMarker(selectedTo, $t('trip-planner.to'));

			// fetchTripPlan always resolves (never null/throws), so the itinerary
			// modal opens either with results or a visible error — a shared-link
			// recipient never lands on a blank, dead-end map.
			const data = await fetchTripPlan(selectedFrom, selectedTo);
			handleTripPlan({ data });

			if (!data.error) {
				syncTripUrl();

				try {
					recentTrips.addTrip({
						fromPlace,
						toPlace,
						selectedFrom,
						selectedTo
					});
				} catch (e) {
					console.warn('Failed to save trip to recent history:', e);
				}
			}
		} catch (error) {
			console.error('Unexpected error while planning trip:', error);
		} finally {
			loading = false;
		}
	}

	let tabSwitchedHandler;
	let setTripPlanLocationHandler;
	let tripPlanModalClosedHandler;

	// Remove the From/To pins when the itineraries modal closes, but keep the form inputs so the user can tweak options and re-plan in one click. The pins are recreated by planTrip() on the next search.
	function handleTripPlanModalClosed() {
		const result = clearTripPlanPins({ fromMarker, toMarker, mapProvider });
		fromMarker = result.fromMarker;
		toMarker = result.toMarker;
	}

	function handleSetTripPlanLocation(e) {
		const { type, lat, lng } = e.detail;
		const coords = { lat, lng };
		const label = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
		if (type === 'from') ++fromReverseRequestId;
		if (type === 'to') ++toReverseRequestId;

		clearTripItineraries();

		if (type === 'from') {
			if (fromMarker) {
				mapProvider.removePinMarker(fromMarker);
			}
			selectedFrom = coords;
			fromPlace = label;
			fromResults = [];
			fromMarker = mapProvider.addPinMarker(coords, $t('trip-planner.from'));
			void resolveCoordinateLabel(coords, true);
		} else if (type === 'to') {
			if (toMarker) {
				mapProvider.removePinMarker(toMarker);
			}
			selectedTo = coords;
			toPlace = label;
			toResults = [];
			toMarker = mapProvider.addPinMarker(coords, $t('trip-planner.to'));
			void resolveCoordinateLabel(coords, false);
		}
	}

	// Restore a shared trip from the URL: hydrate the form, drop the pins, and run
	// the search so the recipient lands on the same itinerary. Wrapped in
	// try/catch: this runs from a window event with no caller to report to, so a
	// malformed detail payload must not become an unhandled rejection — planTrip
	// itself already can't throw, but this also guards the destructuring above it.
	async function handleLoadSharedTrip(e) {
		try {
			const {
				selectedFrom: from,
				selectedTo: to,
				fromPlace: fp,
				toPlace: tp,
				departureType = 'now',
				departureDate = null,
				departureTime = null,
				waypoints = [],
				maxResults = undefined,
				rankBy = undefined
			} = e.detail;
			sharedWaypoints = waypoints;
			sharedMaxResults = maxResults;
			sharedRankBy = rankBy;
			// Set BEFORE planTrip() reads $tripOptions and generates OTP parameters.
			// An ordinary from/to link resets any prior scheduled trip to "now".
			tripOptions.setSession('departureType', departureType);
			tripOptions.setSession('departureDate', departureDate);
			tripOptions.setSession('departureTime', departureTime);
			fromPlace = fp;
			toPlace = tp;
			selectedFrom = from;
			selectedTo = to;
			++fromReverseRequestId;
			++toReverseRequestId;
			if (isRawCoordinateLabel(fp, from)) void resolveCoordinateLabel(from, true);
			if (isRawCoordinateLabel(tp, to)) void resolveCoordinateLabel(to, false);
			fromResults = [];
			toResults = [];
			await planTrip();
		} catch (error) {
			console.error('Failed to restore shared trip:', error);
		}
	}

	// A shared link had a "from"/"to" param present but it didn't parse (broken,
	// truncated, out of range). Surface that in the same itinerary modal used for
	// every other trip-planning failure rather than leaving a silent blank map.
	function handleInvalidSharedTrip() {
		handleTripPlan({
			data: { error: { id: 'INVALID_SHARED_LINK', msg: $t('trip-planner.invalid_shared_link') } }
		});
	}

	let loadSharedTripHandler;
	let invalidSharedTripHandler;

	onMount(() => {
		if (browser) {
			tabSwitchedHandler = () => {
				sharedWaypoints = [];
				sharedMaxResults = undefined;
				sharedRankBy = undefined;
				clearInput(true);
				clearInput(false);
			};
			setTripPlanLocationHandler = handleSetTripPlanLocation;
			tripPlanModalClosedHandler = handleTripPlanModalClosed;
			loadSharedTripHandler = handleLoadSharedTrip;
			invalidSharedTripHandler = handleInvalidSharedTrip;
			window.addEventListener('tabSwitched', tabSwitchedHandler);
			window.addEventListener('setTripPlanLocation', setTripPlanLocationHandler);
			window.addEventListener('tripPlanModalClosed', tripPlanModalClosedHandler);
			window.addEventListener('loadSharedTrip', loadSharedTripHandler);
			window.addEventListener('invalidSharedTrip', invalidSharedTripHandler);
		}
	});

	onDestroy(() => {
		reverseMounted = false;
		++fromReverseRequestId;
		++toReverseRequestId;
		// Safety when the plan tab unmounts before tabSwitched runs.
		if (mapProvider && (fromMarker || toMarker)) {
			const result = clearTripPlanPins({ fromMarker, toMarker, mapProvider });
			fromMarker = result.fromMarker;
			toMarker = result.toMarker;
		}
		if (browser) {
			if (tabSwitchedHandler) {
				window.removeEventListener('tabSwitched', tabSwitchedHandler);
			}
			if (setTripPlanLocationHandler) {
				window.removeEventListener('setTripPlanLocation', setTripPlanLocationHandler);
			}
			if (tripPlanModalClosedHandler) {
				window.removeEventListener('tripPlanModalClosed', tripPlanModalClosedHandler);
			}
			if (loadSharedTripHandler) {
				window.removeEventListener('loadSharedTrip', loadSharedTripHandler);
			}
			if (invalidSharedTripHandler) {
				window.removeEventListener('invalidSharedTrip', invalidSharedTripHandler);
			}
		}
	});

	async function handleRecentTripSelect(trip) {
		++fromReverseRequestId;
		++toReverseRequestId;
		showRecentTrips = false;
		fromPlace = trip.fromPlace;
		toPlace = trip.toPlace;
		selectedFrom = trip.fromCoords;
		selectedTo = trip.toCoords;
		if (isRawCoordinateLabel(trip.fromPlace, trip.fromCoords))
			void resolveCoordinateLabel(trip.fromCoords, true);
		if (isRawCoordinateLabel(trip.toPlace, trip.toCoords))
			void resolveCoordinateLabel(trip.toCoords, false);

		// Auto-run the search
		await planTrip();
	}
</script>

<div>
	<!-- From/To fields: Mobile flexbox (labels above fields) | sm+: stacked vertical -->
	<div class="flex flex-row items-center justify-between gap-x-2">
		<div class="flex w-full flex-col gap-y-4">
			<!-- From: mobile-only label -->
			<label
				for="from-location-input"
				class="pt-2 text-xs font-medium text-gray-700 sm:hidden dark:text-white"
			>
				{$t('trip-planner.from')}:
			</label>
			<!-- From: field wrapper -->
			<div>
				<label
					for="from-location-input"
					class="hidden text-sm font-medium text-gray-700 sm:block dark:text-white"
				>
					{$t('trip-planner.from')}:
				</label>
				<div class="sm:mt-1">
					<TripPlanSearchField
						inputId="from-location-input"
						place={fromPlace}
						results={fromResults}
						isLoading={isLoadingFrom}
						onInput={(query) => handleSearchInput(query, true)}
						onClear={() => clearInput(true)}
						onSelect={(location) => selectLocation(location, true)}
						onDismiss={() => dismissSearchResults(true)}
					/>
				</div>
			</div>

			<!-- To: mobile-only label -->
			<label
				for="to-location-input"
				class="pt-2 text-xs font-medium text-gray-700 sm:hidden dark:text-white"
			>
				{$t('trip-planner.to')}:
			</label>
			<!-- To: field wrapper -->
			<div>
				<label
					for="to-location-input"
					class="hidden text-sm font-medium text-gray-700 sm:block dark:text-white"
				>
					{$t('trip-planner.to')}:
				</label>
				<div class="sm:mt-1">
					<TripPlanSearchField
						inputId="to-location-input"
						place={toPlace}
						results={toResults}
						isLoading={isLoadingTo}
						onInput={(query) => handleSearchInput(query, false)}
						onClear={() => clearInput(false)}
						onSelect={(location) => selectLocation(location, false)}
						onDismiss={() => dismissSearchResults(false)}
					/>
				</div>
			</div>
		</div>
		<!-- Swap Button: centered between From and To -->
		<div class="flex justify-center">
			<button
				type="button"
				onclick={swapLocations}
				disabled={!fromPlace && !toPlace}
				aria-label={$t('trip-planner.swap_locations')}
				class="flex h-8 w-8 items-center justify-center rounded-full border border-gray-300 bg-white text-gray-600 transition-all hover:bg-gray-50 hover:text-gray-900 disabled:cursor-not-allowed disabled:border-gray-200 disabled:bg-gray-100 disabled:text-gray-300 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-200 dark:disabled:border-gray-700 dark:disabled:bg-gray-800 dark:disabled:text-gray-600"
			>
				<ArrowLeftRight class="h-4 w-4 rotate-90" />
			</button>
		</div>
	</div>

	{#if sharedWaypoints.length}
		<div class="mt-2 space-y-1 rounded-md border border-gray-300 p-2 dark:border-gray-600">
			<div class="text-xs font-medium">{$t('trip-planner.waypoints')}</div>
			{#each sharedWaypoints as waypoint, i (waypoint)}
				<div class="flex items-center justify-between gap-2 text-sm">
					<span>{i + 1}. {formatCoord(waypoint)}</span>
					<button
						type="button"
						class="px-2 text-gray-500"
						aria-label={$t('trip-planner.remove_waypoint')}
						onclick={() => {
							sharedWaypoints = sharedWaypoints.filter((_, n) => n !== i);
							clearTripItineraries();
							syncTripUrl();
						}}>×</button
					>
				</div>
			{/each}
			<div class="text-xs text-gray-500">{$t('trip-planner.waypoints_notice')}</div>
		</div>
	{/if}
	{#if sharedMaxResults !== undefined || sharedRankBy}
		<div class="mt-2 flex flex-wrap gap-1.5">
			{#if sharedMaxResults !== undefined}<OptionsPill
					icon="≡"
					label={$t('trip-planner.result_limit', { values: { count: sharedMaxResults } })}
				/>{/if}
			{#if sharedRankBy}<OptionsPill
					icon="↕"
					label={$t('trip-planner.rank_' + sharedRankBy)}
				/>{/if}
		</div>
	{/if}

	<!-- Options Pills (only show non-default options) -->
	{#if $tripOptions.departureType !== 'now' || $tripOptions.wheelchair || $tripOptions.optimize === 'fewestTransfers' || $tripOptions.maxWalkDistance !== DEFAULT_WALK_DISTANCE_METERS}
		<div class="mt-4 flex flex-wrap gap-1.5">
			{#if $tripOptions.departureType !== 'now'}
				<OptionsPill icon="🕐" label={formatDepartureDisplay($tripOptions, $t, regionTz)} />
			{/if}
			{#if $tripOptions.wheelchair}
				<OptionsPill icon="♿" label={$t('trip-planner.wheelchair')} />
			{/if}
			{#if $tripOptions.optimize === 'fewestTransfers'}
				<OptionsPill icon="🔄" label={$t('trip-planner.fewest_transfers')} />
			{/if}
			{#if $tripOptions.maxWalkDistance !== DEFAULT_WALK_DISTANCE_METERS}
				<OptionsPill
					icon="🚶"
					label={formatWalkDistance($tripOptions.maxWalkDistance, $effectiveDistanceUnit)}
				/>
			{/if}
		</div>
	{/if}

	<!-- Button Row -->
	<div class="mt-4 flex items-stretch gap-2">
		<button
			type="button"
			onclick={() => showTripOptionsModal.set(true)}
			class="inline-flex items-center justify-center rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-xs transition-colors hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
		>
			{$t('trip-planner.options')}
		</button>
		{#if $recentTrips.length > 0}
			<button
				type="button"
				onclick={() => (showRecentTrips = !showRecentTrips)}
				aria-expanded={showRecentTrips}
				aria-controls="trip-plan-recent-trips"
				class="inline-flex items-center justify-center gap-1.5 rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-xs transition-colors hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
				class:border-brand-accent={showRecentTrips}
				class:text-brand-accent={showRecentTrips}
				class:dark:border-brand={showRecentTrips}
				class:dark:text-brand={showRecentTrips}
			>
				<History class="h-3.5 w-3.5" />
				<span class="hidden md:inline">{$t('trip-planner.recents')}</span>
				<span class="sr-only md:hidden">{$t('trip-planner.recent_searches')}</span>
			</button>
		{/if}
		<div class="flex-1"></div>
		<button
			onclick={planTrip}
			class="flex items-center justify-center rounded-md bg-brand-accent px-4 py-2 text-white shadow-md transition-colors hover:bg-brand-accent-dark disabled:cursor-not-allowed disabled:bg-gray-300 dark:bg-green-800 dark:hover:bg-green-900 disabled:dark:bg-gray-700/50 disabled:dark:text-gray-400"
			disabled={!selectedFrom || !selectedTo}
		>
			{#if loading}
				<svg
					class="mr-2 h-5 w-5 animate-spin text-white disabled:dark:text-gray-400"
					xmlns="http://www.w3.org/2000/svg"
					fill="none"
					viewBox="0 0 24 24"
					aria-hidden="true"
				>
					<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"
					></circle>
					<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
				</svg>
				{$t('trip-planner.planning')}...
			{:else}
				{$t('trip-planner.plan_your_trip')}
			{/if}
		</button>
	</div>

	{#if showRecentTrips && $recentTrips.length > 0}
		<div id="trip-plan-recent-trips">
			<RecentTripsList onSelect={handleRecentTripSelect} />
		</div>
	{/if}
</div>
