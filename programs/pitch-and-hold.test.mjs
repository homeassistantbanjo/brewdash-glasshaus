// Regressions (2026-12-02):
//  1) "DAY 0.7 at pitch" — Brewfather stores fermentationStartDate as MIDNIGHT (date only),
//     so day-count started ~17h early. Real pitch = first gravity point VM logged for the batch.
//  2) Unassigning a Tilt from a batch blanked its gravity (and every metric off it) and must
//     not raise a bogus TILT SIGNAL LOST for a tank that simply has no Tilt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePitchedAt, computeDerived } from './derived.mjs';
import { parseNewestSample, parseEarliestTs } from './metrics.mjs';

const MID = Date.parse('2026-11-23T05:00:00Z');            // Nov 23 00:00 ET (BF date-only)

test('pitch time = first VM reading when it lands within 48h after the BF start date', () => {
  const first = MID + 16.7 * 3600e3;                         // 9:42pm ET
  assert.equal(resolvePitchedAt(MID, first), first);
});
test('pitch time falls back to BF date when VM first-seen is missing or implausible', () => {
  assert.equal(resolvePitchedAt(MID, null), MID);
  assert.equal(resolvePitchedAt(MID, MID - 3 * 86400e3), MID);  // before start (old tank reuse)
  assert.equal(resolvePitchedAt(MID, MID + 5 * 86400e3), MID);  // days later (Tilt added late)
  assert.equal(resolvePitchedAt(null, MID), null);
});

test('no Tilt assigned + held last gravity → metrics populated, NO signal_lost', () => {
  const r = computeDerived({ gravity: 1.014, og: 1.047, expectedFg: 1.013, gravityAgeMin: 900,
    liveGravityAgeMin: null, gravityHeld: true, tiltAssigned: false }, Date.now());
  assert.equal(r.attenuationPct, 70.2);
  assert.equal(r.gravity, 1.014);
  assert.ok(!r.alerts.some((a) => a.key === 'signal_lost'));
});
test('Tilt assigned but dropped out → still warns signal lost (holding)', () => {
  const r = computeDerived({ gravity: 1.014, og: 1.047, expectedFg: 1.013, gravityAgeMin: 900,
    liveGravityAgeMin: 900, gravityHeld: true, tiltAssigned: true }, Date.now());
  assert.ok(r.alerts.some((a) => a.key === 'signal_lost'));
});

test('parseNewestSample picks the series with the newest sample (status label splits series)', () => {
  const last = { data: { result: [
    { metric: { status: 'Fermenting' }, value: [1, '1.0200'] },
    { metric: { status: 'Conditioning' }, value: [1, '1.0141'] } ] } };
  const tlast = { data: { result: [
    { metric: { status: 'Fermenting' }, value: [1, '1796000000'] },
    { metric: { status: 'Conditioning' }, value: [1, '1796239584'] } ] } };
  const r = parseNewestSample(last, tlast, 1796239584 * 1000 + 60e3);
  assert.equal(r.sg, 1.0141);
  assert.ok(Math.abs(r.ageMin - 1) < 1e-9);
});
test('parseEarliestTs returns min tfirst across series in ms, null on empty', () => {
  assert.equal(parseEarliestTs({ data: { result: [
    { value: [1, '1795629851.4'] }, { value: [1, '1795574540.5'] } ] } }), 1795574540500);
  assert.equal(parseEarliestTs({ data: { result: [] } }), null);
  assert.equal(parseEarliestTs(null), null);
});

// 2026-12-02 tank_2: pitched at 77°F, setpoint 52. Probe (against the jacket) hit 51 in an hour;
// the beer core follows ~1°F/h. Tilt 64.4 vs probe 50.5 = 14°F gap → false ASSIGNMENT SUSPECT.
// Beer moving TOWARD the setpoint = a pull-down, not a wrong Tilt.
const PULL = { gravity: 1.0367, og: 1.037, expectedFg: 1.003, beerTempF: 64.4, probeTempF: 50.5, setpointF: 52 };
test('pull-down (beer converging on setpoint) → NO assignment_suspect', () => {
  const r = computeDerived({ ...PULL, beerTempTrendFPerHr: -1.1 }, Date.now());
  assert.ok(!r.alerts.some((a) => a.key === 'assignment_suspect'), JSON.stringify(r.alerts));
});
test('same gap but beer NOT moving toward setpoint → assignment_suspect still fires', () => {
  assert.ok(computeDerived({ ...PULL, beerTempTrendFPerHr: 0 }, Date.now()).alerts.some((a) => a.key === 'assignment_suspect'));
  assert.ok(computeDerived({ ...PULL, beerTempTrendFPerHr: null }, Date.now()).alerts.some((a) => a.key === 'assignment_suspect'));
});
