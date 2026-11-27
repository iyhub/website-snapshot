export type FrameStyle = 'browser' | 'card' | 'minimal';
export type FramePadding = 'sm' | 'md' | 'lg';

export interface FrameBackdrop {
	id: string;
	label: string;
	css: string;
	colors: [string, string];
	dark?: boolean;
}

export interface FrameOptions {
	enabled: boolean;
	style: FrameStyle;
	backdropId: string;
	padding: FramePadding;
	url?: string;
}

export const FRAME_BACKDROPS: FrameBackdrop[] = [
	{
		id: 'studio',
		label: 'Studio',
		css: 'linear-gradient(135deg, #f1f5f9 0%, #e2e8f0 100%)',
		colors: ['#f1f5f9', '#e2e8f0']
	},
	{
		id: 'indigo',
		label: 'Indigo',
		css: 'linear-gradient(135deg, #c7d2fe 0%, #bae6fd 100%)',
		colors: ['#c7d2fe', '#bae6fd']
	},
	{
		id: 'sunset',
		label: 'Sunset',
		css: 'linear-gradient(135deg, #fed7aa 0%, #fbcfe8 100%)',
		colors: ['#fed7aa', '#fbcfe8']
	},
	{
		id: 'mint',
		label: 'Mint',
		css: 'linear-gradient(135deg, #a7f3d0 0%, #bae6fd 100%)',
		colors: ['#a7f3d0', '#bae6fd']
	},
	{
		id: 'slate',
		label: 'Dark',
		css: 'linear-gradient(135deg, #334155 0%, #0f172a 100%)',
		colors: ['#334155', '#0f172a'],
		dark: true
	},
	{
		id: 'white',
		label: 'White',
		css: '#ffffff',
		colors: ['#ffffff', '#ffffff']
	}
];

const PADDING_RATIO: Record<FramePadding, number> = {
	sm: 0.032,
	md: 0.055,
	lg: 0.085
};

const MAX_CANVAS_DIMENSION = 14000;

function drawRoundedRectPath(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	w: number,
	h: number,
	r: number
) {
	const radius = Math.min(r, w / 2, h / 2);
	ctx.beginPath();
	ctx.moveTo(x + radius, y);
	ctx.lineTo(x + w - radius, y);
	ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
	ctx.lineTo(x + w, y + h - radius);
	ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
	ctx.lineTo(x + radius, y + h);
	ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
	ctx.lineTo(x, y + radius);
	ctx.quadraticCurveTo(x, y, x + radius, y);
	ctx.closePath();
}

function extractDisplayHost(rawUrl?: string): string {
	if (!rawUrl) return '';
	try {
		const normalized = /^https?:\/\//i.test(rawUrl.trim())
			? rawUrl.trim()
			: `https://${rawUrl.trim()}`;
		const parsed = new URL(normalized);
		return parsed.hostname + (parsed.pathname !== '/' ? parsed.pathname : '');
	} catch {
		return rawUrl.trim();
	}
}

export async function loadImageElement(source: Blob | string): Promise<HTMLImageElement> {
	const isBlob = source instanceof Blob;
	const srcUrl = isBlob ? URL.createObjectURL(source) : source;

	try {
		return await new Promise<HTMLImageElement>((resolve, reject) => {
			const img = new Image();
			img.crossOrigin = 'anonymous';
			img.onload = () => resolve(img);
			img.onerror = () => reject(new Error('Failed to load screenshot image'));
			img.src = srcUrl;
		});
	} finally {
		if (isBlob) {
			URL.revokeObjectURL(srcUrl);
		}
	}
}

export async function renderFramedImage(
	image: HTMLImageElement,
	options: FrameOptions
): Promise<{ blob: Blob; width: number; height: number }> {
	const rawW = image.naturalWidth || image.width;
	const rawH = image.naturalHeight || image.height;

	const backdrop =
		FRAME_BACKDROPS.find((b) => b.id === options.backdropId) ?? FRAME_BACKDROPS[0];

	const basePadding = Math.round(rawW * PADDING_RATIO[options.padding]);
	const padding = Math.max(16, basePadding);
	const titleBarHeight =
		options.style === 'browser' ? Math.max(28, Math.round(rawW * 0.032)) : 0;
	const borderRadius =
		options.style === 'minimal'
			? Math.max(6, Math.round(rawW * 0.006))
			: Math.max(10, Math.round(rawW * 0.011));

	const desiredWidth = rawW + padding * 2;
	const desiredHeight = rawH + titleBarHeight + padding * 2;

	// Guard against browser max canvas dimension limits on ultra-tall full-page captures
	const scaleDown = Math.min(
		1,
		MAX_CANVAS_DIMENSION / desiredWidth,
		MAX_CANVAS_DIMENSION / desiredHeight
	);

	const canvasW = Math.round(desiredWidth * scaleDown);
	const canvasH = Math.round(desiredHeight * scaleDown);
	const pad = Math.round(padding * scaleDown);
	const barH = Math.round(titleBarHeight * scaleDown);
	const imgW = Math.round(rawW * scaleDown);
	const imgH = Math.round(rawH * scaleDown);
	const radius = Math.round(borderRadius * scaleDown);

	const cardX = pad;
	const cardY = pad;
	const cardW = imgW;
	const cardH = imgH + barH;

	const canvas = document.createElement('canvas');
	canvas.width = canvasW;
	canvas.height = canvasH;

	const ctx = canvas.getContext('2d');
	if (!ctx) {
		throw new Error('Canvas 2D context unavailable');
	}

	// 1. Backdrop fill (gradient or solid)
	const [c1, c2] = backdrop.colors;
	if (c1 === c2) {
		ctx.fillStyle = c1;
	} else {
		const grad = ctx.createLinearGradient(0, 0, canvasW, canvasH);
		grad.addColorStop(0, c1);
		grad.addColorStop(1, c2);
		ctx.fillStyle = grad;
	}
	ctx.fillRect(0, 0, canvasW, canvasH);

	// 2. Layered drop shadow behind the screenshot frame
	if (options.style !== 'minimal') {
		const shadowUnit = Math.max(12, Math.round(cardW * 0.022));

		// Soft ambient shadow
		ctx.save();
		ctx.shadowColor = backdrop.dark
			? 'rgba(0, 0, 0, 0.55)'
			: 'rgba(15, 23, 42, 0.22)';
		ctx.shadowBlur = shadowUnit * 1.6;
		ctx.shadowOffsetX = 0;
		ctx.shadowOffsetY = Math.round(shadowUnit * 0.55);
		drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, radius);
		ctx.fillStyle = '#ffffff';
		ctx.fill();
		ctx.restore();

		// Tight contact shadow
		ctx.save();
		ctx.shadowColor = backdrop.dark
			? 'rgba(0, 0, 0, 0.4)'
			: 'rgba(15, 23, 42, 0.1)';
		ctx.shadowBlur = Math.max(6, Math.round(shadowUnit * 0.4));
		ctx.shadowOffsetX = 0;
		ctx.shadowOffsetY = Math.max(2, Math.round(shadowUnit * 0.14));
		drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, radius);
		ctx.fillStyle = '#ffffff';
		ctx.fill();
		ctx.restore();
	}

	// 3. Clip rounded card and paint browser bar + screenshot
	ctx.save();
	drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, radius);
	ctx.clip();

	if (options.style === 'browser' && barH > 0) {
		const isDarkBar = Boolean(backdrop.dark);
		ctx.fillStyle = isDarkBar ? '#1e293b' : '#f8fafc';
		ctx.fillRect(cardX, cardY, cardW, barH);

		// Bottom divider of titlebar
		ctx.fillStyle = isDarkBar
			? 'rgba(255, 255, 255, 0.08)'
			: 'rgba(15, 23, 42, 0.08)';
		ctx.fillRect(cardX, cardY + barH - 1, cardW, 1);

		// macOS traffic-light dots
		const dotRadius = Math.max(4, Math.round(barH * 0.165));
		const dotGap = Math.round(dotRadius * 3.1);
		const dotStartX = cardX + Math.round(barH * 0.52);
		const dotY = cardY + Math.round(barH / 2);
		const dotColors = ['#ff5f56', '#ffbd2e', '#27c93f'];

		for (let i = 0; i < dotColors.length; i++) {
			ctx.beginPath();
			ctx.arc(dotStartX + i * dotGap, dotY, dotRadius, 0, Math.PI * 2);
			ctx.fillStyle = dotColors[i];
			ctx.fill();
		}

		// Centered URL pill
		const hostText = extractDisplayHost(options.url);
		if (hostText) {
			const pillW = Math.min(Math.round(cardW * 0.42), Math.max(180, Math.round(barH * 8.5)));
			const pillH = Math.round(barH * 0.58);
			const pillX = cardX + Math.round((cardW - pillW) / 2);
			const pillY = cardY + Math.round((barH - pillH) / 2);
			const pillR = Math.round(pillH * 0.35);

			drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, pillR);
			ctx.fillStyle = isDarkBar
				? 'rgba(15, 23, 42, 0.55)'
				: 'rgba(15, 23, 42, 0.05)';
			ctx.fill();

			const fontSize = Math.max(11, Math.round(barH * 0.31));
			ctx.font = `500 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
			ctx.fillStyle = isDarkBar ? '#94a3b8' : '#64748b';
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';

			// Truncate long URLs cleanly to fit pill
			const maxTextW = pillW - Math.round(pillH * 1.1);
			let label = hostText;
			if (ctx.measureText(label).width > maxTextW) {
				while (label.length > 4 && ctx.measureText(`${label}…`).width > maxTextW) {
					label = label.slice(0, -1);
				}
				label = `${label}…`;
			}
			ctx.fillText(label, cardX + cardW / 2, dotY + 0.5);
		}
	}

	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(image, cardX, cardY + barH, imgW, imgH);
	ctx.restore();

	// 4. Crisp outer 1px border around the rounded card
	ctx.save();
	drawRoundedRectPath(ctx, cardX + 0.5, cardY + 0.5, cardW - 1, cardH - 1, radius);
	ctx.lineWidth = options.style === 'minimal' ? Math.max(1.5, Math.round(cardW * 0.0012)) : 1;
	ctx.strokeStyle = backdrop.dark
		? 'rgba(255, 255, 255, 0.14)'
		: options.style === 'minimal'
			? 'rgba(15, 23, 42, 0.14)'
			: 'rgba(15, 23, 42, 0.1)';
	ctx.stroke();
	ctx.restore();

	const blob = await new Promise<Blob | null>((resolve) =>
		canvas.toBlob((result) => resolve(result), 'image/png')
	);
	if (!blob) {
		throw new Error('Failed to encode framed screenshot');
	}

	return { blob, width: canvasW, height: canvasH };
}
