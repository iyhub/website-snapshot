import { fail } from '@sveltejs/kit';
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Actions } from '@sveltejs/kit';
import { captureWebsiteScreenshot } from '$lib/server/screenshot';

interface Screenshot {
	url: string;
	success: boolean;
	filename?: string;
	error?: string;
}

export const actions: Actions = {
	screenshot: async ({ request }) => {
		const data = await request.formData();
		const urls = data.getAll('urls') as string[];

		if (!urls || urls.length === 0) {
			return fail(400, { error: 'No URLs provided' });
		}

		const screenshotsDir = join(process.cwd(), 'static', 'screenshots');
		if (!existsSync(screenshotsDir)) {
			mkdirSync(screenshotsDir, { recursive: true });
		}

		const screenshotPromises = urls
			.filter((url) => url.trim())
			.map(async (url): Promise<Screenshot> => {
				const screenshot: Screenshot = {
					url,
					success: false
				};

				try {
					const { buffer } = await captureWebsiteScreenshot({
						url,
						fullPage: false
					});

					const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
					const filename = `screenshot-${timestamp}-${Math.random().toString(36).substring(2, 11)}.png`;
					const filepath = join(screenshotsDir, filename);

					writeFileSync(filepath, buffer);

					screenshot.success = true;
					screenshot.filename = filename;
				} catch (err) {
					screenshot.error = err instanceof Error ? err.message : 'Unknown error occurred';
				}

				return screenshot;
			});

		const screenshots = await Promise.all(screenshotPromises);

		return {
			screenshots
		};
	}
};
