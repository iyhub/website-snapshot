import { error } from '@sveltejs/kit';
import type { RequestHandler } from '@sveltejs/kit';
import {
	captureWebsiteScreenshot,
	normalizeTargetUrl,
	type ScreenshotOptions
} from '$lib/server/screenshot';

function parseBoolean(value: unknown): boolean {
	if (typeof value === 'boolean') return value;
	if (typeof value === 'string') return value.toLowerCase() === 'true' || value === '1';
	return false;
}

function parseOptionalNumber(value: unknown): number | undefined {
	if (value === null || value === undefined || value === '') return undefined;
	const num = Number(value);
	return Number.isFinite(num) ? num : undefined;
}

function buildImageResponse(buffer: Buffer, durationMs: number): Response {
	return new Response(new Uint8Array(buffer), {
		headers: {
			'Content-Type': 'image/png',
			'Content-Disposition': `inline; filename="screenshot-${Date.now()}.png"`,
			'Cache-Control': 'no-cache',
			'X-Capture-Time': String(durationMs)
		}
	});
}

async function handleScreenshot(options: ScreenshotOptions, platform: App.Platform | undefined): Promise<Response> {
	try {
		normalizeTargetUrl(options.url);
	} catch (err) {
		return error(400, {
			message: err instanceof Error ? err.message : 'Invalid URL'
		});
	}

	try {
		const { buffer, durationMs } = await captureWebsiteScreenshot(options, platform);
		return buildImageResponse(buffer, durationMs);
	} catch (err) {
		console.error('Screenshot error:', err);
		return error(500, {
			message: err instanceof Error ? err.message : 'Failed to capture screenshot'
		});
	}
}

export const GET: RequestHandler = async ({ url: requestUrl, platform }) => {
	const targetUrl = requestUrl.searchParams.get('url');

	if (!targetUrl) {
		return error(400, { message: 'URL parameter is required' });
	}

	return handleScreenshot({
		url: targetUrl,
		fullPage: parseBoolean(requestUrl.searchParams.get('fullpage')),
		width: parseOptionalNumber(requestUrl.searchParams.get('width')),
		height: parseOptionalNumber(requestUrl.searchParams.get('height')),
		scale: parseOptionalNumber(requestUrl.searchParams.get('scale')),
		wait: parseOptionalNumber(requestUrl.searchParams.get('wait'))
	}, platform);
};

export const POST: RequestHandler = async ({ request, platform }) => {
	let body: Record<string, unknown>;
	try {
		body = (await request.json()) as Record<string, unknown>;
	} catch {
		return error(400, { message: 'Invalid JSON request body' });
	}

	const targetUrl = typeof body.url === 'string' ? body.url : '';
	if (!targetUrl) {
		return error(400, { message: 'URL is required in request body' });
	}

	return handleScreenshot({
		url: targetUrl,
		fullPage: parseBoolean(body.fullpage ?? body.fullPage),
		width: parseOptionalNumber(body.width),
		height: parseOptionalNumber(body.height),
		scale: parseOptionalNumber(body.scale),
		wait: parseOptionalNumber(body.wait)
	}, platform);
};
