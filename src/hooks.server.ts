import { createHash, timingSafeEqual } from 'node:crypto';
import { env } from '$env/dynamic/private';
import { json, type Handle } from '@sveltejs/kit';

export const handle: Handle = async ({ event, resolve }) => {
	if (event.url.pathname !== '/api' && !event.url.pathname.startsWith('/api/')) {
		return resolve(event);
	}

	const expected = env.API_KEY;
	const headers = { 'Cache-Control': 'no-store' };
	if (!expected) {
		return json({ message: 'API access is not configured' }, { status: 503, headers });
	}

	const authorization = event.request.headers.get('Authorization');
	const match = authorization?.match(/^Bearer ([^\s]+)$/i);
	const supplied = match?.[1];
	if (
		!supplied ||
		supplied.length > 512 ||
		!timingSafeEqual(
			createHash('sha256').update(supplied).digest(),
			createHash('sha256').update(expected).digest()
		)
	) {
		return json({ message: 'Invalid or missing API key' }, {
			status: 401,
			headers: { ...headers, 'WWW-Authenticate': 'Bearer realm="Website Screenshot"' }
		});
	}

	const response = await resolve(event);
	response.headers.set('Cache-Control', 'no-store');
	return response;
};
