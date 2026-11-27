import { error } from '@sveltejs/kit';
import type { RequestHandler } from '@sveltejs/kit';
import { captureWebsiteScreenshot, normalizeTargetUrl } from '$lib/server/screenshot';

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

export const POST: RequestHandler = async ({ request, platform }) => {
	let body: Record<string, unknown>;
	try {
		body = (await request.json()) as Record<string, unknown>;
	} catch {
		return error(400, { message: 'Invalid JSON request body' });
	}

	const rawUrl = typeof body.url === 'string' ? body.url : '';
	if (!rawUrl) {
		return error(400, { message: 'URL is required in request body' });
	}

	let targetUrl: string;
	try {
		targetUrl = normalizeTargetUrl(rawUrl);
	} catch (err) {
		return error(400, {
			message: err instanceof Error ? err.message : 'Invalid URL'
		});
	}

	const fullPage = parseBoolean(body.fullpage ?? body.fullPage);
	const width = parseOptionalNumber(body.width);
	const height = parseOptionalNumber(body.height);
	const scale = parseOptionalNumber(body.scale);
	const wait = parseOptionalNumber(body.wait);

	let cancelled = false;
	const stream = new ReadableStream({
		async start(controller) {
			const encoder = new TextEncoder();
			const sendEvent = (payload: Record<string, unknown>) => {
				if (cancelled) return;
				controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
			};

			try {
				const { buffer, durationMs } = await captureWebsiteScreenshot({
					url: targetUrl,
					fullPage,
					width,
					height,
					scale,
					wait,
					onProgress: (status, message) => {
						sendEvent({ status, message });
					}
				}, platform);

				const base64Image = buffer.toString('base64');
				sendEvent({
					status: 'completed',
					message: `Screenshot captured in ${(durationMs / 1000).toFixed(2)}s`,
					durationMs,
					imageData: `data:image/png;base64,${base64Image}`,
					url: targetUrl
				});
			} catch (err) {
				sendEvent({
					status: 'error',
					message: err instanceof Error ? err.message : 'Failed to capture screenshot',
					url: targetUrl
				});
			} finally {
				if (!cancelled) controller.close();
			}
		},
		cancel() {
			cancelled = true;
		}
	});

	return new Response(stream, {
		headers: {
			'Content-Type': 'text/event-stream',
			'Cache-Control': 'no-cache',
			Connection: 'keep-alive',
		},
		cancel() {
			cancelled = true;
		}
	});
};
