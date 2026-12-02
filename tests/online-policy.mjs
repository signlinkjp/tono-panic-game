import assert from 'node:assert/strict';
import { allowed, idOK, codeOK, newCode, rosterOK, inputOK, pairFor, FREE_STAGES, STAGES } from '../js/net/policy.js';

/* ---------------------------------------------------------------- FREE / PRO */
let cases = 0;
for (const mode of ['local', 'qr', 'quick', 'room', 'other']) {
  for (const stage of ['morning-dojo', 'noon-temple', 'night-castle', 'bad']) {
    for (const n of [0, 1, 2, 3, 4, 5]) {
      for (const pro of [false, true]) {
        const valid = STAGES.includes(stage) && n >= 1 && n <= 4;
        const free = FREE_STAGES.includes(stage);
        const expected =
          valid && (
            mode === 'local' ? (free || pro) :
            mode === 'qr' ? (free && n === 2) :
            mode === 'quick' ? (pro && n === 2) :
            mode === 'room' ? (pro && n >= 2) :
            false);
        assert.equal(allowed(mode, stage, n, pro), expected, `${mode}/${stage}/${n}/pro=${pro}`);
        cases++;
      }
    }
  }
}
/* Explicitly the line the product asks for. */
assert.equal(allowed('local', 'morning-dojo', 4, false), true, 'free local 4P');
assert.equal(allowed('local', 'noon-temple', 1, false), true, 'free local 1P');
assert.equal(allowed('local', 'night-castle', 1, false), false, 'night is PRO');
assert.equal(allowed('local', 'night-castle', 4, true), true, 'PRO night');
assert.equal(allowed('qr', 'noon-temple', 2, false), true, 'free QR');
assert.equal(allowed('qr', 'night-castle', 2, true), false, 'QR stays free stages');
assert.equal(allowed('qr', 'noon-temple', 3, true), false, 'QR is 2 players');
assert.equal(allowed('quick', 'morning-dojo', 2, true), true, 'PRO quick');
assert.equal(allowed('quick', 'morning-dojo', 2, false), false, 'quick is PRO');
assert.equal(allowed('room', 'morning-dojo', 4, true), true, 'PRO room 4');
assert.equal(allowed('room', 'morning-dojo', 4, false), false, 'room is PRO');
assert.equal(allowed('room', 'morning-dojo', 1, true), false, 'room needs 2+');

/* ---------------------------------------------------------------- ids / codes */
const ids = ['a', 'b', 'c', 'd'].map((x) => x.repeat(24));
assert(idOK(ids[0]));
assert(!idOK('bad'));
assert(!idOK('A'.repeat(24)), 'upper-case hex is not an id');
assert(codeOK('abc234'));
assert(!codeOK('ABC234'), 'codes are lower-case');
assert(!codeOK('abc23'), 'codes are 6 characters');
assert(!codeOK('abc01i'), 'ambiguous characters are excluded');
for (let i = 0; i < 200; i++) assert(codeOK(newCode()), 'newCode must produce a joinable code');
assert(rosterOK(ids.slice(0, 2), 2));
assert(!rosterOK(ids, 2));
assert(!rosterOK([ids[0], ids[0]], 2));
assert(!rosterOK([ids[0]], 4));

/* ---------------------------------------------------------------- input / pairing */
assert.deepEqual(pairFor(ids, ids[3]), ids.slice(2));
assert.deepEqual(pairFor(ids, ids[0]), ids.slice(0, 2));
assert.equal(pairFor(['bad'], 'bad'), null);
assert(inputOK({ seq: 1, action: 'hold', value: false }, 2));
assert(inputOK({ seq: 2, action: 'tap', value: 1 }, 2));
assert(!inputOK({ seq: 2, action: 'tap', value: 2 }, 2));
assert(!inputOK({ seq: -1, action: 'hold', value: true }, 2));
assert(!inputOK({ seq: 1.5, action: 'hold', value: true }, 2));

console.log('PASS policy cases=' + cases + ' plus codes/roster/input/pair validation');
