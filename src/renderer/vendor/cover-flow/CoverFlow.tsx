import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import type { CSSProperties, ReactNode } from "react"
import { coverTurn, flickTarget, landingVelocity, springStep, travelTurn, wheelLanding } from "./motion"
import type { CoverFlowItem } from "./types"

// ---- Geometry -------------------------------------------------------------
// Distances are in units of the cover's width. Each cover carries its own
// `perspective()`, because browsers do not depth-sort intersecting planes that
// share one 3D scene: a single scene perspective makes covers clip each other.
const SPACING = 0.15 // gap between covers in the side stacks
const FRONT_RADIUS = 0.52 // half-width reserved for the front cover
const ANGLE = -45 // rotation of a cover in the side stacks (deg)
const PERSPECTIVE = 1.55 // perspective distance, in cover widths
const MIN_VISIBLE = 5 // covers drawn per side on a narrow stage
const MAX_VISIBLE = 26 // ...and the ceiling on a very wide one
const LOAD_AHEAD = 4 // covers whose images load beyond the drawn range

// ---- Input ----------------------------------------------------------------
const DRAG_PX = 96 // px of drag (or horizontal scroll) per cover
/** Wheel has no gesture-end event, so settle once the deltas stop arriving. */
const WHEEL_SETTLE_MS = 42

// ---- Springs (rad/s; higher is snappier) -----------------------------------
const LANDING_FREQUENCY = 13 // clicks, flicks, Home/End, scrubber
const MANUAL_ARROW_FREQUENCY = 10 // arrow keys and ‹ › buttons: a deliberate glide
const TRACKING_FREQUENCY = 17 // following a trackpad swipe
const MAX_FRAME = 0.064 // clamp long frames (tab switch) to ~4 at 60Hz
const REST_POS = 0.001
const REST_VEL = 0.02

function clamp(value: number, min: number, max: number): number {
	return value < min ? min : value > max ? max : value
}

export type CoverFlowProps = {
	items: CoverFlowItem[]
	/** Cover width / height. 1 for records, 2/3 for books and posters, 16/9 for video. */
	aspectRatio?: number
	/** Index to show first. Changing `key` on the component resets it. */
	initialIndex?: number
	/** Called once the centred cover changes. */
	onChange?: (index: number, item: CoverFlowItem) => void
	/**
	 * Called when the front cover is clicked (or Enter is pressed on the stage).
	 * Defaults to toggling the details panel.
	 */
	onActivate?: (index: number, item: CoverFlowItem) => void
	/** Extra controls at the start of the transport bar (sort, filter…). */
	toolbarStart?: ReactNode
	/** Extra controls at the end of the transport bar. */
	toolbarEnd?: ReactNode
	/** Show a "+" after the count, e.g. while more items are still loading. */
	hasMore?: boolean
	/** Singular noun for accessible labels: "album" → "Previous album". */
	noun?: string
	/** Accessible name of the pile. */
	ariaLabel?: string
	/**
	 * Where keyboard shortcuts listen. "window" suits a full-page or iframe
	 * view; "self" (default) only while focus is inside the component.
	 */
	keyboard?: "self" | "window"
	/** Force a theme here; otherwise it inherits `data-cf-theme` from an ancestor. */
	theme?: "dark" | "light"
	/** Draw the mirror reflection under each cover. */
	reflection?: boolean
	className?: string
	style?: CSSProperties
}

export function CoverFlow({
	items,
	aspectRatio = 1,
	initialIndex = 0,
	onChange,
	onActivate,
	toolbarStart,
	toolbarEnd,
	hasMore = false,
	noun = "item",
	ariaLabel = "Cover flow",
	keyboard = "self",
	theme,
	reflection = true,
	className,
	style,
}: CoverFlowProps) {
	const count = items.length
	const last = Math.max(0, count - 1)
	const start = clamp(Math.round(initialIndex), 0, last)

	const uid = useId()
	const rootRef = useRef<HTMLDivElement | null>(null)
	const stageRef = useRef<HTMLDivElement | null>(null)
	const cardRefs = useRef<(HTMLDivElement | null)[]>([])
	const shownRef = useRef<boolean[]>([])
	const thumbRef = useRef<HTMLDivElement | null>(null)
	const metaRef = useRef<HTMLDivElement | null>(null)
	const wheelIdleRef = useRef<ReturnType<typeof setTimeout> | null>(null)

	// The whole animation is one float, `pos`, driven by a spring toward `target`.
	const posRef = useRef(start)
	const velRef = useRef(0)
	const targetRef = useRef(start)
	const rafRef = useRef<number | null>(null)
	const lastTimeRef = useRef<number | null>(null)
	const draggingRef = useRef(false)
	const wheelingRef = useRef(false)
	const glideRef = useRef<number | null>(null)
	const centerRef = useRef(start)
	const reduceMotionRef = useRef(false)

	const sizeRef = useRef(0)
	const halfRef = useRef(0)
	const visibleRef = useRef(MIN_VISIBLE)
	const [loadSpan, setLoadSpan] = useState(MIN_VISIBLE + LOAD_AHEAD)
	const [center, setCenter] = useState(start)
	const [showInfo, setShowInfo] = useState(false)

	const onChangeRef = useRef(onChange)
	onChangeRef.current = onChange
	const onActivateRef = useRef(onActivate)
	onActivateRef.current = onActivate
	const itemsRef = useRef(items)
	itemsRef.current = items

	useEffect(() => {
		const query = window.matchMedia("(prefers-reduced-motion: reduce)")
		reduceMotionRef.current = query.matches
		const onMotion = (event: MediaQueryListEvent) => {
			reduceMotionRef.current = event.matches
		}
		query.addEventListener("change", onMotion)
		return () => query.removeEventListener("change", onMotion)
	}, [])

	useEffect(() => {
		const item = itemsRef.current[center]
		if (item) onChangeRef.current?.(center, item)
	}, [center])

	/**
	 * Writes the 3D layout straight to the DOM. Runs every animation frame, so
	 * it never touches React state and allocates nothing per cover.
	 */
	const apply = useCallback(
		(pos: number) => {
			const cards = cardRefs.current
			const shown = shownRef.current
			const visible = visibleRef.current
			const size = sizeRef.current
			if (!size) return
			for (let i = 0; i < cards.length; i++) {
				const el = cards[i]
				if (!el) continue
				const d = i - pos
				const distance = Math.abs(d)

				if (distance > visible) {
					if (shown[i] !== false) {
						el.style.visibility = "hidden"
						shown[i] = false
					}
					continue
				}

				const t = travelTurn(d)
				const edge = Math.abs(t)
				const scale = 2 * FRONT_RADIUS - 0.23 * edge
				const angle = ANGLE * t
				const rad = (Math.abs(angle) * Math.PI) / 180
				const radius = scale / 2
				// Projected half-widths of the turned cover: the edge nearer the
				// viewer (outer) looks wider than the far one (inner).
				const skew = (radius * Math.sin(rad)) / PERSPECTIVE
				const inner = (radius * Math.cos(rad)) / (1 + skew)
				const outer = (radius * Math.cos(rad)) / (1 - skew)
				// Adjacent front covers share a moving seam. The weights sum to one
				// across each turn, so the seam never opens or crosses.
				const seam = distance * SPACING + edge * (2 * FRONT_RADIUS - SPACING) - FRONT_RADIUS
				const x = Math.sign(d) * (inner + seam) * size
				// Overlap only the receding stacks, nearest cover on top.
				el.style.zIndex = String(1000 - Math.floor(distance))
				// Fade covers out as they reach the stage edges.
				const clearance = halfRef.current / size - Math.abs(x) / size - outer
				const alpha = coverTurn(clamp((clearance + 0.08) / 0.2, 0, 1))
				el.style.transform = `translateX(${x.toFixed(3)}px) perspective(${size * PERSPECTIVE}px) rotateY(${angle.toFixed(3)}deg) scale(${scale.toFixed(5)})`
				el.style.opacity = String(alpha)
				el.style.pointerEvents = alpha > 0.1 ? "auto" : "none"

				if (shown[i] !== true) {
					el.style.visibility = "visible"
					shown[i] = true
				}
			}

			// Dim the caption slightly while one item hands over to the next.
			const meta = metaRef.current
			if (meta) {
				const proximity = 1 - Math.min(1, Math.abs(pos - Math.round(pos)) * 2)
				const eased = proximity * proximity * (3 - 2 * proximity)
				meta.style.opacity = String(0.78 + 0.22 * eased)
			}

			const thumb = thumbRef.current
			if (thumb) {
				const fraction = last > 0 ? clamp(pos / last, 0, 1) : 0
				thumb.style.transform = `translate3d(${(fraction * 100).toFixed(3)}%,0,0)`
			}
		},
		[last]
	)

	const tick = useCallback(
		(now: number) => {
			const previous = lastTimeRef.current
			lastTimeRef.current = now
			// The first frame after waking has nothing to difference against.
			let frame = previous == null ? 1 / 60 : (now - previous) / 1000
			if (!(frame > 0)) frame = 1 / 60
			if (frame > MAX_FRAME) frame = MAX_FRAME

			let pos = posRef.current
			let settled = false

			if (draggingRef.current) {
				// Direct 1:1 tracking: pointer events schedule frames as needed.
				settled = true
			} else {
				const target = targetRef.current
				const frequency = wheelingRef.current ? TRACKING_FREQUENCY : (glideRef.current ?? LANDING_FREQUENCY)
				let [nextPos, nextVel] = springStep(pos, velRef.current, target, frame, frequency)
				if (nextPos < 0 || nextPos > last) {
					nextPos = clamp(nextPos, 0, last)
					nextVel = 0
				}
				pos = nextPos
				if (Math.abs(target - pos) < REST_POS && Math.abs(nextVel) < REST_VEL) {
					glideRef.current = null
					pos = target
					nextVel = 0
					settled = true
				}
				velRef.current = nextVel
				posRef.current = pos
			}

			apply(pos)

			// React only hears about it when the centred item changes.
			const next = clamp(Math.round(pos), 0, last)
			if (next !== centerRef.current && Math.abs(pos - centerRef.current) > 0.55) {
				centerRef.current = next
				setCenter(next)
			}

			if (settled) {
				rafRef.current = null
				lastTimeRef.current = null
			} else {
				rafRef.current = requestAnimationFrame(tick)
			}
		},
		[apply, last]
	)

	/** Start the frame loop if it is parked. It parks itself once settled. */
	const wake = useCallback(() => {
		if (rafRef.current == null) {
			lastTimeRef.current = null
			rafRef.current = requestAnimationFrame(tick)
		}
	}, [tick])

	const go = useCallback(
		(index: number, manualArrow = false) => {
			const next = clamp(index, 0, last)
			if (wheelIdleRef.current) clearTimeout(wheelIdleRef.current)
			wheelIdleRef.current = null
			wheelingRef.current = false
			const frequency = manualArrow ? MANUAL_ARROW_FREQUENCY : LANDING_FREQUENCY
			glideRef.current = frequency
			targetRef.current = next
			// Repeated presses retarget one spring and keep its speed: no queue.
			velRef.current = landingVelocity(posRef.current, next, velRef.current, frequency)
			// Arrow steps keep a short glide even with Reduce Motion, so a single
			// step stays legible; every other jump is instant there.
			if (!manualArrow && reduceMotionRef.current) {
				posRef.current = next
				velRef.current = 0
			}
			wake()
		},
		[last, wake]
	)

	// Lay the pile out on mount and whenever the number of items changes.
	useLayoutEffect(() => {
		cardRefs.current.length = count
		shownRef.current.length = count
		const at = clamp(targetRef.current, 0, last)
		targetRef.current = at
		posRef.current = at
		velRef.current = 0
		apply(at)
		wake()
	}, [count, last, apply, wake])

	useEffect(() => {
		return () => {
			if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
			if (wheelIdleRef.current) clearTimeout(wheelIdleRef.current)
			rafRef.current = null
		}
	}, [])

	// How many covers fit either side depends on the stage width, so measure
	// rather than assume: a wide stage would otherwise show gaps at its edges.
	useLayoutEffect(() => {
		const stage = stageRef.current
		if (!stage) return
		const measure = () => {
			const half = stage.clientWidth / 2
			const size = parseFloat(getComputedStyle(cardRefs.current[0] ?? stage).width)
			if (!size) return
			sizeRef.current = size
			halfRef.current = half
			const fits = Math.ceil((half / size - FRONT_RADIUS) / SPACING) + 3
			const next = Math.round(clamp(fits, MIN_VISIBLE, MAX_VISIBLE))
			if (next !== visibleRef.current) {
				visibleRef.current = next
				setLoadSpan(next + LOAD_AHEAD)
			}
			apply(posRef.current)
		}
		measure()
		const observer = new ResizeObserver(measure)
		observer.observe(stage)
		if (cardRefs.current[0]) observer.observe(cardRefs.current[0])
		return () => observer.disconnect()
	}, [apply, count])

	const activate = useCallback((index: number) => {
		const item = itemsRef.current[index]
		if (!item) return
		if (onActivateRef.current) onActivateRef.current(index, item)
		else setShowInfo((open) => !open)
	}, [])

	// ---- Keyboard ----
	useEffect(() => {
		const target: HTMLElement | Window | null = keyboard === "window" ? window : rootRef.current
		if (!target) return
		const onKey = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
			const el = event.target instanceof Element ? event.target : null
			if (el?.closest("select, input, textarea, [contenteditable], details")) return
			const from = Math.round(targetRef.current)
			let next: number
			switch (event.key) {
				case "ArrowDown":
					if (!el?.closest(".cf-scrubber")) return
				// falls through: on the slider, down/up behave like left/right
				case "ArrowLeft":
					next = from - 1
					break
				case "ArrowUp":
					if (!el?.closest(".cf-scrubber")) return
				// falls through
				case "ArrowRight":
					next = from + 1
					break
				case "PageUp":
					next = from - 10
					break
				case "PageDown":
					next = from + 10
					break
				case "Home":
					next = 0
					break
				case "End":
					next = last
					break
				case "Enter":
				case " ":
					if (!el?.closest(".cf-stage")) return
					event.preventDefault()
					activate(centerRef.current)
					return
				default:
					return
			}
			event.preventDefault()
			go(next, event.key.startsWith("Arrow"))
		}
		target.addEventListener("keydown", onKey as EventListener)
		return () => target.removeEventListener("keydown", onKey as EventListener)
	}, [activate, go, keyboard, last])

	// ---- Trackpad / wheel ----
	// Horizontal swipes (or shift + wheel) scrub the pile 1:1, then settle.
	// Vertical wheel is left alone so the page around it still scrolls.
	useEffect(() => {
		const stage = stageRef.current
		if (!stage) return
		let tailUntil = 0
		let previousDelta = 0
		let peak = 0
		let falling = 0
		const settle = () => {
			wheelIdleRef.current = null
			if (reduceMotionRef.current) return go(Math.round(targetRef.current))
			wheelingRef.current = false
			const glide = wheelLanding(targetRef.current, posRef.current, velRef.current, last)
			glideRef.current = glide.frequency
			velRef.current = glide.speed
			tailUntil = performance.now() + 100
			targetRef.current = glide.to
			wake()
		}
		const onWheel = (event: WheelEvent) => {
			const horizontal =
				Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.shiftKey ? event.deltaY : 0
			if (!horizontal || event.ctrlKey || draggingRef.current) return
			event.preventDefault()
			const scale =
				event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? stage.clientWidth : 1
			const delta = horizontal * scale
			const reversing = previousDelta * delta < 0
			const magnitude = Math.abs(delta)
			const now = performance.now()
			if (!wheelingRef.current) {
				// Swallow only the dwindling momentum tail of a finished gesture.
				// A new push or a change of direction always takes over at once.
				if (!reversing && now < tailUntil && magnitude <= Math.min(2, Math.abs(previousDelta)) && peak >= 6) {
					previousDelta = delta
					return
				}
				targetRef.current = posRef.current
				glideRef.current = null
				peak = falling = 0
			}
			if (reversing) peak = falling = 0
			falling = !reversing && magnitude < Math.abs(previousDelta) ? falling + 1 : 0
			peak = Math.max(peak, magnitude)
			previousDelta = delta
			wheelingRef.current = true
			targetRef.current = clamp(targetRef.current + delta / DRAG_PX, 0, last)
			if (reduceMotionRef.current) {
				posRef.current = targetRef.current
				velRef.current = 0
			}
			wake()
			if (wheelIdleRef.current) clearTimeout(wheelIdleRef.current)
			// Land early once OS momentum is clearly decaying, else on idle.
			if (peak >= 6 && falling >= 3 && magnitude <= 2 && !reduceMotionRef.current) settle()
			else wheelIdleRef.current = setTimeout(settle, WHEEL_SETTLE_MS)
		}
		stage.addEventListener("wheel", onWheel, { passive: false })
		return () => {
			stage.removeEventListener("wheel", onWheel)
			if (wheelIdleRef.current) clearTimeout(wheelIdleRef.current)
			wheelIdleRef.current = null
			wheelingRef.current = false
		}
	}, [go, last, wake])

	// ---- Drag / flick / tap ----
	const dragRef = useRef({ startX: 0, startPos: 0, lastX: 0, lastT: 0, vel: 0, moved: false, hitIndex: -1 })

	const onPointerDown = useCallback(
		(event: React.PointerEvent<HTMLDivElement>) => {
			if (event.button !== 0) return
			if (wheelIdleRef.current) clearTimeout(wheelIdleRef.current)
			wheelIdleRef.current = null
			wheelingRef.current = false
			glideRef.current = null
			draggingRef.current = true
			velRef.current = 0
			// Resolve the pressed cover now: pointer capture (below) retargets the
			// later click to the stage, so a per-card onClick would never fire.
			const hit = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-index]")
			dragRef.current = {
				startX: event.clientX,
				startPos: posRef.current,
				lastX: event.clientX,
				lastT: event.timeStamp,
				vel: 0,
				moved: false,
				hitIndex: hit ? Number(hit.dataset.index) : -1,
			}
			event.currentTarget.setPointerCapture(event.pointerId)
			wake()
		},
		[wake]
	)

	const onPointerMove = useCallback(
		(event: React.PointerEvent<HTMLDivElement>) => {
			if (!draggingRef.current) return
			const drag = dragRef.current
			const dx = event.clientX - drag.startX
			if (Math.abs(dx) > 4) drag.moved = true
			const next = clamp(drag.startPos - dx / DRAG_PX, 0, last)
			posRef.current = next
			targetRef.current = next
			const dt = event.timeStamp - drag.lastT
			if (dt > 0) {
				// Exponentially smoothed velocity (covers/s), ~45ms time constant.
				const instantaneous = ((-(event.clientX - drag.lastX) / DRAG_PX) * 1000) / dt
				const alpha = 1 - Math.exp(-dt / 45)
				drag.vel += (instantaneous - drag.vel) * alpha
				drag.lastX = event.clientX
				drag.lastT = event.timeStamp
			}
			wake()
		},
		[last, wake]
	)

	const endDrag = useCallback(
		(event: React.PointerEvent<HTMLDivElement>) => {
			if (!draggingRef.current) return
			draggingRef.current = false
			const drag = dragRef.current

			if (!drag.moved) {
				// A tap: bring the pressed cover forward, or activate the front one.
				if (drag.hitIndex === centerRef.current) activate(drag.hitIndex)
				else if (drag.hitIndex >= 0) go(drag.hitIndex)
				else go(Math.round(posRef.current))
				return
			}

			// A finger that paused before lifting is not a flick.
			const recent = event.type !== "pointercancel" && event.timeStamp - drag.lastT < 90
			const velocity = recent ? clamp(drag.vel, -14, 14) : 0
			velRef.current = velocity
			go(flickTarget(posRef.current, velocity, last))
		},
		[activate, go, last]
	)

	const registerRef = useCallback((index: number, el: HTMLDivElement | null) => {
		if (cardRefs.current[index] === el) return
		cardRefs.current[index] = el
		// Another element took this slot (item added, removed or re-sorted): it
		// starts hidden, so what we knew about the previous one is void.
		delete shownRef.current[index]
	}, [])

	// Runs after every commit, once the refs above are up to date.
	useLayoutEffect(() => apply(posRef.current))

	// ---- Scrubber: click or drag along it to jump ----
	const scrubbingRef = useRef(false)
	const scrubTo = useCallback(
		(clientX: number, el: HTMLElement) => {
			const rect = el.getBoundingClientRect()
			if (rect.width === 0) return
			go(Math.round(clamp((clientX - rect.left) / rect.width, 0, 1) * last))
		},
		[go, last]
	)

	const item = items[center]
	const loadFrom = center - loadSpan
	const loadTo = center + loadSpan
	const cssVars = { "--cf-aspect": String(aspectRatio), ...style } as CSSProperties

	return (
		<div
			ref={rootRef}
			className={className ? `cf ${className}` : "cf"}
			data-cf-theme={theme}
			data-reflection={reflection ? undefined : "off"}
			style={cssVars}
		>
			<div
				className="cf-stage"
				ref={stageRef}
				tabIndex={0}
				role="listbox"
				aria-orientation="horizontal"
				aria-label={ariaLabel}
				aria-activedescendant={item ? `${uid}card-${center}` : undefined}
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={endDrag}
				onPointerCancel={endDrag}
			>
				<div className="cf-track" role="presentation">
					{items.map((entry, index) => (
						<Card
							key={entry.id}
							item={entry}
							index={index}
							domId={`${uid}card-${index}`}
							selected={index === center}
							load={index >= loadFrom && index <= loadTo}
							reflection={reflection}
							registerRef={registerRef}
						/>
					))}
				</div>
			</div>

			<div className="cf-meta" ref={metaRef}>
				<div className="cf-title" title={item?.title}>
					{item?.title ?? ""}
				</div>
				<div className="cf-subtitle" title={item?.subtitle}>
					{item?.subtitle ?? "\u00a0"}
				</div>
			</div>

			<div className="cf-bar">
				{toolbarStart}
				<button
					type="button"
					className="cf-btn"
					onClick={() => go(Math.round(targetRef.current) - 1, true)}
					disabled={center <= 0}
					aria-label={`Previous ${noun}`}
				>
					<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
						<path d="m14 6-6 6 6 6" />
					</svg>
				</button>
				<div
					className="cf-scrubber"
					role="slider"
					tabIndex={0}
					aria-label={`${capitalize(noun)} position`}
					aria-valuemin={1}
					aria-valuemax={count}
					aria-valuenow={center + 1}
					aria-valuetext={`${center + 1} of ${count}${hasMore ? "+" : ""}: ${item?.title ?? ""}`}
					onPointerDown={(event) => {
						if (event.button !== 0) return
						scrubbingRef.current = true
						event.currentTarget.setPointerCapture(event.pointerId)
						scrubTo(event.clientX, event.currentTarget)
					}}
					onPointerMove={(event) => {
						if (scrubbingRef.current) scrubTo(event.clientX, event.currentTarget)
					}}
					onPointerUp={() => (scrubbingRef.current = false)}
					onPointerCancel={() => (scrubbingRef.current = false)}
				>
					<div className="cf-scrubber-track" />
					<div className="cf-scrubber-thumb" ref={thumbRef} />
				</div>
				<button
					type="button"
					className="cf-btn"
					onClick={() => go(Math.round(targetRef.current) + 1, true)}
					disabled={center >= last}
					aria-label={`Next ${noun}`}
				>
					<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
						<path d="m10 6 6 6-6 6" />
					</svg>
				</button>
				{item?.details?.length ? <button
					type="button"
					className={showInfo ? "cf-btn cf-btn-on" : "cf-btn"}
					onClick={() => setShowInfo((open) => !open)}
					aria-pressed={showInfo}
					aria-label={`${capitalize(noun)} details`}
				>
					<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
						<circle cx="12" cy="12" r="9" />
						<path d="M12 11v5m0-9v.4" />
					</svg>
				</button> : null}
				{toolbarEnd}
			</div>

			{showInfo && item?.details?.length ? (
				<dl className="cf-info">
					{item.details.map((detail) =>
						detail.value == null || detail.value === "" ? null : (
							<div className="cf-detail" key={detail.label}>
								<dt>{detail.label}</dt>
								<dd>{detail.value}</dd>
							</div>
						)
					)}
				</dl>
			) : null}

			<div className="cf-live" aria-live="polite">
				{item ? `${item.title}${item.subtitle ? `, ${item.subtitle}` : ""}` : ""}
			</div>
		</div>
	)
}

function capitalize(word: string): string {
	return word.charAt(0).toUpperCase() + word.slice(1)
}

type CardProps = {
	item: CoverFlowItem
	index: number
	domId: string
	selected: boolean
	load: boolean
	reflection: boolean
	registerRef: (index: number, el: HTMLDivElement | null) => void
}

const Card = memo(function Card({ item, index, domId, selected, load, reflection, registerRef }: CardProps) {
	// Try `image`, then each fallback. Failures are remembered per URL, so an
	// expired or blocked link degrades to the next source, never a broken icon.
	const [failed, setFailed] = useState<string[]>([])
	const src = load
		? [item.image, ...(item.fallbacks ?? [])].find((url): url is string => Boolean(url) && !failed.includes(url!))
		: undefined

	const art = src ? (
		<img
			className="cf-art"
			src={src}
			alt=""
			draggable={false}
			decoding="async"
			onError={() => setFailed((list) => (list.includes(src) ? list : [...list, src]))}
		/>
	) : (
		<div className="cf-art cf-art-empty" style={item.color ? { background: item.color } : undefined}>
			<span style={item.color ? { color: "#fff" } : undefined}>{item.title}</span>
		</div>
	)

	return (
		<div
			className="cf-card"
			id={domId}
			role="option"
			aria-selected={selected}
			aria-label={`${item.title}${item.subtitle ? `, ${item.subtitle}` : ""}`}
			data-index={index}
			ref={(el) => registerRef(index, el)}
		>
			<div className="cf-face">{art}</div>
			{reflection ? (
				<div className="cf-reflection" aria-hidden="true">
					{art}
				</div>
			) : null}
		</div>
	)
})
