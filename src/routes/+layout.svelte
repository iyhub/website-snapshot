<script lang="ts">
	import "../app.css";
	import favicon from "$lib/assets/favicon.svg";
	import Header from "$lib/components/Header.svelte";
	const domain = "https://webpika.iwhy.dev/";
	import GA from "$lib/components/GA.svelte";
	import { provideApiClient } from "$lib/api-client";
	let apiKey = $state("");
	provideApiClient(() => apiKey);

	let { children } = $props();
</script>

<svelte:head>
	<meta charset="utf-8" />
	<meta name="viewport" content="width=device-width, initial-scale=1" />
	<meta
		name="description"
		content="Free website screenshot tool - Capture screenshots of any website instantly. High-quality PNG downloads with streaming progress."
	/>
	<meta name="author" content="Website Screenshot Tool" />
	<meta name="robots" content="index, follow" />

	<meta property="og:type" content="website" />
	<meta property="og:url" content={domain} />
	<meta
		property="og:title"
		content="Website Screenshot Tool - Capture Any Webpage"
	/>
	<meta
		property="og:description"
		content="Free website screenshot tool - Capture screenshots of any website instantly. High-quality PNG downloads with streaming progress."
	/>
	<meta property="og:image" content={`${domain}og-image.png`} />

	<meta name="twitter:card" content="summary" />
	<meta name="twitter:site" content="webpika" />
	<meta name="twitter:image" content={`${domain}og-image.png`} />
	<meta
		name="twitter:title"
		content="Website Screenshot Tool - Capture Any Webpage"
	/>
	<meta
		name="twitter:description"
		content="Free website screenshot tool - Capture full-page screenshots of any website instantly."
	/>

	<link rel="icon" type="x-icon" href={"/favicon.ico"} />

	<title>Website Screenshot Tool - Free Online Screenshot Capture</title>

	<script type="application/ld+json">
		{
			"@context": "https://schema.org",
			"@type": "WebApplication",
			"name": "Website Screenshot Tool",
			"description": "Free online tool to capture high-quality screenshots of any webpage. Download PNG images instantly.",
			"url": "/",
			"applicationCategory": "UtilityApplication",
			"operatingSystem": "Web",
			"offers": {
				"@type": "Offer",
				"price": "0",
				"priceCurrency": "USD"
			},
			"featureList": [
				"Full-page screenshot capture",
				"Instant PNG download",
				"Streaming progress updates",
				"High-quality image output"
			]
		}
	</script>
</svelte:head>

<Header />
<div class="mx-auto flex max-w-screen-lg flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-3 sm:px-8">
	<label for="api-key" class="shrink-0 text-sm font-medium">API Key</label>
	<input
		id="api-key"
		type="password"
		bind:value={apiKey}
		autocomplete="off"
		spellcheck="false"
		maxlength="512"
		placeholder="Enter your API key"
		class="min-w-0 flex-1 rounded-lg border border-neutral-300 bg-transparent px-3 py-2 text-sm outline-none focus:border-neutral-600"
	/>
	<button type="button" onclick={() => apiKey = ""} disabled={!apiKey}
		class="self-end rounded-lg px-3 py-2 text-sm disabled:opacity-40 sm:self-auto">Clear</button>
</div>
{@render children?.()}
