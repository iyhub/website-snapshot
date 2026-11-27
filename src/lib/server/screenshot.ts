import { existsSync } from 'node:fs';
import { chromium, type Browser, type Page, type Request } from 'playwright';
import { dev } from '$app/environment';

export interface ScreenshotOptions {
	url: string;
	fullPage?: boolean;
	width?: number;
	height?: number;
	scale?: number;
	wait?: number;
	timeout?: number;
	onProgress?: (status: string, message: string) => void;
}

export interface ScreenshotResult {
	buffer: Buffer;
	durationMs: number;
	url: string;
}

const DEFAULT_WIDTH = 1440;
const DEFAULT_HEIGHT = 900;
const DEFAULT_SCALE = 2;
const DEFAULT_TIMEOUT = 25000;
const MAX_WAIT_MS = 10000;

const DEFAULT_USER_AGENT =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Non-visual resource types that only slow down page load and never affect static screenshots
const BLOCKED_RESOURCE_TYPES = new Set([
	'media',
	'beacon',
	'cspviolationreport',
	'eventsource'
]);

// Known analytics / ad / chat / telemetry hosts that frequently stall networkidle
const BLOCKED_HOST_PATTERNS = [
	'google-analytics.com',
	'googletagmanager.com',
	'analytics.google.com',
	'doubleclick.net',
	'googlesyndication.com',
	'googleadservices.com',
	'clarity.ms',
	'connect.facebook.net',
	'hotjar.com',
	'hm.baidu.com',
	'sentry.io',
	'segment.io',
	'segment.com',
	'intercom.io',
	'intercomcdn.com',
	'crisp.chat',
	'tawk.to',
	'mixpanel.com',
	'amplitude.com',
	'fullstory.com',
	'datadoghq.com',
	'newrelic.com',
	'nr-data.net',
	'ads-twitter.com',
	'bat.bing.com',
	'mc.yandex.ru',
	'plausible.io',
	'umami.is',
	'posthog.com',
	'heapanalytics.com',
	'logrocket.io',
	'bugsnag.com'
];

const ESSENTIAL_RESOURCE_TYPES = new Set([
	'document',
	'stylesheet',
	'script',
	'image',
	'font',
	'fetch',
	'xhr'
]);

const COMMON_CHROMIUM_ARGS = [
	'--disable-extensions',
	'--disable-background-networking',
	'--disable-background-timer-throttling',
	'--disable-renderer-backgrounding',
	'--disable-backgrounding-occluded-windows',
	'--disable-sync',
	'--disable-translate',
	'--disable-default-apps',
	'--disable-component-update',
	'--metrics-recording-only',
	'--mute-audio',
	'--no-first-run'
];

const LINUX_CHROMIUM_ARGS = [
	'--no-sandbox',
	'--disable-setuid-sandbox',
	'--disable-dev-shm-usage',
	'--font-render-hinting=none',
	'--disable-font-subpixel-positioning'
];

let browserInstance: Browser | null = null;
let browserLaunchPromise: Promise<Browser> | null = null;
let directBrowserInstance: Browser | null = null;
let directBrowserLaunchPromise: Promise<Browser> | null = null;
let cleanupRegistered = false;

function buildChromiumArgs(disableProxy = false): string[] {
	const args = [...COMMON_CHROMIUM_ARGS];
	if (process.platform === 'linux') {
		args.push(...LINUX_CHROMIUM_ARGS);
	}
	if (disableProxy || process.env.SCREENSHOT_NO_PROXY === 'true') {
		args.push('--no-proxy-server');
	}
	return args;
}

function resolveExecutablePath(): string | undefined {
	if (process.env.CHROMIUM_EXECUTABLE_PATH && existsSync(process.env.CHROMIUM_EXECUTABLE_PATH)) {
		return process.env.CHROMIUM_EXECUTABLE_PATH;
	}
	if (!dev && existsSync('/usr/bin/chromium-browser')) {
		return '/usr/bin/chromium-browser';
	}
	return undefined;
}

function registerProcessCleanup() {
	if (cleanupRegistered) return;
	cleanupRegistered = true;

	const shutdown = async () => {
		const instances = [browserInstance, directBrowserInstance].filter(Boolean) as Browser[];
		browserInstance = null;
		directBrowserInstance = null;
		await Promise.all(instances.map((b) => b.close().catch(() => {})));
	};

	process.once('SIGINT', () => {
		void shutdown();
	});
	process.once('SIGTERM', () => {
		void shutdown();
	});
}

async function launchManagedBrowser(disableProxy = false): Promise<Browser> {
	registerProcessCleanup();
	const executablePath = resolveExecutablePath();
	const customProxy = !disableProxy ? process.env.SCREENSHOT_PROXY?.trim() : undefined;

	return chromium.launch({
		headless: true,
		...(executablePath ? { executablePath } : {}),
		...(customProxy ? { proxy: { server: customProxy } } : {}),
		args: buildChromiumArgs(disableProxy)
	});
}

export async function getBrowser(): Promise<Browser> {
	if (browserInstance?.isConnected()) {
		return browserInstance;
	}

	if (browserLaunchPromise) {
		return browserLaunchPromise;
	}

	browserLaunchPromise = launchManagedBrowser(false)
		.then((browser) => {
			browserInstance = browser;
			browser.on('disconnected', () => {
				if (browserInstance === browser) {
					browserInstance = null;
				}
			});
			return browser;
		})
		.finally(() => {
			browserLaunchPromise = null;
		});

	return browserLaunchPromise;
}

async function getDirectBrowser(): Promise<Browser> {
	if (directBrowserInstance?.isConnected()) {
		return directBrowserInstance;
	}

	if (directBrowserLaunchPromise) {
		return directBrowserLaunchPromise;
	}

	directBrowserLaunchPromise = launchManagedBrowser(true)
		.then((browser) => {
			directBrowserInstance = browser;
			browser.on('disconnected', () => {
				if (directBrowserInstance === browser) {
					directBrowserInstance = null;
				}
			});
			return browser;
		})
		.finally(() => {
			directBrowserLaunchPromise = null;
		});

	return directBrowserLaunchPromise;
}

function isProxyTunnelError(err: unknown): boolean {
	const msg = err instanceof Error ? err.message : String(err);
	return (
		msg.includes('ERR_TUNNEL_CONNECTION_FAILED') ||
		msg.includes('ERR_PROXY_CONNECTION_FAILED') ||
		msg.includes('ERR_SOCKS_CONNECTION_FAILED')
	);
}

export function warmupBrowser(): void {
	getBrowser().catch((err) => {
		console.warn('Browser warmup failed (will retry on demand):', err);
	});
}

export function normalizeTargetUrl(rawUrl: string): string {
	const trimmed = rawUrl.trim();
	if (!trimmed) {
		throw new Error('URL is required');
	}

	const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

	let parsed: URL;
	try {
		parsed = new URL(withProtocol);
	} catch {
		throw new Error('Invalid URL format');
	}

	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		throw new Error('Only http and https URLs are supported');
	}

	return parsed.toString();
}

export function clampNumber(
	value: unknown,
	fallback: number,
	min: number,
	max: number
): number {
	const num = typeof value === 'number' ? value : Number(value);
	if (!Number.isFinite(num)) return fallback;
	return Math.min(max, Math.max(min, num));
}

function shouldBlockRequest(request: Request): boolean {
	if (BLOCKED_RESOURCE_TYPES.has(request.resourceType())) {
		return true;
	}

	const urlStr = request.url();
	if (urlStr.startsWith('data:') || urlStr.startsWith('blob:')) {
		return false;
	}

	try {
		const host = new URL(urlStr).hostname.toLowerCase();
		for (const pattern of BLOCKED_HOST_PATTERNS) {
			if (host === pattern || host.endsWith(`.${pattern}`)) {
				return true;
			}
		}
	} catch {
		return false;
	}

	return false;
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Waits until essential network requests settle briefly (without hanging on trackers/long-polls).
 */
async function waitForEssentialNetworkQuiet(
	getInFlightCount: () => number,
	quietMs = 250,
	maxWaitMs = 4000
): Promise<void> {
	const deadline = Date.now() + maxWaitMs;
	let quietSince = getInFlightCount() === 0 ? Date.now() : 0;

	while (Date.now() < deadline) {
		const count = getInFlightCount();
		if (count === 0) {
			if (quietSince === 0) {
				quietSince = Date.now();
			} else if (Date.now() - quietSince >= quietMs) {
				return;
			}
		} else {
			quietSince = 0;
		}
		await sleep(50);
	}
}

/**
 * Ensures web fonts, lazy-loaded <img> tags, CSS background-image URLs (including ::before / ::after),
 * video posters, and SVG <image> assets are downloaded, decoded, and painted before capturing.
 */
async function waitForVisualAssets(page: Page, fullPage: boolean): Promise<void> {
	// Step 1: If fullPage, step-scroll to trigger IntersectionObserver / lazy backgrounds
	if (fullPage) {
		await page
			.evaluate(async () => {
				const viewportHeight = window.innerHeight || 900;
				const maxScrollSteps = 12;
				const scrollHeight = Math.min(
					document.documentElement.scrollHeight,
					viewportHeight * maxScrollSteps
				);

				for (let y = viewportHeight; y < scrollHeight; y += viewportHeight) {
					window.scrollTo(0, y);
					await new Promise((r) => setTimeout(r, 100));
				}
				window.scrollTo(0, 0);
			})
			.catch(() => {});
	}

	// Step 2: Eagerly decode visible <img> elements, CSS background-image URLs, video posters, and fonts
	await page
		.evaluate(async (isFullPage: boolean) => {
			const ASSET_TIMEOUT_MS = 5000;
			const FONT_TIMEOUT_MS = 2500;

			const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T | void> =>
				Promise.race([
					promise.catch(() => {}),
					new Promise<void>((resolve) => setTimeout(resolve, ms))
				]);

			const viewportWidth = window.innerWidth || 1440;
			const viewportHeight = window.innerHeight || 900;
			const margin = 300;

			const isRelevantElement = (el: Element): boolean => {
				if (el === document.documentElement || el === document.body) {
					return true;
				}
				const rect = el.getBoundingClientRect();
				if (rect.width === 0 && rect.height === 0) {
					return false;
				}
				if (isFullPage) {
					return true;
				}
				return (
					rect.bottom >= -margin &&
					rect.top <= viewportHeight + margin &&
					rect.right >= -margin &&
					rect.left <= viewportWidth + margin
				);
			};

			const preloadAndDecodeUrl = (rawUrl: string): Promise<void> =>
				new Promise((resolve) => {
					const img = new Image();
					let settled = false;
					const done = () => {
						if (settled) return;
						settled = true;
						resolve();
					};
					const timer = setTimeout(done, ASSET_TIMEOUT_MS);
					const finish = () => {
						clearTimeout(timer);
						if (typeof img.decode === 'function') {
							img.decode().catch(() => {}).finally(done);
						} else {
							done();
						}
					};
					img.onload = finish;
					img.onerror = () => {
						clearTimeout(timer);
						done();
					};
					img.src = rawUrl;
					if (img.complete) {
						finish();
					}
				});

			const extractCssUrls = (value: string | null | undefined): string[] => {
				if (!value || value === 'none' || !value.includes('url(')) {
					return [];
				}
				const urls: string[] = [];
				const regex = /url\(\s*(['"]?)(.*?)\1\s*\)/g;
				let match: RegExpExecArray | null;
				while ((match = regex.exec(value)) !== null) {
					const candidate = match[2]?.trim();
					if (candidate && !candidate.startsWith('data:image/svg+xml')) {
						urls.push(candidate);
					}
				}
				return urls;
			};

			const waitTasks: Promise<unknown>[] = [];

			// 1. Wait for web fonts
			if (document.fonts?.ready) {
				waitTasks.push(withTimeout(document.fonts.ready, FONT_TIMEOUT_MS));
			}

			// 2. Wait for <img> elements (forcing lazy images in scope to load eagerly)
			const imgElements = Array.from(document.querySelectorAll('img'));
			for (const img of imgElements) {
				if (!isRelevantElement(img)) continue;

				if (img.loading === 'lazy') {
					img.loading = 'eager';
				}

				const src = img.currentSrc || img.src;
				if (!src) continue;

				if (!img.complete) {
					waitTasks.push(
						withTimeout(
							new Promise<void>((resolve) => {
								const onDone = () => {
									if (typeof img.decode === 'function') {
										img.decode().catch(() => {}).finally(resolve);
									} else {
										resolve();
									}
								};
								img.addEventListener('load', onDone, { once: true });
								img.addEventListener('error', () => resolve(), { once: true });
							}),
							ASSET_TIMEOUT_MS
						)
					);
				} else if (img.naturalWidth > 0 && typeof img.decode === 'function') {
					waitTasks.push(withTimeout(img.decode(), 1500));
				}
			}

			// 3. Collect & preload all CSS background-image URLs (including ::before and ::after)
			const backgroundUrls = new Set<string>();
			const allElements = document.querySelectorAll('*');
			const maxInspect = isFullPage ? 5000 : 2000;
			let inspected = 0;

			for (const el of allElements) {
				if (inspected >= maxInspect) break;
				if (!isRelevantElement(el)) continue;
				inspected++;

				const style = window.getComputedStyle(el);
				if (style.display === 'none' || style.visibility === 'hidden') continue;

				for (const url of extractCssUrls(style.backgroundImage)) {
					backgroundUrls.add(url);
				}

				const beforeStyle = window.getComputedStyle(el, '::before');
				if (beforeStyle.content && beforeStyle.content !== 'none') {
					for (const url of extractCssUrls(beforeStyle.backgroundImage)) {
						backgroundUrls.add(url);
					}
				}

				const afterStyle = window.getComputedStyle(el, '::after');
				if (afterStyle.content && afterStyle.content !== 'none') {
					for (const url of extractCssUrls(afterStyle.backgroundImage)) {
						backgroundUrls.add(url);
					}
				}
			}

			// 4. Video posters & SVG <image> elements
			for (const video of document.querySelectorAll('video[poster]')) {
				if (!isRelevantElement(video)) continue;
				const poster = video.getAttribute('poster');
				if (poster) backgroundUrls.add(poster);
			}

			for (const svgImg of document.querySelectorAll('svg image')) {
				if (!isRelevantElement(svgImg)) continue;
				const href =
					svgImg.getAttribute('href') || svgImg.getAttribute('xlink:href');
				if (href) backgroundUrls.add(href);
			}

			const loadedResources = new Set<string>();
			try {
				for (const entry of performance.getEntriesByType('resource')) {
					if (entry.name && (entry as PerformanceResourceTiming).responseEnd > 0) {
						loadedResources.add(entry.name);
					}
				}
			} catch {
				// ignore if PerformanceResourceTiming is unavailable
			}

			for (const bgUrl of backgroundUrls) {
				let resolvedUrl = bgUrl;
				try {
					resolvedUrl = new URL(bgUrl, document.baseURI).href;
				} catch {
					// keep raw URL
				}
				// PerformanceResourceTiming only records completed downloads; skip re-fetching
				// already-downloaded resources (especially those with Cache-Control: no-store).
				if (loadedResources.has(resolvedUrl)) {
					continue;
				}
				waitTasks.push(withTimeout(preloadAndDecodeUrl(resolvedUrl), ASSET_TIMEOUT_MS));
			}

			await withTimeout(Promise.all(waitTasks), ASSET_TIMEOUT_MS + 500);

			// 5. Wait two animation frames so compositor flushes decoded bitmaps to screen
			await new Promise<void>((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
			);
		}, fullPage)
		.catch(() => {});
}

async function captureWithBrowser(
	browser: Browser,
	params: {
		targetUrl: string;
		fullPage: boolean;
		width: number;
		height: number;
		scale: number;
		extraWait: number;
		timeout: number;
		startedAt: number;
		notify?: (status: string, message: string) => void;
	}
): Promise<ScreenshotResult> {
	const { targetUrl, fullPage, width, height, scale, extraWait, timeout, startedAt, notify } =
		params;

	const context = await browser.newContext({
		viewport: { width, height },
		deviceScaleFactor: scale,
		userAgent: DEFAULT_USER_AGENT,
		ignoreHTTPSErrors: true
	});

	try {
		await context.route('**/*', (route) => {
			if (shouldBlockRequest(route.request())) {
				return route.abort();
			}
			return route.continue();
		});

		const page = await context.newPage();

		const inFlight = new Set<Request>();
		page.on('request', (req) => {
			if (ESSENTIAL_RESOURCE_TYPES.has(req.resourceType()) && !shouldBlockRequest(req)) {
				inFlight.add(req);
			}
		});
		const clearRequest = (req: Request) => {
			inFlight.delete(req);
		};
		page.on('requestfinished', clearRequest);
		page.on('requestfailed', clearRequest);

		notify?.('navigating', 'Loading webpage...');

		await page.goto(targetUrl, {
			waitUntil: 'domcontentloaded',
			timeout
		});

		// Wait for load event with a capped timeout so a single hung third-party asset never stalls us
		await page.waitForLoadState('load', { timeout: 6000 }).catch(() => {});

		notify?.('waiting_assets', 'Waiting for backgrounds & images...');

		// Wait briefly for post-hydration / dynamic requests to settle
		await waitForEssentialNetworkQuiet(() => inFlight.size, 250, 4000);

		// Explicitly ensure CSS background-image, <img>, lazy images, posters, and fonts are decoded & painted
		await waitForVisualAssets(page, fullPage);

		// Re-check briefly in case eager-loading lazy images or scrolling triggered new background fetches
		if (inFlight.size > 0) {
			await waitForEssentialNetworkQuiet(() => inFlight.size, 200, 2500);
			await page
				.evaluate(
					() =>
						new Promise<void>((resolve) =>
							requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
						)
				)
				.catch(() => {});
		}

		if (extraWait > 0) {
			await sleep(extraWait);
		}

		notify?.('capturing', 'Capturing screenshot...');

		const buffer = await page.screenshot({
			fullPage,
			type: 'png',
			animations: 'disabled'
		});

		return {
			buffer,
			durationMs: Date.now() - startedAt,
			url: targetUrl
		};
	} finally {
		await context.close().catch(() => {});
	}
}

export async function captureWebsiteScreenshot(
	options: ScreenshotOptions
): Promise<ScreenshotResult> {
	const startedAt = Date.now();
	const targetUrl = normalizeTargetUrl(options.url);
	const fullPage = Boolean(options.fullPage);
	const width = Math.round(clampNumber(options.width, DEFAULT_WIDTH, 320, 2560));
	const height = Math.round(clampNumber(options.height, DEFAULT_HEIGHT, 320, 2560));
	const scale = clampNumber(options.scale, DEFAULT_SCALE, 1, 2);
	const extraWait = Math.round(clampNumber(options.wait, 0, 0, MAX_WAIT_MS));
	const timeout = Math.round(clampNumber(options.timeout, DEFAULT_TIMEOUT, 5000, 60000));
	const notify = options.onProgress;

	const params = {
		targetUrl,
		fullPage,
		width,
		height,
		scale,
		extraWait,
		timeout,
		startedAt,
		notify
	};

	notify?.('starting', 'Preparing browser...');
	const browser = await getBrowser();

	try {
		return await captureWithBrowser(browser, params);
	} catch (firstErr) {
		if (!isProxyTunnelError(firstErr)) {
			throw firstErr;
		}

		// 1. Retry once through the default/proxy browser (handles transient VPN/proxy CONNECT drops)
		console.warn('Proxy tunnel failed, retrying once:', firstErr);
		await sleep(300);
		try {
			return await captureWithBrowser(browser, params);
		} catch (retryErr) {
			if (!isProxyTunnelError(retryErr) || process.env.SCREENSHOT_NO_PROXY === 'true') {
				throw retryErr;
			}

			// 2. Fallback to a direct (no-proxy) browser in case system/env proxy is stale or unreachable
			console.warn('Proxy retry failed, falling back to direct connection:', retryErr);
			notify?.('navigating', 'Proxy tunnel failed, retrying direct connection...');
			try {
				const directBrowser = await getDirectBrowser();
				return await captureWithBrowser(directBrowser, params);
			} catch (directErr) {
				console.error('Direct fallback also failed:', directErr);
				throw new Error(
					`Proxy tunnel connection failed (ERR_TUNNEL_CONNECTION_FAILED) and direct connection could not reach ${targetUrl}. Please check your local proxy/VPN or set SCREENSHOT_NO_PROXY=true.`
				);
			}
		}
	}
}
