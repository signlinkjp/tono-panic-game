import assert from 'node:assert/strict';
import {
  WAKE_GRACE_MIN_MS, WAKE_GRACE_MAX_MS, WAKE_GRACE_DEFAULT_MS,
  wakeGraceMs, wakeAction, settleWakeGrace, predictedStep, reconcileP, smoothedRtt, holdConfirmed
} from '../js/net/lag.js';

/* ------------------------------------------------- wake grace size (RTT) */
assert.equal(wakeGraceMs(null), WAKE_GRACE_DEFAULT_MS, 'unmeasured RTT uses the default');
assert.equal(wakeGraceMs(undefined), WAKE_GRACE_DEFAULT_MS);
assert.equal(wakeGraceMs(NaN), WAKE_GRACE_DEFAULT_MS);
assert.equal(wakeGraceMs(-20), WAKE_GRACE_DEFAULT_MS);
assert.equal(wakeGraceMs(Infinity), WAKE_GRACE_DEFAULT_MS);

assert.equal(wakeGraceMs(0), WAKE_GRACE_MIN_MS, 'a same-machine trip still gets the floor');
assert.equal(wakeGraceMs(40), WAKE_GRACE_MIN_MS);
assert.equal(wakeGraceMs(300), WAKE_GRACE_MIN_MS, '300 ms RTT → one-way 150 + 90 is below the floor');
assert.equal(wakeGraceMs(600), 390, '350 ms one-way? 300+90');
assert.equal(wakeGraceMs(900), WAKE_GRACE_MAX_MS, 'long trips are capped');
assert.equal(wakeGraceMs(5000), WAKE_GRACE_MAX_MS);

let prev = 0;
for (let rtt = 0; rtt <= 2000; rtt += 25) {
  const g = wakeGraceMs(rtt);
  assert(g >= WAKE_GRACE_MIN_MS && g <= WAKE_GRACE_MAX_MS, `grace out of range at ${rtt}: ${g}`);
  assert(g >= prev, `grace must not shrink as RTT grows (${rtt}: ${g} < ${prev})`);
  prev = g;
}

/* ------------------------------------------------- what openEyes does */
const actions = [];
for (const dead of [false, true]) {
  for (const hidden of [false, true]) {
    for (const held of [false, true]) {
      for (const remote of [false, true]) {
        for (const graceMs of [0, 300]) {
          const got = wakeAction({ dead, hidden, held, remote, graceMs });
          const want = dead || hidden ? 'ignore'
            : !held ? 'hide'
              : remote && graceMs > 0 ? 'wait'
                : 'catch';
          assert.equal(got, want, `wakeAction ${JSON.stringify({ dead, hidden, held, remote, graceMs })}`);
          actions.push(got);
        }
      }
    }
  }
}
assert(actions.includes('catch') && actions.includes('wait') && actions.includes('ignore') && actions.includes('hide'));
/* The rule the brief protects: local play keeps its instant judgement. */
assert.equal(wakeAction({ held: true, remote: false, graceMs: 300 }), 'catch', 'local players are never given a grace');
assert.equal(wakeAction({ held: false, remote: true, graceMs: 300 }), 'hide', 'a released guest freezes/ducks');

/* ------------------------------------------------- settling a deferred wake */
assert.equal(settleWakeGrace({ held: false }), 'safe', 'released inside the window → safe');
assert.equal(settleWakeGrace({ held: true, hidden: false, expired: false }), 'wait');
assert.equal(settleWakeGrace({ held: true, expired: true }), 'catch');
assert.equal(settleWakeGrace({ dead: true, held: true, expired: true }), 'safe');
assert.equal(settleWakeGrace({ hidden: true, held: true, expired: true }), 'safe');

/* ------------------------------------------------- guest's own step */
const SPEED = 1 / 2.7;
let p = 0;
p = predictedStep({ p, dt: 0.05, speed: SPEED });
assert(Math.abs(p - SPEED * 0.05) < 1e-12, 'one frame of holding moves the guest at once');
p = predictedStep({ p: 0.2, dt: 0.1, speed: SPEED, carrying: true });
assert(Math.abs(p - (0.2 - SPEED * 0.1)) < 1e-12, 'carrying walks back towards the start');
assert.equal(predictedStep({ p: 0.99, dt: 0.1, speed: SPEED }), 1, 'progress stops at the target zone');
assert.equal(predictedStep({ p: 0.01, dt: 0.1, speed: SPEED, carrying: true }), 0, 'a deposit stops at the start bar');
assert.equal(predictedStep({ p: 0.5, dt: 0, speed: SPEED }), 0.5, 'no time, no move');
assert.equal(predictedStep({ p: 0.5, dt: 1, speed: SPEED }), 0.5 + SPEED * 0.1, 'a long tab stall is capped at 100 ms');
assert.equal(predictedStep({ p: 0.5, dt: 0.05, speed: 0 }), 0.5, 'no speed, no move');

/* ------------------------------------------------- prediction vs host */
assert.equal(reconcileP(0.5, 0.55), 0.55, 'a close host position does not yank the guest back');
assert.equal(reconcileP(0.5, 0.9), 0.5, 'a large drift takes the host position');
assert.equal(reconcileP(0.5, 0.24), 0.5, 'a 0.26 drift snaps back to the host');
assert.equal(reconcileP(0.5, 0.26), 0.26, 'a 0.24 drift is still allowed');
assert.equal(reconcileP(0.1, 0.4), 0.1, '0.3 drift snaps back');
assert.equal(reconcileP(NaN, 0.4), 0.4, 'an invalid host position keeps the local guess');
assert.equal(reconcileP(0.4, NaN), 0.4, 'an invalid local guess takes the host position');

/* ------------------------------------------------- input acknowledgement */
assert.equal(holdConfirmed(-1, -1), true, 'nothing sent yet: snapshots are authoritative');
assert.equal(holdConfirmed(3, 4), false, 'an older snapshot cannot undo a newer press');
assert.equal(holdConfirmed(4, 4), true, 'the snapshot that carries the press wins');
assert.equal(holdConfirmed(5, 4), true);
assert.equal(holdConfirmed(NaN, 4), false);
assert.equal(holdConfirmed(-1, 0), false, 'the very first press is not confirmed by -1');

/* ------------------------------------------------- RTT smoothing */
assert.equal(smoothedRtt(undefined, 120), 120);
assert.equal(smoothedRtt(120, NaN), 120);
assert.equal(smoothedRtt(100, 200), 130);
assert.equal(smoothedRtt(100, 400), 190);

console.log('PASS lag: grace size/action/settle, guest prediction, reconciliation, acks, RTT smoothing');
