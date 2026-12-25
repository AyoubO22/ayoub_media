/**
 * Pure motion math for the Cover Flow. No DOM, no React: everything here is
 * unit-tested in `test/motion.test.ts`, so tune it there first.
 *
 * Units: "position" is measured in covers. 0 is the first item, 1 the second,
 * and 3.4 means 40% of the way from the fourth cover to the fifth.
 */

/** Smoothstep rotation (0..1) as a cover enters or leaves the front slot. */
export function coverTurn(offset: number): number {
	const x = Math.min(1, Math.abs(offset))
	return Math.sign(offset) * x * x * (3 - 2 * x)
}

/**
 * One step of an exact, critically damped spring. Because it is the closed-form
 * solution rather than a numeric integrator, a 60Hz and a 120Hz display land on
 * the same curve: one arrow press glides for the same time on both.
 *
 * `frequency` is the natural angular frequency (rad/s). Higher is snappier.
 */
export function springStep(
	position: number,
	velocity: number,
	target: number,
	dt: number,
	frequency: number
): [number, number] {
	const displacement = position - target
	const c = velocity + frequency * displacement
	const decay = Math.exp(-frequency * dt)
	return [target + (displacement + c * dt) * decay, (velocity - frequency * c * dt) * decay]
}

/**
 * Keep the current velocity when heading for a new target, but never so much
 * that a critically damped spring would overshoot (|v| <= frequency * distance),
 * and never velocity pointing away from it.
 */
export function landingVelocity(position: number, target: number, velocity: number, frequency: number): number {
	const distance = target - position
	if (distance === 0 || velocity * distance <= 0) return 0
	return Math.sign(distance) * Math.min(Math.abs(velocity), frequency * Math.abs(distance))
}

/** Where a released drag should come to rest: project the flick, then snap. */
export function flickTarget(position: number, velocity: number, last: number): number {
	const projection = Math.max(-2.5, Math.min(2.5, velocity * 0.18))
	return Math.max(0, Math.min(last, Math.round(position + projection)))
}

/**
 * How far a cover has turned (0 = facing you, 1 = fully in the side stack) at
 * a given offset from the centre. Mostly linear so a continuous swipe moves at
 * an even speed, eased only at the joins. `travelTurn(x) + travelTurn(1 - x)`
 * is always 1, which is what keeps the seam between the two front covers closed.
 */
export function travelTurn(offset: number): number {
	const t = Math.min(1, Math.abs(offset))
	const ramp = 0.12
	const edge = Math.min(t, 1 - t)
	const u = (edge < ramp ? (edge * edge) / (2 * ramp) : edge - ramp / 2) / (1 - ramp)
	return Math.sign(offset) * (t <= 0.5 ? u : 1 - u)
}

/**
 * Trackpad wheel events already carry the OS's own momentum, so when they stop
 * we pick the destination once and let the running spring carry on to it,
 * raising its stiffness for a fast approach rather than zeroing the velocity.
 */
export function wheelLanding(raw: number, position: number, velocity: number, last: number) {
	const bias = Math.max(-0.14, Math.min(0.14, velocity * 0.055))
	const to = Math.max(0, Math.min(last, Math.round(raw + bias)))
	const remaining = to - position
	// A critically damped spring cannot cross its destination if v/d <= w.
	const frequency = Math.max(10, Math.min(24, remaining ? velocity / remaining : 10))
	const speed = velocity * remaining > 0 ? landingVelocity(position, to, velocity, frequency) : velocity
	return { to, speed, frequency }
}
