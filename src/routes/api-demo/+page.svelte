<script lang="ts">
	import { getApiClient } from "$lib/api-client";
	const apiFetch = getApiClient();
	import { onDestroy } from "svelte";
	import { copyImageToClipboard } from "$lib/utils/clipboard";
	import {
		loadImageElement,
		renderFramedImage,
	} from "$lib/utils/frame";

	let url = $state("");
	let capturedUrl = $state("");
	let frameEnabled = $state(true);
	let loading = $state(false);
	let renderingFrame = $state(false);

	let rawImageUrl = $state("");
	let rawImageBlob = $state<Blob | null>(null);
	let rawObjectUrl: string | null = null;
	let cachedSourceKey = "";
	let cachedImageEl: HTMLImageElement | null = null;

	let displayImageUrl = $state("");
	let displayImageBlob = $state<Blob | null>(null);
	let framedObjectUrl: string | null = null;
	let renderVersion = 0;

	let error = $state("");
	let progress = $state("");
	let copyStatus = $state<"idle" | "copying" | "copied" | "error">("idle");
	let copyError = $state("");
	let copyResetTimer: ReturnType<typeof setTimeout> | null = null;

	function revokeFramedUrl() {
		if (framedObjectUrl) {
			URL.revokeObjectURL(framedObjectUrl);
			framedObjectUrl = null;
		}
	}

	function setImageResult(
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
					style: "browser",
					backdropId: "studio",
					padding: "md",
					url: siteUrl,
				});

				if (currentVersion !== renderVersion) return;

				const nextUrl = URL.createObjectURL(framedBlob);
				revokeFramedUrl();
				framedObjectUrl = nextUrl;
				displayImageUrl = nextUrl;
				displayImageBlob = framedBlob;
			} catch {
				if (currentVersion !== renderVersion) return;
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

	async function captureScreenshot() {
		if (!url.trim()) return;

		loading = true;
		error = "";
		setImageResult("", null, url);
		progress = "Starting...";

		try {
			const response = await apiFetch("/api/screenshot/stream", {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ url }),
			});

			if (!response.ok) {
				throw new Error(`HTTP error! status: ${response.status}`);
			}

			const reader = response.body?.getReader();
			if (!reader) {
				throw new Error("No response body");
			}

			const decoder = new TextDecoder();
			let buffer = "";

			while (true) {
				const { done, value } = await reader.read();
				if (done) break;

				buffer += decoder.decode(value, { stream: true });
				const events = buffer.split("\n\n");
				buffer = events.pop() ?? "";

				for (const eventChunk of events) {
					for (const line of eventChunk.split("\n")) {
						if (!line.startsWith("data: ")) continue;
						try {
							const data = JSON.parse(line.slice(6));
							progress = data.message;

							if (data.status === "completed" && data.imageData) {
								setImageResult(data.imageData, null, url, false);
							} else if (data.status === "error") {
								error = data.message;
							}
						} catch {
							console.warn("Failed to parse SSE data");
						}
					}
				}
			}
		} catch (err) {
			error =
				err instanceof Error ? err.message : "Unknown error occurred";
		} finally {
			loading = false;
		}
	}

	async function captureScreenshotDirect() {
		if (!url.trim()) return;

		loading = true;
		error = "";
		setImageResult("", null, url);
		progress = "Taking screenshot...";

		try {
			const response = await apiFetch(
				`/api/screenshot?url=${encodeURIComponent(url)}`,
			);

			if (!response.ok) {
				throw new Error(`HTTP error! status: ${response.status}`);
			}

			const serverTime = response.headers.get("X-Capture-Time");
			const blob = await response.blob();
			const imageUrl = URL.createObjectURL(blob);
			setImageResult(imageUrl, blob, url, true);
			progress = serverTime
				? `Screenshot completed in ${(Number(serverTime) / 1000).toFixed(2)}s`
				: "Screenshot completed";
		} catch (err) {
			error =
				err instanceof Error ? err.message : "Unknown error occurred";
		} finally {
			loading = false;
		}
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
				err instanceof Error ? err.message : "Failed to copy image";
		}
	}

	function downloadImage() {
		if (!displayImageUrl) return;
		const a = document.createElement("a");
		a.href = displayImageUrl;
		a.download = `screenshot-${Date.now()}.png`;
		document.body.appendChild(a);
		a.click();
		document.body.removeChild(a);
	}

	onDestroy(() => {
		if (rawObjectUrl) URL.revokeObjectURL(rawObjectUrl);
		revokeFramedUrl();
		if (copyResetTimer) clearTimeout(copyResetTimer);
	});
</script>

<div class="min-h-screen bg-gray-50 py-8 px-4">
	<div class="max-w-4xl mx-auto">
		<h1 class="text-3xl font-bold text-gray-900 mb-8">
			Screenshot API Demo
		</h1>

		<div class="bg-white rounded-lg shadow-md p-6 mb-8">
			<h2 class="text-xl font-semibold text-gray-800 mb-4">
				Capture Website Screenshot
			</h2>

			<div class="space-y-4">
				<input
					type="url"
					bind:value={url}
					placeholder="https://example.com"
					required
					class="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
				/>

				<div class="flex flex-wrap items-center gap-3">
					<button
						onclick={captureScreenshotDirect}
						disabled={loading || !url}
						class="px-6 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
					>
						{loading ? "Capturing..." : "Direct Screenshot"}
					</button>

					<button
						onclick={captureScreenshot}
						disabled={loading || !url}
						class="px-6 py-2 bg-green-600 text-white rounded-md hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
					>
						{loading ? "Capturing..." : "Stream Screenshot"}
					</button>

					<label class="inline-flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none ml-auto">
						<input
							type="checkbox"
							bind:checked={frameEnabled}
							class="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
						/>
						<span>Add Frame</span>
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
						{copyError}
					</div>
				{/if}

				{#if displayImageUrl}
					<div class="mt-6">
						<div class="flex items-center justify-between gap-2 mb-2">
							<h3 class="text-lg font-medium text-gray-900">
								Screenshot Result
							</h3>
							<div class="flex items-center gap-2">
								<button
									type="button"
									onclick={copyImage}
									disabled={copyStatus === "copying" || renderingFrame}
									class="px-4 py-2 rounded-md text-sm text-white cursor-pointer disabled:opacity-50 {copyStatus === 'copied'
										? 'bg-emerald-600 hover:bg-emerald-700'
										: 'bg-gray-900 hover:bg-gray-800'}"
								>
									{copyStatus === "copied"
										? "Copied!"
										: copyStatus === "copying"
											? "Copying..."
											: "Copy Image"}
								</button>
								<button
									type="button"
									onclick={downloadImage}
									disabled={renderingFrame}
									class="px-4 py-2 bg-green-600 text-white rounded-md hover:bg-green-700 text-sm cursor-pointer disabled:opacity-50"
								>
									Download
								</button>
							</div>
						</div>
						<img
							src={displayImageUrl}
							alt="Screenshot of {capturedUrl || url}"
							class="w-full border border-gray-200 rounded-md"
						/>
					</div>
				{/if}
			</div>
		</div>

		<div class="bg-white rounded-lg shadow-md p-6">
			<h2 class="text-xl font-semibold text-gray-800 mb-4">API Usage</h2>

			<div class="space-y-4">
				<div>
					<h3 class="font-medium text-gray-700 mb-2">
						Direct API (返回图片流)
					</h3>
					<code class="block bg-gray-100 p-3 rounded text-sm">
						GET /api/screenshot?url=https://example.com
					</code>
				</div>

				<div>
					<h3 class="font-medium text-gray-700 mb-2">
						Streaming API (Server-Sent Events)
					</h3>
					<code class="block bg-gray-100 p-3 rounded text-sm">
						POST /api/screenshot/stream<br />
						Content-Type: application/json<br />
						{'{"url": "https://example.com"}'}
					</code>
				</div>
			</div>
		</div>
	</div>
</div>
