import type { ReactNode } from "react"

/** One cover in the pile: a record, a book, a film, a game, a product… */
export type CoverFlowItem = {
	/** Stable, unique key. */
	id: string
	/** Main line under the front cover, and the cover's accessible name. */
	title: string
	/** Second line, e.g. artist, author or director. */
	subtitle?: string
	/** Image URL or data URI. Omit it to render a solid `color` tile instead. */
	image?: string
	/** Extra image URLs to try, in order, if `image` fails to load. */
	fallbacks?: string[]
	/** Fill for the placeholder tile when there is no image (any CSS color). */
	color?: string
	/** Label/value pairs shown in the details panel (ⓘ). Empty values are skipped. */
	details?: { label: string; value: ReactNode }[]
	/** Free-form payload for your own code; the component never reads it. */
	data?: unknown
}
