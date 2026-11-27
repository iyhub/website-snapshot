import { withBrowser } from './browser';
import { normalizeTargetUrl } from '$lib/server/screenshot';

export type FaviconFormat = 'svg' | 'png' | 'ico' | 'webp' | 'jpeg' | 'gif';

export interface ExtractedFavicon {
	url: string;
	dataUrl: string;
	contentType: string;
	format: FaviconFormat;
	sizes?: string;
	width?: number;
	height?: number;
	rel: string;
	byteSize: number;
}

export interface FaviconExtractionResult {
	url: string;
	favicon: ExtractedFavicon | null;
	favicons: ExtractedFavicon[];
	durationMs: number;
}

interface RawCandidate {
	href: string;
	rel: string;
	type?: string;
	sizes?: string;
}

const DEFAULT_USER_AGENT =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MAX_FAVICON_BYTES = 2 * 1024 * 1024; // 2MB safety cap
const FETCH_TIMEOUT_MS = 5000;
const ICON_FETCH_TIMEOUT_MS = 3500;

function decodeHtmlEntities(input: string): string {
	return input
		.replace(/&amp;/gi, '&')
		.replace(/&quot;/gi, '"')
		.replace(/&#39;/gi, "'")
		.replace(/&lt;/gi, '<')
		.replace(/&gt;/gi, '>');
}

function parseLinkTagsFromHtml(html: string): {
	candidates: RawCandidate[];
	manifestHref?: string;
} {
	const candidates: RawCandidate[] = [];
	let manifestHref: string | undefined;

	// Limit scanning to <head> if present (much faster on large HTML), otherwise first 100KB
	const headMatch = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(html);
	const scope = headMatch ? headMatch[1] : html.slice(0, 100_000);

	const linkRegex = /<link\b([^>]*?)>/gi;
	let match: RegExpExecArray | null;

	while ((match = linkRegex.exec(scope)) !== null) {
		const attrsStr = match[1];
		const attrs: Record<string, string> = {};
		const attrRegex = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
		let attrMatch: RegExpExecArray | null;
		while ((attrMatch = attrRegex.exec(attrsStr)) !== null) {
			const key = attrMatch[1].toLowerCase();
			const val = decodeHtmlEntities(attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '').trim();
			attrs[key] = val;
		}

		const rel = (attrs.rel || '').toLowerCase();
		const href = attrs.href;
		if (!rel || !href) continue;

		if (rel === 'manifest' && !manifestHref) {
			manifestHref = href;
			continue;
		}

		const tokens = rel.split(/\s+/);
		const isIconRel =
			tokens.includes('icon') ||
			tokens.includes('apple-touch-icon') ||
			tokens.includes('apple-touch-icon-precomposed') ||
			tokens.includes('mask-icon') ||
			tokens.includes('fluid-icon');

		if (isIconRel) {
			candidates.push({
				href,
				rel,
				type: attrs.type,
				sizes: attrs.sizes
			});
		}
	}

	return { candidates, manifestHref };
}

function resolveCandidateUrl(href: string, baseUrl: string): string | null {
	const trimmed = href.trim();
	if (!trimmed) return null;
	if (trimmed.startsWith('data:')) return trimmed;
	try {
		const resolved = new URL(trimmed, baseUrl);
		if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
			return null;
		}
		return resolved.toString();
	} catch {
		return null;
	}
}

function detectFormatAndDimensions(
	buffer: Buffer,
	contentTypeHeader: string,
	urlHint: string
): { format: FaviconFormat; contentType: string; width?: number; height?: number } | null {
	if (buffer.length === 0 || buffer.length > MAX_FAVICON_BYTES) {
		return null;
	}

	// 1. PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
	if (
		buffer.length >= 24 &&
		buffer[0] === 0x89 &&
		buffer[1] === 0x50 &&
		buffer[2] === 0x4e &&
		buffer[3] === 0x47 &&
		buffer[4] === 0x0d &&
		buffer[5] === 0x0a &&
		buffer[6] === 0x1a &&
		buffer[7] === 0x0a
	) {
		const width = buffer.readUInt32BE(16);
		const height = buffer.readUInt32BE(20);
		return { format: 'png', contentType: 'image/png', width, height };
	}

	// 2. ICO / CUR magic bytes: 00 00 01 00 or 00 00 02 00
	if (
		buffer.length >= 22 &&
		buffer[0] === 0x00 &&
		buffer[1] === 0x00 &&
		(buffer[2] === 0x01 || buffer[2] === 0x02) &&
		buffer[3] === 0x00
	) {
		const count = Math.min(buffer.readUInt16LE(4), 32);
		let maxW = 0;
		let maxH = 0;
		for (let i = 0; i < count; i++) {
			const offset = 6 + i * 16;
			if (offset + 2 > buffer.length) break;
			const w = buffer[offset] === 0 ? 256 : buffer[offset];
			const h = buffer[offset + 1] === 0 ? 256 : buffer[offset + 1];
			if (w * h > maxW * maxH) {
				maxW = w;
				maxH = h;
			}
		}
		return {
			format: 'ico',
			contentType: 'image/x-icon',
			...(maxW > 0 ? { width: maxW, height: maxH } : {})
		};
	}

	// 3. WebP magic bytes: RIFF....WEBP
	if (
		buffer.length >= 12 &&
		buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
		buffer.subarray(8, 12).toString('ascii') === 'WEBP'
	) {
		return { format: 'webp', contentType: 'image/webp' };
	}

	// 4. JPEG magic bytes: FF D8 FF
	if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
		return { format: 'jpeg', contentType: 'image/jpeg' };
	}

	// 5. GIF magic bytes: GIF87a / GIF89a
	if (buffer.length >= 6) {
		const sig = buffer.subarray(0, 6).toString('ascii');
		if (sig === 'GIF87a' || sig === 'GIF89a') {
			return { format: 'gif', contentType: 'image/gif' };
		}
	}

	// 6. SVG text detection (check first 1KB for <svg and ensure not an HTML error page)
	const headText = buffer.subarray(0, 1024).toString('utf8').replace(/^\uFEFF/, '').trimStart();
	const lowerHead = headText.toLowerCase();
	if (lowerHead.startsWith('<!doctype html') || lowerHead.startsWith('<html')) {
		return null;
	}
	if (
		lowerHead.includes('<svg') ||
		contentTypeHeader.toLowerCase().includes('image/svg+xml')
	) {
		if (!lowerHead.includes('<svg')) {
			return null;
		}
		return { format: 'svg', contentType: 'image/svg+xml' };
	}

	// 7. Reject text/html or JSON soft-404 responses
	const lowerCt = contentTypeHeader.toLowerCase();
	if (
		lowerCt.includes('text/html') ||
		lowerCt.includes('application/json') ||
		lowerCt.includes('text/plain')
	) {
		return null;
	}

	// Fallback by content-type/extension only if binary image header wasn't matched
	if (lowerCt.includes('image/x-icon') || lowerCt.includes('vnd.microsoft.icon') || /\.ico(\?|$)/i.test(urlHint)) {
		return { format: 'ico', contentType: 'image/x-icon' };
	}

	return null;
}

function parseDataUrl(dataUrl: string): { buffer: Buffer; contentType: string } | null {
	const match = /^data:([^;,]*)(;base64)?,([\s\S]*)$/i.exec(dataUrl);
	if (!match) return null;
	const contentType = match[1] || 'application/octet-stream';
	const isBase64 = Boolean(match[2]);
	const payload = match[3];

	try {
		const buffer = isBase64
			? Buffer.from(payload, 'base64')
			: Buffer.from(decodeURIComponent(payload), 'utf8');
		return { buffer, contentType };
	} catch {
		return null;
	}
}

function parseDeclaredSizeScore(sizes?: string): number {
	if (!sizes) return 0;
	if (sizes.toLowerCase() === 'any') return 512;
	let best = 0;
	for (const part of sizes.split(/\s+/)) {
		const m = /^(\d+)x(\d+)$/i.exec(part);
		if (m) {
			best = Math.max(best, Math.min(Number(m[1]), Number(m[2])));
		}
	}
	return best;
}

function candidatePriority(candidate: RawCandidate): number {
	const type = (candidate.type || '').toLowerCase();
	const href = candidate.href.toLowerCase();
	const rel = candidate.rel.toLowerCase();
	const sizeScore = parseDeclaredSizeScore(candidate.sizes);

	let score = 0;
	if (type.includes('svg') || /\.svg(\?|$)/i.test(href) || href.startsWith('data:image/svg+xml')) {
		score += 1000;
	} else if (type.includes('png') || /\.png(\?|$)/i.test(href) || href.startsWith('data:image/png')) {
		score += 600;
	} else if (type.includes('webp') || /\.webp(\?|$)/i.test(href)) {
		score += 550;
	} else if (type.includes('icon') || /\.ico(\?|$)/i.test(href)) {
		score += 300;
	} else {
		score += 400;
	}

	if (rel.includes('mask-icon')) {
		score -= 450; // mask-icon is monochrome Safari pinned-tab icon
	} else if (rel === 'fallback') {
		score -= 200;
	}

	score += Math.min(sizeScore, 256);
	return score;
}

function extractedPriority(icon: ExtractedFavicon): number {
	let score = 0;
	if (icon.format === 'svg') score += 1000;
	else if (icon.format === 'png') score += 700;
	else if (icon.format === 'webp') score += 650;
	else if (icon.format === 'ico') score += 400;
	else score += 300;

	if (icon.rel.includes('mask-icon')) {
		score -= 500;
	}

	const dim = icon.width ?? parseDeclaredSizeScore(icon.sizes);
	// Prefer crisp 32-256px icons slightly over tiny 16px ones
	score += Math.min(dim, 256);
	return score;
}

async function fetchSingleCandidate(
	candidate: RawCandidate & { resolvedUrl: string }
): Promise<ExtractedFavicon | null> {
	let buffer: Buffer;
	let contentTypeHeader = candidate.type || '';

	if (candidate.resolvedUrl.startsWith('data:')) {
		const parsed = parseDataUrl(candidate.resolvedUrl);
		if (!parsed) return null;
		buffer = parsed.buffer;
		contentTypeHeader = parsed.contentType || contentTypeHeader;
	} else {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), ICON_FETCH_TIMEOUT_MS);
		try {
			const res = await fetch(candidate.resolvedUrl, {
				headers: {
					'User-Agent': DEFAULT_USER_AGENT,
					Accept: 'image/svg+xml,image/png,image/x-icon,image/webp,image/*,*/*;q=0.8'
				},
				redirect: 'follow',
				signal: controller.signal
			});
			if (!res.ok) return null;
			contentTypeHeader = res.headers.get('content-type') || contentTypeHeader;
			const arrayBuf = await res.arrayBuffer();
			buffer = Buffer.from(arrayBuf);
		} catch {
			return null;
		} finally {
			clearTimeout(timer);
		}
	}

	const detected = detectFormatAndDimensions(buffer, contentTypeHeader, candidate.resolvedUrl);
	if (!detected) return null;

	const sizes =
		detected.width && detected.height
			? `${detected.width}x${detected.height}`
			: detected.format === 'svg'
				? 'any'
				: candidate.sizes;

	return {
		url: candidate.resolvedUrl,
		dataUrl: `data:${detected.contentType};base64,${buffer.toString('base64')}`,
		contentType: detected.contentType,
		format: detected.format,
		...(sizes ? { sizes } : {}),
		...(detected.width ? { width: detected.width, height: detected.height } : {}),
		rel: candidate.rel,
		byteSize: buffer.length
	};
}

async function fetchManifestCandidates(manifestUrl: string): Promise<RawCandidate[]> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 2500);
	try {
		const res = await fetch(manifestUrl, {
			headers: { 'User-Agent': DEFAULT_USER_AGENT },
			redirect: 'follow',
			signal: controller.signal
		});
		if (!res.ok) return [];
		const json = (await res.json()) as {
			icons?: Array<{ src?: string; sizes?: string; type?: string }>;
		};
		if (!Array.isArray(json.icons)) return [];
		return json.icons
			.filter((icon): icon is { src: string; sizes?: string; type?: string } =>
				typeof icon?.src === 'string' && icon.src.length > 0
			)
			.slice(0, 4)
			.map((icon) => ({
				href: icon.src,
				rel: 'manifest',
				type: icon.type,
				sizes: icon.sizes
			}));
	} catch {
		return [];
	} finally {
		clearTimeout(timer);
	}
}

async function discoverCandidatesViaFetch(
	targetUrl: string,
	platform: App.Platform | undefined
): Promise<{ finalUrl: string; candidates: RawCandidate[]; manifestHref?: string } | null> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
	try {
		const res = await fetch(targetUrl, {
			headers: {
				'User-Agent': DEFAULT_USER_AGENT,
				Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
			},
			redirect: 'follow',
			signal: controller.signal
		});
		if (!res.ok) return null;
		const contentType = (res.headers.get('content-type') || '').toLowerCase();
		if (contentType && !contentType.includes('html') && !contentType.includes('xml')) {
			return null;
		}
		const html = await res.text();
		const { candidates, manifestHref } = parseLinkTagsFromHtml(html);
		return {
			finalUrl: res.url || targetUrl,
			candidates,
			manifestHref
		};
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
	}
}

async function discoverCandidatesViaPlaywright(
	targetUrl: string,
	platform: App.Platform | undefined
): Promise<{ finalUrl: string; candidates: RawCandidate[]; manifestHref?: string }> {
	return withBrowser(platform, async (browser) => {
		const context = await browser.newContext({
			userAgent: DEFAULT_USER_AGENT,
			ignoreHTTPSErrors: true
		});

		try {
			const page = await context.newPage();
			await page.route('**/*', (route) => {
				const type = route.request().resourceType();
				if (type === 'document' || type === 'script') {
					return route.continue();
				}
				return route.abort();
			});

			await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 12000 });
			const finalUrl = page.url() || targetUrl;

			const extracted = await page.evaluate(() => {
				const links = Array.from(document.querySelectorAll('link[rel][href]'));
				const candidates: Array<{ href: string; rel: string; type?: string; sizes?: string }> = [];
				let manifestHref: string | undefined;

				for (const link of links) {
					const rel = (link.getAttribute('rel') || '').toLowerCase().trim();
					const href = (link.getAttribute('href') || '').trim();
					if (!rel || !href) continue;

					if (rel === 'manifest' && !manifestHref) {
						manifestHref = href;
						continue;
					}

					const tokens = rel.split(/\s+/);
					if (
						tokens.includes('icon') ||
						tokens.includes('apple-touch-icon') ||
						tokens.includes('apple-touch-icon-precomposed') ||
						tokens.includes('mask-icon') ||
						tokens.includes('fluid-icon')
					) {
						candidates.push({
							href,
							rel,
							type: link.getAttribute('type') || undefined,
							sizes: link.getAttribute('sizes') || undefined
						});
					}
				}

				return { candidates, manifestHref };
			});

			return {
				finalUrl,
				candidates: extracted.candidates,
				manifestHref: extracted.manifestHref
			};
		} finally {
			await context.close().catch(() => {});
		}
	});
}

export async function extractWebsiteFavicons(rawUrl: string, platform: App.Platform | undefined): Promise<FaviconExtractionResult> {
	const startedAt = Date.now();
	const targetUrl = normalizeTargetUrl(rawUrl);

	// Fast path: direct HTML fetch (usually ~150-400ms)
	let discovered = await discoverCandidatesViaFetch(targetUrl);

	// Fallback to request-scoped Playwright browser if HTML fetch failed or was blocked (e.g. WAF / JS-only SPA)
	if (!discovered) {
		try {
			discovered = await discoverCandidatesViaPlaywright(targetUrl, platform);
		} catch {
			discovered = { finalUrl: targetUrl, candidates: [] };
		}
	}

	const finalUrl = discovered.finalUrl || targetUrl;
	const origin = new URL(finalUrl).origin;
	const rawList: RawCandidate[] = [...discovered.candidates];

	// If no SVG or high-res icon found yet and a web manifest exists, include manifest icons
	const hasSvgOrLarge = rawList.some(
		(c) =>
			(c.type || '').toLowerCase().includes('svg') ||
			/\.svg(\?|$)/i.test(c.href) ||
			parseDeclaredSizeScore(c.sizes) >= 128
	);
	if (!hasSvgOrLarge && discovered.manifestHref) {
		const resolvedManifest = resolveCandidateUrl(discovered.manifestHref, finalUrl);
		if (resolvedManifest && !resolvedManifest.startsWith('data:')) {
			const manifestIcons = await fetchManifestCandidates(resolvedManifest);
			rawList.push(...manifestIcons);
		}
	}

	// Always include standard /favicon.ico fallback
	rawList.push({
		href: `${origin}/favicon.ico`,
		rel: 'fallback',
		type: 'image/x-icon'
	});

	// Deduplicate by resolved URL and rank candidates
	const seenUrls = new Set<string>();
	const resolvedCandidates: Array<RawCandidate & { resolvedUrl: string }> = [];

	for (const item of rawList) {
		const resolvedUrl = resolveCandidateUrl(item.href, finalUrl);
		if (!resolvedUrl || seenUrls.has(resolvedUrl)) continue;
		seenUrls.add(resolvedUrl);
		resolvedCandidates.push({ ...item, resolvedUrl });
	}

	resolvedCandidates.sort((a, b) => candidatePriority(b) - candidatePriority(a));

	// Fetch top candidates in parallel (cap at 6 to stay fast and polite)
	const toFetch = resolvedCandidates.slice(0, 6);
	const settled = await Promise.all(toFetch.map((c) => fetchSingleCandidate(c)));

	// Filter valid icons, deduplicate identical payloads, and sort by quality
	const validIcons: ExtractedFavicon[] = [];
	const seenDataUrls = new Set<string>();
	for (const icon of settled) {
		if (!icon || seenDataUrls.has(icon.dataUrl)) continue;
		seenDataUrls.add(icon.dataUrl);
		validIcons.push(icon);
	}

	validIcons.sort((a, b) => extractedPriority(b) - extractedPriority(a));

	return {
		url: finalUrl,
		favicon: validIcons[0] ?? null,
		favicons: validIcons,
		durationMs: Date.now() - startedAt
	};
}
