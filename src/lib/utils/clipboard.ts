async function convertBlobToPng(blob: Blob): Promise<Blob> {
	if (blob.type === 'image/png') {
		return blob;
	}

	const isSvg = blob.type === 'image/svg+xml';
	const bitmapUrl = URL.createObjectURL(blob);
	try {
		const img = await new Promise<HTMLImageElement>((resolve, reject) => {
			const el = new Image();
			el.onload = () => resolve(el);
			el.onerror = () => reject(new Error('Failed to decode image for clipboard'));
			el.src = bitmapUrl;
		});

		let targetW = img.naturalWidth || img.width || 256;
		let targetH = img.naturalHeight || img.height || 256;

		// Rasterize vector SVGs at crisp 256px resolution so copied PNG isn't tiny/blurry
		if (isSvg && Math.max(targetW, targetH) < 256) {
			const ratio = 256 / Math.max(targetW, targetH);
			targetW = Math.round(targetW * ratio);
			targetH = Math.round(targetH * ratio);
		}

		const canvas = document.createElement('canvas');
		canvas.width = targetW;
		canvas.height = targetH;

		const ctx = canvas.getContext('2d');
		if (!ctx) {
			throw new Error('Canvas 2D context unavailable');
		}
		ctx.drawImage(img, 0, 0, targetW, targetH);

		const pngBlob = await new Promise<Blob | null>((resolve) =>
			canvas.toBlob((result) => resolve(result), 'image/png')
		);
		if (!pngBlob) {
			throw new Error('Failed to encode image as PNG');
		}
		return pngBlob;
	} finally {
		URL.revokeObjectURL(bitmapUrl);
	}
}

async function resolvePngBlob(source: Blob | string): Promise<Blob> {
	if (source instanceof Blob) {
		return convertBlobToPng(source);
	}

	const response = await fetch(source);
	if (!response.ok) {
		throw new Error(`Failed to fetch image (${response.status})`);
	}
	const blob = await response.blob();
	return convertBlobToPng(blob);
}

/**
 * Copies an image (Blob, Object URL, Data URL, or same-origin URL) directly to the system clipboard as PNG.
 * Uses synchronous ClipboardItem construction so Safari preserves the user-gesture activation.
 */
export async function copyImageToClipboard(source: Blob | string): Promise<void> {
	if (typeof window === 'undefined') {
		throw new Error('Clipboard is only available in the browser');
	}

	if (!window.isSecureContext) {
		throw new Error('Direct image copy requires HTTPS or localhost');
	}

	if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
		throw new Error('Your browser does not support copying images to clipboard');
	}

	// If we already hold a PNG Blob, write it synchronously; otherwise pass a Promise<Blob>
	// so Safari doesn't lose transient user activation across async fetch/canvas work.
	if (source instanceof Blob && source.type === 'image/png') {
		await navigator.clipboard.write([
			new ClipboardItem({
				'image/png': source
			})
		]);
		return;
	}

	const pngBlobPromise = resolvePngBlob(source);
	try {
		await navigator.clipboard.write([
			new ClipboardItem({
				'image/png': pngBlobPromise
			})
		]);
	} catch {
		// Fallback for older browsers that require a resolved Blob instead of Promise<Blob>
		const pngBlob = await pngBlobPromise;
		await navigator.clipboard.write([
			new ClipboardItem({
				'image/png': pngBlob
			})
		]);
	}
}

export async function copyTextToClipboard(text: string): Promise<void> {
	if (typeof window === 'undefined') {
		throw new Error('Clipboard is only available in the browser');
	}

	if (navigator.clipboard?.writeText && window.isSecureContext) {
		await navigator.clipboard.writeText(text);
		return;
	}

	const textarea = document.createElement('textarea');
	textarea.value = text;
	textarea.style.position = 'fixed';
	textarea.style.opacity = '0';
	document.body.appendChild(textarea);
	textarea.select();
	try {
		document.execCommand('copy');
	} finally {
		document.body.removeChild(textarea);
	}
}
