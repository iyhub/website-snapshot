import { launch, type Browser } from '@cloudflare/playwright';

export async function withBrowser<T>(
	platform: App.Platform | undefined,
	operation: (browser: Browser) => Promise<T>
): Promise<T> {
	if (!platform?.env.BROWSER) {
		throw new Error('Browser binding is unavailable. Check the Cloudflare configuration.');
	}

	const browser = await launch(platform.env.BROWSER);
	try {
		return await operation(browser);
	} finally {
		await browser.close();
	}
}
