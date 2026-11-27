<script lang="ts">
	import { getApiClient } from "$lib/api-client";
	const apiFetch = getApiClient();
	import { onDestroy } from "svelte";
	import downloadSimple from "$lib/assets/download-simple.svg";
	import {
		copyImageToClipboard,
		copyTextToClipboard,
	} from "$lib/utils/clipboard";
	import {
		FRAME_BACKDROPS,
		loadImageElement,
		renderFramedImage,
		type FramePadding,
		type FrameStyle,
	} from "$lib/utils/frame";

	interface ExtractedFavicon {
		url: string;
		dataUrl: string;
		contentType: string;
		format: "svg" | "png" | "ico" | "webp" | "jpeg" | "gif";
		sizes?: string;
		width?: number;
		height?: number;
		rel: string;
		byteSize: number;
	}

	let url = $state("https://github.com/iyhub/website-snapshot");
	let capturedUrl = $state("https://github.com/iyhub/website-snapshot");
	let fullPage = $state(false);
	let highDpi = $state(true);
	let extraWait = $state(0);

	// Optional post-capture frame customization
	let frameEnabled = $state(true);
	let frameStyle = $state<FrameStyle>("browser");
	let frameBackdropId = $state("studio");
	let framePadding = $state<FramePadding>("md");

	let loading = $state(false);
	let renderingFrame = $state(false);

	// Raw screenshot source
	let rawImageUrl = $state("/screenshots/screenshot-github.png");
	let rawImageBlob = $state<Blob | null>(null);
	let rawObjectUrl: string | null = null;
	let cachedSourceKey = "";
	let cachedImageEl: HTMLImageElement | null = null;

	// Final displayed / exported screenshot (raw or framed)
	let displayImageUrl = $state("/screenshots/screenshot-github.png");
	let displayImageBlob = $state<Blob | null>(null);
	let framedObjectUrl: string | null = null;
	let renderVersion = 0;

	// Extracted page favicons (SVG / PNG / ICO / etc.)
	let faviconLoading = $state(false);
	let favicons = $state<ExtractedFavicon[]>([]);
	let selectedFaviconIndex = $state(0);
	let faviconError = $state("");
	let faviconCopyState = $state<"idle" | "copied-img" | "copied-svg">("idle");
	let faviconCopyTimer: ReturnType<typeof setTimeout> | null = null;

	let selectedFavicon = $derived(favicons[selectedFaviconIndex] ?? null);

	let error = $state("");
	let progress = $state("");
	let copyStatus = $state<"idle" | "copying" | "copied" | "error">("idle");
	let copyError = $state("");
	let copyResetTimer: ReturnType<typeof setTimeout> | null = null;

	const frameStyles: { id: FrameStyle; label: string }[] = [
		{ id: "browser", label: "Browser" },
		{ id: "card", label: "Shadow" },
		{ id: "minimal", label: "Minimal" },
	];

	const paddingOptions: { id: FramePadding; label: string }[] = [
		{ id: "sm", label: "S" },
		{ id: "md", label: "M" },
		{ id: "lg", label: "L" },
	];

	function revokeFramedUrl() {
		if (framedObjectUrl) {
			URL.revokeObjectURL(framedObjectUrl);
			framedObjectUrl = null;
		}
	}

	function setRawImageResult(
		src: string,
		blob: Blob | null,
		sourceUrl: string,
		isObjectUrl = false,
	) {
		if (rawObjectUrl) {
			URL.revokeObjectURL(rawObjectUrl);
			rawObjectUrl = null;
		}
		if (isObjectUrl) {
			rawObjectUrl = src;
		}
		cachedSourceKey = "";
		cachedImageEl = null;
		rawImageUrl = src;
		rawImageBlob = blob;
		capturedUrl = sourceUrl;
		copyStatus = "idle";
		copyError = "";
	}

	$effect(() => {
		const src = rawImageUrl;
		const blob = rawImageBlob;
		const enabled = frameEnabled;
		const style = frameStyle;
		const backdropId = frameBackdropId;
		const padding = framePadding;
		const siteUrl = capturedUrl;

		if (typeof window === "undefined") return;

		const currentVersion = ++renderVersion;

		if (!src) {
			revokeFramedUrl();
			displayImageUrl = "";
			displayImageBlob = null;
			renderingFrame = false;
			return;
		}

		if (!enabled) {
			revokeFramedUrl();
			displayImageUrl = src;
			displayImageBlob = blob;
			renderingFrame = false;
			return;
		}

		renderingFrame = true;
		(async () => {
			try {
				let imgEl = cachedImageEl;
				if (!imgEl || cachedSourceKey !== src) {
					imgEl = await loadImageElement(blob ?? src);
					if (currentVersion !== renderVersion) return;
					cachedSourceKey = src;
					cachedImageEl = imgEl;
				}

				const { blob: framedBlob } = await renderFramedImage(imgEl, {
					enabled: true,
					style,
					backdropId,
					padding,
					url: siteUrl,
				});

				if (currentVersion !== renderVersion) return;

				const nextUrl = URL.createObjectURL(framedBlob);
				revokeFramedUrl();
				framedObjectUrl = nextUrl;
				displayImageUrl = nextUrl;
				displayImageBlob = framedBlob;
				copyStatus = "idle";
			} catch (err) {
				if (currentVersion !== renderVersion) return;
				console.warn("Failed to render screenshot frame:", err);
				revokeFramedUrl();
				displayImageUrl = src;
				displayImageBlob = blob;
			} finally {
				if (currentVersion === renderVersion) {
					renderingFrame = false;
				}
			}
		})();
	});

	function normalizeInputUrl(raw: string): string {
		const trimmed = raw.trim();
		if (!trimmed) return "";
		return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
	}

	function formatBytes(bytes: number): string {
		if (bytes < 1024) return `${bytes} B`;
		return `${(bytes / 1024).toFixed(1)} KB`;
	}

	function decodeSvgFromDataUrl(dataUrl: string): string {
		const base64 = dataUrl.split(",")[1] || "";
		const binary = atob(base64);
		const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
		return new TextDecoder().decode(bytes);
	}

	async function fetchFavicons(targetUrl: string) {
		faviconLoading = true;
		faviconError = "";
		favicons = [];
		selectedFaviconIndex = 0;
		faviconCopyState = "idle";

		try {
			const res = await apiFetch(
				`/api/favicon?url=${encodeURIComponent(targetUrl)}`,
			);
			if (!res.ok) {
				throw new Error(`Favicon fetch failed (${res.status})`);
			}
			const data = (await res.json()) as {
				favicons?: ExtractedFavicon[];
			};
			favicons = data.favicons ?? [];
			selectedFaviconIndex = 0;
		} catch (err) {
			faviconError =
				err instanceof Error ? err.message : "Failed to extract favicon";
		} finally {
			faviconLoading = false;
		}
	}

	async function captureScreenshotDirect() {
		const targetUrl = normalizeInputUrl(url);
		if (!targetUrl) return;
		url = targetUrl;

		loading = true;
		error = "";
		copyStatus = "idle";
		copyError = "";
		setRawImageResult("", null, targetUrl);
		progress = "Taking screenshot...";

		const clientStart = performance.now();

		// Extract page favicons in parallel so it adds zero latency to screenshot capture
		const faviconPromise = fetchFavicons(targetUrl);

		try {
			const params = new URLSearchParams({
				url: targetUrl,
				fullpage: String(fullPage),
				scale: highDpi ? "2" : "1",
			});
			if (extraWait > 0) {
				params.set("wait", String(extraWait));
			}

			const response = await apiFetch(`/api/screenshot?${params.toString()}`);

			if (!response.ok) {
				let message = `HTTP error! status: ${response.status}`;
				try {
					const errJson = await response.json();
					if (errJson?.message) message = errJson.message;
				} catch {
					// ignore non-JSON error body
				}
				throw new Error(message);
			}

			const serverTimeHeader = response.headers.get("X-Capture-Time");
			const blob = await response.blob();
			const urlObj = URL.createObjectURL(blob);
			setRawImageResult(urlObj, blob, targetUrl, true);

			const elapsedMs = serverTimeHeader
				? Number(serverTimeHeader)
				: Math.round(performance.now() - clientStart);
			progress = `Screenshot completed in ${(elapsedMs / 1000).toFixed(2)}s`;
		} catch (err) {
			error =
				err instanceof Error ? err.message : "Unknown error occurred";
			progress = "";
		} finally {
			loading = false;
			await faviconPromise;
		}
	}

	function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		void captureScreenshotDirect();
	}

	async function copyImage() {
		if (!displayImageUrl && !displayImageBlob) return;

		copyStatus = "copying";
		copyError = "";
		if (copyResetTimer) {
			clearTimeout(copyResetTimer);
			copyResetTimer = null;
		}

		try {
			await copyImageToClipboard(displayImageBlob ?? displayImageUrl);
			copyStatus = "copied";
			copyResetTimer = setTimeout(() => {
				copyStatus = "idle";
				copyResetTimer = null;
			}, 2000);
		} catch (err) {
			copyStatus = "error";
			copyError =
				err instanceof Error
					? err.message
					: "Failed to copy image to clipboard";
		}
	}

	function downloadImage() {
		if (!displayImageUrl) return;

		let hostname = "website";
		try {
			hostname = new URL(normalizeInputUrl(capturedUrl || url)).hostname;
		} catch {
			// fallback hostname
		}
		const timestamp = new Date().toISOString().slice(0, 10);
		const suffix = frameEnabled ? `-${frameStyle}` : "";
		const filename = `screenshot-${hostname}${suffix}-${timestamp}.png`;

		const a = document.createElement("a");
		a.href = displayImageUrl;
		a.download = filename;
		document.body.appendChild(a);
		a.click();
		document.body.removeChild(a);
	}

	function setFaviconCopied(state: "copied-img" | "copied-svg") {
		faviconCopyState = state;
		if (faviconCopyTimer) clearTimeout(faviconCopyTimer);
		faviconCopyTimer = setTimeout(() => {
			faviconCopyState = "idle";
			faviconCopyTimer = null;
		}, 2000);
	}

	async function copySelectedFaviconImage() {
		if (!selectedFavicon) return;
		faviconError = "";
		try {
			await copyImageToClipboard(selectedFavicon.dataUrl);
			setFaviconCopied("copied-img");
		} catch (err) {
			faviconError =
				err instanceof Error ? err.message : "Failed to copy favicon";
		}
	}

	async function copySelectedFaviconSvg() {
		if (!selectedFavicon || selectedFavicon.format !== "svg") return;
		faviconError = "";
		try {
			const svgText = decodeSvgFromDataUrl(selectedFavicon.dataUrl);
			await copyTextToClipboard(svgText);
			setFaviconCopied("copied-svg");
		} catch (err) {
			faviconError =
				err instanceof Error ? err.message : "Failed to copy SVG code";
		}
	}

	function downloadSelectedFavicon() {
		if (!selectedFavicon) return;

		let hostname = "website";
		try {
			hostname = new URL(normalizeInputUrl(capturedUrl || url)).hostname;
		} catch {
			// fallback hostname
		}

		const a = document.createElement("a");
		a.href = selectedFavicon.dataUrl;
		a.download = `favicon-${hostname}.${selectedFavicon.format}`;
		document.body.appendChild(a);
		a.click();
		document.body.removeChild(a);
	}

	onDestroy(() => {
		if (rawObjectUrl) URL.revokeObjectURL(rawObjectUrl);
		revokeFramedUrl();
		if (copyResetTimer) clearTimeout(copyResetTimer);
		if (faviconCopyTimer) clearTimeout(faviconCopyTimer);
	});
</script>

<main class="min-h-screen bg-gray-50 py-8 px-4">
	<div class="max-w-4xl mx-auto">
		<header class="mb-8">
			<h1 class="text-3xl font-bold text-gray-900 mb-2">
				Free Website Screenshot Tool
			</h1>
			<p class="text-lg text-gray-600">
				Capture high-quality screenshots and extract favicons (SVG / PNG / ICO)
				of any webpage instantly.
			</p>
		</header>

		<section class="bg-white rounded-lg shadow-md p-6">
			<h2 class="text-xl font-semibold text-gray-800 mb-4">API Usage</h2>

			<div class="space-y-4">
				<div>
					<h3 class="font-medium text-gray-700 mb-2">
						Direct Screenshot API (PNG)
					</h3>
					<code class="block bg-gray-100 p-3 rounded text-sm overflow-x-auto">
						GET /api/screenshot?url=https://example.com&amp;fullpage=false&amp;scale=2
					</code>
					<p class="text-xs text-gray-500 mt-1.5">
						Optional params: <code>fullpage</code>, <code>scale</code> (1-2),
						<code>width</code>, <code>height</code>, <code>wait</code> (0-10000ms).
					</p>
				</div>

				<div>
					<h3 class="font-medium text-gray-700 mb-2">
						Favicon Extraction API (SVG / PNG / ICO)
					</h3>
					<code class="block bg-gray-100 p-3 rounded text-sm overflow-x-auto">
						GET /api/favicon?url=https://example.com
					</code>
					<p class="text-xs text-gray-500 mt-1.5">
						Returns JSON with all extracted formats; add <code>&amp;raw=true</code>
						(and optional <code>&amp;format=svg|png|ico</code>) to return the raw icon file directly.
					</p>
				</div>
			</div>
		</section>

		<section class="bg-white rounded-lg shadow-md p-6 mb-8 mt-8">
			<h2 class="text-xl font-semibold text-gray-800 mb-4">
				Capture Website Screenshot
			</h2>

			<form onsubmit={handleSubmit} class="space-y-4">
				<div>
					<label
						for="website-url"
						class="block text-sm font-medium text-gray-700 mb-1"
					>
						Website URL
					</label>
					<p id="url-help" class="text-xs text-gray-500 mb-2">
						Enter the URL to capture (https:// is added automatically if omitted)
					</p>
					<div class="flex items-center gap-2">
						<input
							id="website-url"
							type="text"
							inputmode="url"
							bind:value={url}
							placeholder="https://example.com"
							required
							aria-describedby="url-help"
							class="flex-1 px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
						/>

						<button
							type="submit"
							disabled={loading || !url.trim()}
							class="px-6 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
						>
							{loading ? "Capturing..." : "Screenshot"}
						</button>
					</div>
				</div>

				<div class="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-gray-700">
					<label class="inline-flex items-center gap-2 cursor-pointer select-none">
						<input
							type="checkbox"
							bind:checked={fullPage}
							class="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
						/>
						<span>Full page</span>
					</label>

					<label class="inline-flex items-center gap-2 cursor-pointer select-none">
						<input
							type="checkbox"
							bind:checked={highDpi}
							class="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
						/>
						<span>Retina HD (2x)</span>
					</label>

					<label class="inline-flex items-center gap-2">
						<span>Extra wait:</span>
						<select
							bind:value={extraWait}
							class="px-2 py-1 border border-gray-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
						>
							<option value={0}>Auto (fastest)</option>
							<option value={500}>+0.5s</option>
							<option value={1500}>+1.5s</option>
							<option value={3000}>+3.0s</option>
						</select>
					</label>
				</div>

				{#if progress}
					<div
						class="text-sm text-gray-600 bg-blue-50 px-3 py-2 rounded-md"
					>
						{progress}
					</div>
				{/if}

				{#if error}
					<div class="bg-red-50 border border-red-200 rounded-md p-4">
						<p class="text-red-700">Error: {error}</p>
					</div>
				{/if}

				{#if copyError}
					<div class="bg-amber-50 border border-amber-200 rounded-md p-3 text-sm text-amber-800">
						{copyError}. You can still right-click the image and choose "Copy Image".
					</div>
				{/if}

				<!-- Extracted Page Favicon Card -->
				{#if faviconLoading || favicons.length > 0 || faviconError}
					<div
						data-testid="favicon-panel"
						class="border border-gray-200 rounded-lg p-4 bg-gray-50/70 space-y-3"
					>
						<div class="flex flex-wrap items-center justify-between gap-2">
							<div class="flex items-center gap-2">
								<h3 class="text-sm font-semibold text-gray-900">
									Page Favicon
								</h3>
								{#if faviconLoading}
									<span class="text-xs text-gray-500">Extracting...</span>
								{:else if favicons.length > 0}
									<span class="text-xs text-gray-500">
										{favicons.length} {favicons.length === 1 ? "format" : "formats"} found
									</span>
								{/if}
							</div>

							{#if selectedFavicon}
								<div class="flex flex-wrap items-center gap-2">
									{#if selectedFavicon.format === "svg"}
										<button
											type="button"
											onclick={copySelectedFaviconSvg}
											class="px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors {faviconCopyState === 'copied-svg'
												? 'bg-emerald-600 text-white'
												: 'bg-white border border-gray-300 text-gray-800 hover:bg-gray-100'}"
										>
											{faviconCopyState === "copied-svg"
												? "SVG Copied!"
												: "Copy SVG"}
										</button>
									{/if}

									<button
										type="button"
										onclick={copySelectedFaviconImage}
										class="px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors {faviconCopyState === 'copied-img'
											? 'bg-emerald-600 text-white'
											: 'bg-gray-900 text-white hover:bg-gray-800'}"
									>
										{faviconCopyState === "copied-img"
											? "Copied!"
											: "Copy PNG"}
									</button>

									<button
										type="button"
										onclick={downloadSelectedFavicon}
										class="px-3 py-1.5 bg-green-600 text-white rounded-md hover:bg-green-700 text-xs font-medium cursor-pointer transition-colors"
									>
										Download .{selectedFavicon.format}
									</button>
								</div>
							{/if}
						</div>

						{#if faviconError}
							<p class="text-xs text-amber-700">{faviconError}</p>
						{/if}

						{#if selectedFavicon}
							<div class="flex flex-wrap items-center gap-4">
								<div
									class="w-12 h-12 rounded-lg border border-gray-200 flex items-center justify-center p-1.5 shrink-0"
									style="background-image: linear-gradient(45deg, #f3f4f6 25%, transparent 25%), linear-gradient(-45deg, #f3f4f6 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f3f4f6 75%), linear-gradient(-45deg, transparent 75%, #f3f4f6 75%); background-size: 12px 12px; background-position: 0 0, 0 6px, 6px -6px, -6px 0; background-color: #ffffff;"
								>
									<img
										src={selectedFavicon.dataUrl}
										alt="Site favicon"
										class="max-w-full max-h-full object-contain"
									/>
								</div>

								<div class="min-w-0 flex-1 space-y-1.5">
									<div class="flex flex-wrap items-center gap-2 text-xs">
										<span class="px-2 py-0.5 rounded bg-blue-100 text-blue-800 font-semibold uppercase">
											{selectedFavicon.format}
										</span>
										{#if selectedFavicon.sizes}
											<span class="text-gray-600">
												{selectedFavicon.sizes === "any" ? "Vector" : selectedFavicon.sizes}
											</span>
										{/if}
										<span class="text-gray-400">·</span>
										<span class="text-gray-600">
											{formatBytes(selectedFavicon.byteSize)}
										</span>
									</div>

									{#if favicons.length > 1}
										<div class="flex flex-wrap items-center gap-1.5">
											{#each favicons as icon, idx (icon.url + idx)}
												<button
													type="button"
													onclick={() => {
														selectedFaviconIndex = idx;
														faviconCopyState = "idle";
													}}
													class="inline-flex items-center gap-1.5 px-2 py-1 rounded text-xs border cursor-pointer transition-colors {selectedFaviconIndex === idx
														? 'bg-gray-900 text-white border-gray-900'
														: 'bg-white text-gray-700 border-gray-200 hover:border-gray-400'}"
												>
													<img
														src={icon.dataUrl}
														alt=""
														class="w-3.5 h-3.5 object-contain"
													/>
													<span class="uppercase font-medium">{icon.format}</span>
													{#if icon.sizes && icon.sizes !== "any"}
														<span class="opacity-75">{icon.sizes}</span>
													{/if}
												</button>
											{/each}
										</div>
									{/if}
								</div>
							</div>
						{/if}
					</div>
				{/if}

				{#if rawImageUrl}
					<div class="mt-6 space-y-3">
						<div class="flex flex-wrap items-center justify-between gap-2">
							<h3 class="text-lg font-medium text-gray-900">
								Screenshot Result
							</h3>
							<div class="flex items-center gap-2">
								<button
									type="button"
									onclick={copyImage}
									disabled={copyStatus === "copying" || renderingFrame}
									class="px-4 py-2 rounded-md text-sm font-medium cursor-pointer transition-colors disabled:opacity-50 {copyStatus === 'copied'
										? 'bg-emerald-600 text-white hover:bg-emerald-700'
										: 'bg-gray-900 text-white hover:bg-gray-800'}"
								>
									<span class="flex items-center gap-2">
										{#if copyStatus === "copied"}
											<svg
												xmlns="http://www.w3.org/2000/svg"
												viewBox="0 0 20 20"
												fill="currentColor"
												class="w-4 h-4"
												aria-hidden="true"
											>
												<path
													fill-rule="evenodd"
													d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z"
													clip-rule="evenodd"
												/>
											</svg>
											Copied!
										{:else}
											<svg
												xmlns="http://www.w3.org/2000/svg"
												viewBox="0 0 24 24"
												fill="none"
												stroke="currentColor"
												stroke-width="2"
												stroke-linecap="round"
												stroke-linejoin="round"
												class="w-4 h-4"
												aria-hidden="true"
											>
												<rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
												<path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
											</svg>
											{copyStatus === "copying" ? "Copying..." : "Copy Image"}
										{/if}
									</span>
								</button>

								<button
									type="button"
									onclick={downloadImage}
									disabled={renderingFrame}
									class="px-4 py-2 bg-green-600 text-white rounded-md hover:bg-green-700 text-sm font-medium cursor-pointer transition-colors disabled:opacity-50"
								>
									<span class="flex items-center gap-2">
										<img
											src={downloadSimple}
											alt="Download"
											class="w-4 h-4"
										/>
										Download
									</span>
								</button>
							</div>
						</div>

						<!-- Optional post-capture frame decorator bar -->
						<div class="flex flex-wrap items-center gap-x-5 gap-y-2.5 bg-gray-50 border border-gray-200 rounded-lg px-3.5 py-2.5 text-sm">
							<label class="inline-flex items-center gap-2 font-medium text-gray-800 cursor-pointer select-none">
								<input
									id="frame-enabled"
									type="checkbox"
									bind:checked={frameEnabled}
									class="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
								/>
								<span>Add Frame</span>
							</label>

							{#if frameEnabled}
								<div class="flex items-center gap-1 bg-white border border-gray-200 rounded-md p-0.5">
									{#each frameStyles as item (item.id)}
										<button
											type="button"
											onclick={() => (frameStyle = item.id)}
											class="px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition-colors {frameStyle === item.id
												? 'bg-gray-900 text-white'
												: 'text-gray-600 hover:text-gray-900'}"
										>
											{item.label}
										</button>
									{/each}
								</div>

								<div class="flex items-center gap-1.5" role="group" aria-label="Frame background">
									{#each FRAME_BACKDROPS as bg (bg.id)}
										<button
											type="button"
											title={bg.label}
											aria-label={`Background ${bg.label}`}
											aria-pressed={frameBackdropId === bg.id}
											onclick={() => (frameBackdropId = bg.id)}
											style={`background: ${bg.css};`}
											class="w-5 h-5 rounded-full border cursor-pointer transition-transform {frameBackdropId === bg.id
												? 'ring-2 ring-blue-500 ring-offset-1 border-gray-400 scale-110'
												: 'border-gray-300 hover:scale-105'}"
										></button>
									{/each}
								</div>

								<div class="flex items-center gap-1 bg-white border border-gray-200 rounded-md p-0.5">
									{#each paddingOptions as pad (pad.id)}
										<button
											type="button"
											onclick={() => (framePadding = pad.id)}
											title={`Padding ${pad.label}`}
											class="px-2 py-0.5 rounded text-xs font-medium cursor-pointer transition-colors {framePadding === pad.id
												? 'bg-gray-900 text-white'
												: 'text-gray-600 hover:text-gray-900'}"
										>
											{pad.label}
										</button>
									{/each}
								</div>
							{/if}
						</div>

						{#if displayImageUrl}
							<div class="relative">
								<img
									src={displayImageUrl}
									alt="Screenshot of {capturedUrl || url}"
									class="w-full border border-gray-200 rounded-md transition-opacity {renderingFrame ? 'opacity-70' : 'opacity-100'}"
								/>
							</div>
						{/if}
					</div>
				{/if}
			</form>
		</section>
	</div>
</main>
