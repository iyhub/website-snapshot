import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from '@sveltejs/kit';
import { extractWebsiteFavicons } from '$lib/server/favicon';
import { normalizeTargetUrl } from '$lib/server/screenshot';

export const GET: RequestHandler = async ({ url: requestUrl, platform }) => {
	const rawTarget = requestUrl.searchParams.get('url');
	const rawMode = requestUrl.searchParams.get('raw') === 'true';
	const preferredFormat = requestUrl.searchParams.get('format')?.toLowerCase();

	if (!rawTarget) {
		return error(400, { message: 'URL parameter is required' });
	}

	try {
		normalizeTargetUrl(rawTarget);
	} catch (err) {
		return error(400, {
			message: err instanceof Error ? err.message : 'Invalid URL'
		});
	}

	try {
		const result = await extractWebsiteFavicons(rawTarget, platform);

		if (rawMode) {
			const selected = preferredFormat
				? result.favicons.find((item) => item.format === preferredFormat) ?? result.favicon
				: result.favicon;

			if (!selected) {
				return error(404, { message: 'No favicon found for this website' });
			}

			const base64Part = selected.dataUrl.split(',')[1] || '';
			const buffer = Buffer.from(base64Part, 'base64');
			const hostname = new URL(result.url).hostname;

			return new Response(new Uint8Array(buffer), {
				headers: {
					'Content-Type': selected.contentType,
					'Content-Disposition': `inline; filename="favicon-${hostname}.${selected.format}"`,
					'Cache-Control': 'public, max-age=3600',
					'X-Favicon-Format': selected.format
				}
			});
		}

		return json(result, {
			headers: {
				'Cache-Control': 'no-cache'
			}
		});
	} catch (err) {
		console.error('Favicon extraction error:', err);
		return error(500, {
			message: err instanceof Error ? err.message : 'Failed to extract favicon'
		});
	}
};
