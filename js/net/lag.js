/**
 * NIN×2 — lag fairness maths, kept pure so it can be unit-tested.
 *
 * The host runs the match and a guest's input arrives one network round trip
 * late. Two places used to feel that delay:
 *
 *   (a) the guest's own ninja only moved when the next 6 Hz snapshot came back;
 *   (b) `openEyes()` caught a guest whose "let go" was still in flight.
 *
 * (a) is solved by letting the guest move its own ninja locally and by
 *     reconciling against the host only when the two drift apart. The helpers
 *     below are the pure part of that: one predicted step, and the rule for
 *     when a host position wins over the local guess.
 *
 * (b) is a short grace window after the warden opens his eyes. A remote player
 *     who was still `held` is not caught at once; a `hold:false` that arrives
 *     inside the window means the release was already on its way, so he ducks
 *     instead of being caught. The window is at least 260 ms and grows with the
 *     measured round trip (one-way + margins), capped at 520 ms. Local and
 *     single-device play never sees a grace: `remote` is false there, so the
 *     old instant judgement is untouched.
 */

/** Smallest grace: covers a typical 20–60 ms game network with room to spare. */
export const WAKE_GRACE_MIN_MS = 260;
/** Largest grace: beyond this the warden has visibly turned and a mercy catch looks wrong. */
export const WAKE_GRACE_MAX_MS = 520;
/** Headroom on top of the one-way trip for jitter and the host's frame. */
export const WAKE_GRACE_MARGIN_MS = 90;
/** Used until the first ping/pong measurement arrives. */
export const WAKE_GRACE_DEFAULT_MS = 300;

/** Grace after the eyes open, from a measured round trip in ms (null = not measured yet). */
export function wakeGraceMs(rtt) {
  if (typeof rtt !== 'number' || !Number.isFinite(rtt) || rtt < 0) return WAKE_GRACE_DEFAULT_MS;
  const grace = rtt / 2 + WAKE_GRACE_MARGIN_MS;
  return Math.round(Math.min(WAKE_GRACE_MAX_MS, Math.max(WAKE_GRACE_MIN_MS, grace)));
}

/**
 * What `openEyes()` does with one ninja.
 *   'ignore' already out / already hiding
 *   'hide'   not moving: freeze and duck, exactly as before
 *   'wait'   remote and still held: hold the judgement for the grace window
 *   'catch'  local, or a remote player when there is no window: caught now
 */
export function wakeAction({ dead = false, hidden = false, held = false, remote = false, graceMs = 0 } = {}) {
  if (dead) return 'ignore';
  if (hidden) return 'ignore';
  if (!held) return 'hide';
  if (remote && Number.isFinite(graceMs) && graceMs > 0) return 'wait';
  return 'catch';
}

/**
 * What happens to a deferred ninja when the window is looked at again.
 *   'safe'  he let go (or ducked, or is out) inside the window
 *   'wait'  still holding and the window has not run out
 *   'catch' still holding when the window ran out
 */
export function settleWakeGrace({ dead = false, hidden = false, held = false, expired = false } = {}) {
  if (dead || hidden || !held) return 'safe';
  return expired ? 'catch' : 'wait';
}

/** One frame of the guest's own walk (`p` is progress 0..1 along the route). */
export function predictedStep({ p, dt, speed, carrying = false } = {}) {
  if (!Number.isFinite(p)) return 0;
  if (!Number.isFinite(dt) || !Number.isFinite(speed) || dt <= 0 || speed <= 0) return p;
  const step = speed * Math.min(dt, 0.1);
  return Math.min(1, Math.max(0, carrying ? p - step : p + step));
}

/**
 * The guest keeps its own position while the guess and the host agree; it takes
 * the host's position when they have drifted further apart than `snapTolerance`.
 */
export function reconcileP(hostP, localP, snapTolerance = 0.25) {
  if (!Number.isFinite(hostP)) return Number.isFinite(localP) ? localP : 0;
  if (!Number.isFinite(localP)) return hostP;
  return Math.abs(hostP - localP) >= snapTolerance ? hostP : localP;
}

/** Smooth a round-trip sample for the grace size (first sample wins outright). */
export function smoothedRtt(prev, sample) {
  if (typeof sample !== 'number' || !Number.isFinite(sample) || sample < 0) return prev;
  if (typeof prev !== 'number' || !Number.isFinite(prev)) return Math.round(sample);
  return Math.round(prev * 0.7 + sample * 0.3);
}

/**
 * True when a snapshot from the host already reflects the guest's latest hold
 * input. Until it does, the guest keeps its local guess for `held`/pose.
 */
export function holdConfirmed(ack, holdSeq) {
  if (!Number.isSafeInteger(holdSeq) || holdSeq < 0) return true;
  return Number.isSafeInteger(ack) && ack >= holdSeq;
}
