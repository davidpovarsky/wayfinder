<script lang="ts">
	import BottomSheet from '$components/navigation/BottomSheet.svelte';
	import LoadingSpinner from '$components/LoadingSpinner.svelte';
	import ItineraryDetails from './ItineraryDetails.svelte';
	import ItineraryTab from './ItineraryTab.svelte';
	import TripPlan from './TripPlan.svelte';
	import { X, Map as MapIcon, List } from '@lucide/svelte';
	import { keybinding } from '$lib/keybinding';
	import { onDestroy, onMount } from 'svelte';
	import { t } from 'svelte-i18n';
	import { browser } from '$app/environment';
	import { notifyPartialRouteShape } from '$lib/routeNotifications';
	import { notifications } from '$stores/notificationStore';
	import { panelFitPadding } from '$lib/mapFitPadding.js';
	import { plannedBoardingApproach } from '$lib/boardingApproach.js';
	import { calculateMidpoint } from '$lib/mathUtils.js';
	import {
		fetchAndUpdateVehiclesForRoutes,
		removeVehicleMarkersForRoutes
	} from '$lib/vehicleUtils.js';
	import type {
		Itinerary,
		ItineraryLeg,
		MapProvider,
		TripPlanError,
		TripPlanResponse
	} from '$lib/types';

	// Opaque provider handle, only ever passed back to `removePolyline`.
	type Polyline = NonNullable<Awaited<ReturnType<MapProvider['createPolyline']>>>;

	interface Props {
		// Required when `showForm` is true
		clearTripItineraries?: () => void;
		closePane: () => void;
		error?: TripPlanError | null;
		// Required when `showForm` is true
		handleTripPlan?: (tripPlanData: { data: TripPlanResponse }) => void;
		itineraries?: Itinerary[];
		loading?: boolean;
		mapProvider: MapProvider;
		// When true (mobile plan sheet), embed From/To form in this sheet
		showForm?: boolean;
		snap?: 'peek' | 'half' | 'full';
		// True after the rider submits a plan (even if zero results)
		tripPlanAttempted?: boolean;
	}

	let {
		clearTripItineraries,
		closePane,
		error = null,
		handleTripPlan,
		itineraries = [],
		loading = false,
		mapProvider,
		showForm = false,
		snap = $bindable('half'),
		tripPlanAttempted = false
	}: Props = $props();

	let expandedSteps: Record<number, boolean> = $state({});
	let activeTab = $state(0);
	let itineraryTabsContainer: HTMLElement | null = $state(null);
	let prevItinerariesRef: Itinerary[] | null = $state(null);
	// Id of the toast this modal raised, so closing it clears only its own.
	let notificationId: number | null = null;
	let sheetElement: HTMLElement | null = $state(null);

	function toggleSteps(index: number) {
		expandedSteps[index] = !expandedSteps[index];
		expandedSteps = { ...expandedSteps };
	}

	let vehicleInterval: number | null = null;
	let selectedVehicleRoutes: string[] = [];
	let vehicleRequestGeneration = 0;

	function stopLiveVehicles() {
		vehicleRequestGeneration++;
		if (vehicleInterval != null) clearInterval(vehicleInterval);
		vehicleInterval = null;
		if (selectedVehicleRoutes.length) {
			removeVehicleMarkersForRoutes(selectedVehicleRoutes, mapProvider);
		}
		selectedVehicleRoutes = [];
	}

	async function showLiveVehicles() {
		stopLiveVehicles();
		const legs = itineraries[activeTab]?.legs ?? [];
		// Real MOT route IDs are only present for transit legs. Never infer a
		// live bus's GPS from the route shape or walking leg geometry.
		// Local request-scoped lookup tables are not observed by Svelte templates.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const byId = new Map<string, { id: string; type: number }>();
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const colors = new Map<string, { line: string }>();
		for (const leg of legs) {
			if (leg.mode === 'WALK') continue;
			if (!leg.routeId || !/^mot:route:\d+$/.test(leg.routeId)) continue;
			byId.set(leg.routeId, { id: leg.routeId, type: leg.routeType ?? 3 });
			if (leg.routeColor) colors.set(leg.routeId, { line: '#' + leg.routeColor.replace(/^#/, '') });
		}
		selectedVehicleRoutes = [...byId.keys()];
		if (!selectedVehicleRoutes.length) return;
		const generation = vehicleRequestGeneration;
		const session = await fetchAndUpdateVehiclesForRoutes([...byId.values()], mapProvider, {
			colorsByRouteId: colors
		});
		if (generation !== vehicleRequestGeneration) {
			clearInterval(session.intervalId);
			removeVehicleMarkersForRoutes([...byId.keys()], mapProvider);
			return;
		}
		vehicleInterval = session.intervalId;
	}

	function setActiveTab(index: number) {
		if (index !== activeTab) {
			expandedSteps = {};
		}
		activeTab = index;
		drawRoute();
		void showLiveVehicles();
	}

	// Keep the itinerary selected while exposing the full map behind the sheet.
	function toggleJourneyMap() {
		if (snap === 'peek') {
			snap = 'half';
		} else {
			snap = 'peek';
			// Re-fit once the sheet's height animation has completed.
			window.setTimeout(() => {
				if (snap === 'peek' && itineraries.length > 0) drawRoute();
			}, 330);
		}
	}

	let currPolylines: Polyline[] = [];
	let drawToken = 0;
	let hasPlannedApproach = $state(false);

	// Build per-leg polyline style based on mode and route color
	function getLegPolylineStyle(leg: ItineraryLeg) {
		if (leg.mode === 'WALK') {
			return {
				color: '#888888',
				weight: 4,
				opacity: 0.7,
				dashArray: '8, 12',
				withArrow: false
			};
		}
		return {
			color: leg.routeColor ? `#${leg.routeColor}` : undefined,
			weight: 8,
			opacity: 0.98,
			casing: true,
			withArrow: false
		};
	}

	// A thin, light-blue PLANNED approach line before the boarding stop.
	// It is deliberately separate from live vehicle markers and never
	// implies that a particular bus has reached any point on this line.
	async function drawPlannedBusApproaches(legs: ItineraryLeg[], token: number) {
		for (const leg of legs.slice(0, 6)) {
			if (
				leg.mode === 'WALK' ||
				!/^mot:route:\d+$/.test(leg.routeId || '') ||
				!leg.from?.stopId ||
				!Number.isFinite(leg.from?.lat) ||
				!Number.isFinite(leg.from?.lon)
			)
				continue;
			let line: Polyline | null = null;
			try {
				const response = await fetch(
					'/api/oba/stops-for-route/' + encodeURIComponent(leg.routeId || ''),
					{ signal: AbortSignal.timeout(8000) }
				);
				if (token !== drawToken) return;
				if (!response.ok) continue;
				const body = await response.json();
				if (token !== drawToken) return;
				const encoded = plannedBoardingApproach(body?.data?.entry, leg);
				if (!encoded) continue;
				line = await mapProvider.createPolyline(encoded, {
					color: '#88abd6',
					weight: 4,
					opacity: 0.8,
					withArrow: false
				});
			} catch {
				// No route geometry or connectivity means no invented approach.
				continue;
			}
			// A later route/tab/map draw superseded this asynchronous request.
			if (token !== drawToken) {
				if (line) mapProvider.removePolyline(line);
				return;
			}
			if (line) {
				currPolylines.push(line);
				hasPlannedApproach = true;
			}
		}
	}

	// draw the current itinerary route based on the active itinerary tab
	async function drawRoute() {
		const token = ++drawToken;
		hasPlannedApproach = false;

		if (currPolylines.length > 0) {
			currPolylines.forEach((polyline) => {
				mapProvider.removePolyline(polyline);
			});
			currPolylines = [];
		}

		if (!itineraries?.length || !itineraries[activeTab]?.legs) {
			return;
		}

		let drawnCount = 0;
		let legCount = 0;
		const drawn: Polyline[] = [];

		for (const leg of itineraries[activeTab].legs) {
			// Counted before the geometry check: a leg with no geometry at all is
			// just as invisible on the map as one that fails to decode, so it has
			// to stay in the denominator or the gap goes unreported.
			legCount++;
			const shape = leg.legGeometry?.points;
			if (!shape) continue;
			const style = getLegPolylineStyle(leg);
			// Await: the Google provider's createPolyline is async and returns
			// null on decode failure — skip nulls instead of tracking a Promise.
			// A provider that throws instead of returning null must not reject
			// this fire-and-forget draw: that would skip the fit *and* the
			// midpoint fallback, stranding the camera with no route and no toast.
			let polyline = null;
			try {
				polyline = await mapProvider.createPolyline(shape, style);
			} catch (error) {
				console.error('Error creating itinerary leg polyline:', error);
			}
			// A newer draw (tab switch / new results) took over while we were
			// awaiting — remove the orphan so it can't strand on the map, then bail.
			if (token !== drawToken) {
				if (polyline) mapProvider.removePolyline(polyline);
				for (const prior of drawn) mapProvider.removePolyline(prior);
				return;
			}
			if (polyline) {
				drawn.push(polyline);
				drawnCount++;
			}
		}
		currPolylines = drawn;

		if (legCount > 0 && drawnCount < legCount) {
			notificationId = notifyPartialRouteShape();
		}

		const padding = panelFitPadding(sheetElement?.getBoundingClientRect(), {
			width: window.innerWidth,
			height: window.innerHeight
		});

		let fitted = false;
		try {
			fitted = await mapProvider.fitToPolylines?.({ padding });
		} catch (error) {
			console.error('Error fitting trip itinerary to view:', error);
		}
		if (token !== drawToken) return;

		if (!fitted) {
			// No drawable geometry (e.g. a leg missing legGeometry) — frame the
			// itinerary endpoints instead of leaving the camera where it was.
			// Endpoints are filtered rather than trusted: an empty legs array or a
			// leg missing from/to coordinates would otherwise throw here, or hand
			// calculateMidpoint a NaN it happily averages into a NaN flyTo.
			const legs = itineraries[activeTab].legs;
			const endpoints = [legs[0]?.from, legs.at(-1)?.to].filter(
				(point): point is { lat: number; lon: number } =>
					Number.isFinite(point?.lat) && Number.isFinite(point?.lon)
			);
			const midpoint = calculateMidpoint(endpoints);
			if (midpoint) {
				mapProvider.flyTo(midpoint.lat, midpoint.lon, 13);
			}
		}
		// Draw the separate optional approach *after* the principal route fit,
		// avoiding zoom shifts that depend on the speed of the MOT lookup.
		void drawPlannedBusApproaches(itineraries[activeTab].legs, token);
	}

	/**
	 * Converts vertical wheel input into horizontal scrolling for the itinerary tabs.
	 * Only active on screens at or above the md breakpoint (768px).
	 */
	function handleWheel(e: WheelEvent) {
		if (!browser || !itineraryTabsContainer) return;

		// Only apply on large screens (md breakpoint and above)
		const isLargeScreen = window.innerWidth >= 768;
		if (!isLargeScreen) return;

		// Prevent default vertical scroll
		e.preventDefault();

		// Scroll horizontally based on vertical wheel delta
		itineraryTabsContainer.scrollLeft += e.deltaY;
	}

	onMount(() => {
		if (browser && itineraryTabsContainer) {
			itineraryTabsContainer.addEventListener('wheel', handleWheel, { passive: false });
		}
	});

	/**
	 * Stop a route draw that has not finished and remove the lines it already added.
	 * The mobile plan sheet stays mounted when results are dismissed, so destroy-time
	 * cleanup alone cannot stop this draw.
	 */
	function cancelRouteDraw() {
		stopLiveVehicles();
		drawToken++;
		hasPlannedApproach = false;
		// Only the ArcGIS provider keeps view padding that needs resetting.
		mapProvider.resetPadding?.();
		// Partial-shape warnings auto-dismiss, but clear ours immediately on close
		// so it doesn't linger over the next view.
		notifications.dismiss(notificationId);
		notificationId = null;
		// currPolylines only ever holds polylines already awaited in drawRoute.
		currPolylines.forEach((polyline) => mapProvider.removePolyline(polyline));
		currPolylines = [];
	}

	$effect(() => {
		if (itineraries === prevItinerariesRef) return;
		expandedSteps = {};

		if (itineraries?.length > 0) {
			prevItinerariesRef = itineraries;
			activeTab = 0;
			drawRoute();
			void showLiveVehicles();
			return;
		}

		// Results were cleared while this sheet stayed open.
		if (prevItinerariesRef?.length) {
			prevItinerariesRef = itineraries;
			cancelRouteDraw();
			return;
		}

		prevItinerariesRef = itineraries;
	});

	onDestroy(() => {
		cancelRouteDraw();

		if (browser && itineraryTabsContainer) {
			itineraryTabsContainer.removeEventListener('wheel', handleWheel);
		}
	});

	let headerTitle = $derived(showForm ? $t('tabs.plan_trip') : $t('trip-planner.trip_itineraries'));
	let hasResults = $derived(itineraries.length > 0);
	// "No itineraries" empty state only after a plan attempt. It stays while the
	// rider edits the form and goes away when the trip is cleared.
	let showEmptyState = $derived(!loading && !hasResults && (!showForm || tripPlanAttempted));
</script>

<BottomSheet bind:snap bind:element={sheetElement}>
	{#snippet header()}
		<div class="flex items-center gap-2.5">
			<p class="min-w-0 flex-1 truncate text-base font-semibold text-black dark:text-white">
				{headerTitle}
			</p>
			{#if hasResults}
				<button
					type="button"
					onclick={toggleJourneyMap}
					class="inline-flex items-center gap-1 rounded-lg border border-brand-accent/40 bg-brand-accent/10 px-2.5 py-1.5 text-xs font-semibold text-brand-accent hover:bg-brand-accent/20 md:hidden"
					aria-label={snap === 'peek'
						? $t('trip-planner.show_details')
						: $t('trip-planner.show_map')}
				>
					{#if snap === 'peek'}
						<List class="h-4 w-4" />
						{$t('trip-planner.show_details')}
					{:else}
						<MapIcon class="h-4 w-4" />
						{$t('trip-planner.show_map')}
					{/if}
				</button>
			{/if}
			<button
				type="button"
				onclick={closePane}
				use:keybinding={{ code: 'Escape' }}
				class="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-gray-200 text-sm text-black hover:bg-gray-300 dark:bg-gray-700 dark:text-white dark:hover:bg-gray-600"
			>
				<X class="h-4 w-4" />
				<span class="sr-only">{$t('sheet.close')}</span>
			</button>
		</div>
		{#if hasPlannedApproach}
			<div class="mt-1 flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
				<span aria-hidden="true" class="h-1 w-6 shrink-0 rounded-full bg-[#88abd6]"></span>
				{$t('trip-planner.planned_boarding_approach')}
			</div>
		{/if}
	{/snippet}

	{#if showForm && handleTripPlan && clearTripItineraries}
		<div
			class={hasResults || loading || error
				? 'border-b border-gray-200 pb-4 dark:border-gray-700'
				: ''}
		>
			<TripPlan {mapProvider} {handleTripPlan} {tripPlanAttempted} {clearTripItineraries} />
		</div>
	{/if}

	{#if loading}
		<LoadingSpinner />
	{/if}

	{#if hasResults}
		<div class="itinerary-tabs" bind:this={itineraryTabsContainer}>
			<!-- FIXME: each block has no key -->
			<!-- eslint-disable-next-line svelte/require-each-key -->
			{#each itineraries as itinerary, index}
				<ItineraryTab {index} {activeTab} {setActiveTab} {itinerary} />
			{/each}
		</div>

		<div class="py-4">
			{#if itineraries[activeTab]}
				{#key activeTab}
					<div class="animate-fade-in">
						<ItineraryDetails itinerary={itineraries[activeTab]} {expandedSteps} {toggleSteps} />
					</div>
				{/key}
			{/if}
		</div>
	{:else if showEmptyState}
		<!-- On the mobile plan sheet this block sits below the From/To form, so
		     h-full would push the centered message past the visible body and below
		     the fold. Let it size to its content there; keep full-height centering
		     for the standalone desktop results sheet. -->
		<div class="flex flex-col items-center justify-center gap-3 py-12 {showForm ? '' : 'h-full'}">
			<p class="text-gray-400 dark:text-gray-500">
				{$t('trip-planner.no_itineraries_found')}
			</p>
			{#if error}
				<div
					class="mx-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 dark:border-red-800 dark:bg-red-900/20"
				>
					<p class="text-sm text-red-700 dark:text-red-400">{error.msg}</p>
					<p class="mt-1 text-xs text-red-500/70 dark:text-red-500/50">
						{$t('trip-planner.error_code')}: {error.id}
					</p>
				</div>
			{/if}
		</div>
	{/if}
</BottomSheet>

<style>
	.animate-fade-in {
		animation: fadeIn 0.2s ease-out;
	}

	@keyframes fadeIn {
		from {
			opacity: 0;
			transform: translateY(4px);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}
</style>
