import { building } from '$app/environment';
import { warmupBrowser } from '$lib/server/screenshot';

if (!building) {
	warmupBrowser();
}
