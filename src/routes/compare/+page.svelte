<!-- eslint-disable svelte/block-lang -->
<script>
	import { page } from '$app/stores';
	import { t } from 'svelte-i18n';
	import MapContainer from '$components/MapContainer.svelte';
	import { isMapLoaded } from '$src/stores/mapStore';
	import {
		parseComparisonRouteIds,
		loadRouteComparison,
		sharedComparisonStops
	} from '$lib/routeComparison.js';

	let ids = $derived(parseComparisonRouteIds($page.url.searchParams));
	let mapProvider = $state(null);
	let rows = $state([]);
	let loading = $state(true);
	let failed = $state(false);
	let shared = $derived(rows.length > 0 ? sharedComparisonStops(rows) : null);

	$effect(() => {
		const requested = ids;
		const provider = mapProvider;
		const ready = $isMapLoaded;
		rows = [];
		failed = false;
		loading = true;
		if (!requested || !provider || !ready) return;
		const controller = new AbortController();
		const lines = [];
		// Use the provider's existing projection, rendering and camera fit.
		loadRouteComparison(requested, provider, controller.signal, (line) => lines.push(line))
			.then((result) => {
				if (controller.signal.aborted || !result) return;
				rows = result;
				loading = false;
			})
			.catch(() => {
				if (controller.signal.aborted) return;
				failed = true;
				loading = false;
			});
		return () => {
			controller.abort();
			for (const line of lines) provider.removePolyline(line);
		};
	});
</script>

<svelte:head>
	<title>{$t('route_comparison.title')}</title>
</svelte:head>

{#if ids}
	<div class="flex h-full min-h-0 flex-col md:flex-row-reverse">
		<div class="relative min-h-0 flex-1" aria-label={$t('route_comparison.map_label')}>
			<MapContainer
				bind:mapProvider
				handleStopMarkerSelect={() => {}}
				startInTripPlanMode={true}
				isRouteSelected={true}
			/>
		</div>
		<section
			class="max-h-[45%] shrink-0 overflow-y-auto border-t border-gray-200 bg-white p-4 md:max-h-full md:w-80 md:border-e md:border-t-0 dark:border-gray-700 dark:bg-gray-900"
			aria-label={$t('route_comparison.title')}
		>
			<h1 class="mb-2 text-lg font-semibold">{$t('route_comparison.title')}</h1>
			<p class="mb-3 text-sm text-gray-600 dark:text-gray-300">
				{$t('route_comparison.planned_only')}
			</p>
			{#if loading}
				<p role="status" class="text-sm">{$t('route_comparison.loading')}</p>
			{:else if failed}
				<p role="alert" class="text-sm text-red-700 dark:text-red-300">
					{$t('route_comparison.unavailable')}
				</p>
			{:else}
				{#each rows as row (row.id)}
					<div class="mb-2 flex gap-3 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
						<span class="mt-2 h-1 w-7 shrink-0 rounded" style:background-color={row.color}></span>
						<div class="min-w-0">
							<p class="font-semibold">{$t('route')} {row.shortName || row.id}</p>
							{#if row.description}<p class="text-sm">{row.description}</p>{/if}
							<p class="text-xs text-gray-500 dark:text-gray-300">{row.id}</p>
							{#if row.status !== 'ready'}
								<p class="mt-1 text-sm text-amber-800 dark:text-amber-300">
									{$t('route_comparison.' + row.status)}
								</p>
							{/if}
						</div>
					</div>
				{/each}
				{#if shared !== null}
					<p class="mt-3 text-sm font-medium">
						{$t('route_comparison.shared_stops', { values: { count: shared.length } })}
					</p>
				{:else}
					<p class="mt-3 text-sm text-gray-600 dark:text-gray-300">
						{$t('route_comparison.shared_unknown')}
					</p>
				{/if}
			{/if}
		</section>
	</div>
{:else}
	<div class="mx-auto max-w-lg p-6">
		<h1 class="mb-3 text-lg font-semibold">{$t('route_comparison.title')}</h1>
		<p role="alert">{$t('route_comparison.invalid')}</p>
	</div>
{/if}
