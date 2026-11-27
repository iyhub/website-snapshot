import { getContext, setContext } from 'svelte';

const API_CLIENT = Symbol('api-client');
type ApiClient = (path: string, init?: RequestInit) => Promise<Response>;

export function provideApiClient(getKey: () => string): void {
	const client: ApiClient = async (path, init) => {
		if (!path.startsWith('/api/')) throw new Error('Invalid API path');
		const key = getKey().trim();
		if (!key) throw new Error('Enter your API key first.');
		const headers = new Headers(init?.headers);
		headers.set('Authorization', `Bearer ${key}`);
		const response = await fetch(path, { ...init, headers, redirect: 'error' });
		if (response.status === 401) throw new Error('Invalid API key.');
		if (response.status === 503) throw new Error('API access is not configured.');
		return response;
	};
	setContext(API_CLIENT, client);
}

export function getApiClient(): ApiClient {
	return getContext<ApiClient>(API_CLIENT);
}
