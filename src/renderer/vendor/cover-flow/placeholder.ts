/**
 * Solid-color placeholder art, as an SVG data URI: no files, no network.
 * Swap these for real artwork by setting `image` on each item.
 */
export function colorCover(
	color: string,
	options: { label?: string; aspectRatio?: number; ink?: string } = {}
): string {
	const { label = "", aspectRatio = 1, ink = readableInk(color) } = options
	const w = 600
	const h = Math.round(w / aspectRatio)
	const text = label
		? `<text x="50%" y="50%" fill="${ink}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,sans-serif" font-size="44" font-weight="600" text-anchor="middle" dominant-baseline="middle">${escapeXml(label)}</text>`
		: ""
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="${color}"/>${text}</svg>`
	return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

/** An evenly spread, pleasant hue for item `i` of `n`. */
export function paletteColor(i: number, n: number, saturation = 62, lightness = 52): string {
	const hue = Math.round((i * 360) / Math.max(1, n) + 12) % 360
	return `hsl(${hue} ${saturation}% ${lightness}%)`
}

function readableInk(color: string): string {
	const m = /^hsl\(\s*[\d.]+\s+[\d.]+%\s+([\d.]+)%/.exec(color)
	if (m) return Number(m[1]) > 60 ? "rgba(0,0,0,.72)" : "rgba(255,255,255,.9)"
	const hex = /^#([0-9a-f]{6})$/i.exec(color)
	if (hex) {
		const v = parseInt(hex[1], 16)
		const luma = 0.2126 * (v >> 16) + 0.7152 * ((v >> 8) & 255) + 0.0722 * (v & 255)
		return luma > 150 ? "rgba(0,0,0,.72)" : "rgba(255,255,255,.9)"
	}
	return "rgba(255,255,255,.9)"
}

function escapeXml(s: string): string {
	return s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`)
}
