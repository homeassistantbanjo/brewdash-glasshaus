# Tilt Session-Peak as OG — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make attenuation/ABV/progress use the Tilt's highest reading for the current batch as the OG, so a Brewfather OG that disagrees with the Tilt can never produce a negative ABV.

**Architecture:** A pure `updateSessionPeak` helper (in `derived.mjs`, beside `updateStableClock`) folds each live, plausible gravity into a per-batch peak. The runner keeps that peak in its per-batch state, persists it to an HA `input_number` helper (like `stableSinceMs`), and passes it into `computeDerived`, which derives `effectiveOg` from it and reports it as `observedOg`.

**Tech Stack:** Node ESM, `node --test` + the custom `ok()` harness in `derived.test.mjs`, Home Assistant REST/WS.

**Spec:** `docs/superpowers/specs/2026-10-20-tilt-session-peak-og-design.md` (approved 2026-10-25, as written: no sanity cap on the peak).

## Global Constraints

- `effectiveOg = sessionPeakSg ?? live gravity ?? null`. Brewfather `og` no longer drives attenuation, progress, or stability. It is still returned for display.
- The peak updates only from a **live** reading (`gravityLive` in the runner, i.e. fresh ≤20 min), never from a held last-good value.
- Readings outside **0.995–1.200 SG** are never folded into the peak.
- Helper: `input_number.tank_N_session_peak_sg` (N = 1..3), min **0.990**, max **1.200**, step **0.0001**, mode box. **0.990 means "no peak"** (sentinel; HA can't store null).
- Peak resets when the tank's batch changes. No cross-batch bleed.
- `8h-max` (`gravity8hMaxSg`) stays as-is for drop-from-peak / activelyFermenting. The session peak is for OG only.
- Don't remove or alter `input_number.batch_og`.
- Tests: `cd programs && node derived.test.mjs` (custom harness, must print `N passed, 0 failed`) **and** `cd programs && npm test` (node:test). Baseline: 63 harness passes, 42 node:test passes.
- Commit only touched files with explicit `git add` (never `-A`). Push with the `homeassistantbanjo` gh token, not the active wcbrusaders one.

## Rulings (deviations from the spec text, made while planning)

1. **`hasBatch` stays batch-based, not gravity-based.** The spec says `hasBatch = effectiveOg != null`, but `effectiveOg` falls back to live gravity, and a batchless tank with a Tilt color selected (Red on tank 3 today) has live gravity. That would break the spec's own "borrowed-tilt stays silent" invariant. Instead the runner passes `batchAssigned` (`batchKey !== 'none'`). `computeDerived` uses `t.batchAssigned ?? (og != null)` (fallback keeps existing tests' meaning), and computes `effectiveOg` only when a batch is assigned. Cost if wrong: a batch with a Tilt but no Brewfather batch key gets no attenuation. Today every batch has a key.
2. **Helpers are created through the HA WS API (`input_number/create`), not the package YAML.** Package install needs a hand copy onto HAOS plus an HA restart, which would interrupt live tank control. WS-created helpers take effect immediately and survive restarts. Don't also add them to `glasshaus_runstate.yaml` (a duplicate id would error on HA load); add a comment there pointing to this. Cost if wrong: helpers live in HA's UI store instead of YAML.
3. **Plausibility check is a fixed range (0.995–1.200)** instead of the spec's "reuse gravitySuspect", because `gravitySuspect`'s attenuation clause needs an OG, which is the thing being computed.

## Review Focus

1. Container restarts after a batch change but before the new batch's first live reading: it must not re-hydrate the previous batch's peak. (Task 3: batch change writes the 0.990 sentinel; seed treats <0.995 as null.)
2. Tilt drops out and the runner holds the last-good gravity: the peak must not move, and attenuation keeps computing from the existing peak. (Task 1 + Task 3 tests.)
3. Batchless tank with a Tilt color selected (tank 3 / Red): attenuation null and no gravity alerts. (Task 2 test.)
4. Implausible reading (Tilt out of the beer at 0.990, or a 1.300 glitch): not folded into the peak. (Task 1 tests.)
5. Helper missing or `unavailable` in HA (before Task 4 creates it, or a typo): the tick must not crash, and the seed returns null. (Task 3 test.)

---

### Task 1: `updateSessionPeak` pure helper

**Files:**
- Modify: `programs/derived.mjs` (add beside `updateStableClock`, ~line 255)
- Test: `programs/derived.test.mjs` (add in the `ok()` harness section, **before** the `console.log(\`${pass} passed…\`)` / `process.exit` lines ~227; code after `process.exit` never runs)

**Interfaces:**
- Produces: `export function updateSessionPeak(prevPeak: number|null, liveGravity: number|null): number|null` and `export const PEAK_MIN_SG = 0.995`, `export const PEAK_MAX_SG = 1.200`.

- [ ] **Step 1: Write the failing tests** (harness style, `ok(name, cond)`):
  - `updateSessionPeak(null, 1.0520) === 1.0520` (first reading seeds)
  - `updateSessionPeak(1.0520, 1.0480) === 1.0520` (lower reading keeps peak)
  - `updateSessionPeak(1.0480, 1.0520) === 1.0520` (higher reading raises it)
  - `updateSessionPeak(1.0520, null) === 1.0520` (no live reading / held → unchanged)
  - `updateSessionPeak(null, null) === null`
  - `updateSessionPeak(1.0520, 0.990) === 1.0520` and `updateSessionPeak(null, 0.990) === null` (Tilt out of beer)
  - `updateSessionPeak(1.0520, 1.300) === 1.0520` (glitch above 1.200)
  - `updateSessionPeak(null, 1.200) === 1.200` and `updateSessionPeak(null, 0.995) === 0.995` (bounds inclusive)
- [ ] **Step 2:** `cd programs && node derived.test.mjs` → FAIL (`updateSessionPeak` is not exported).
- [ ] **Step 3:** Implement in `derived.mjs`. Implausible or null `liveGravity` returns `prevPeak` unchanged. Otherwise `max(prevPeak ?? -Infinity, liveGravity)`.
- [ ] **Step 4:** `node derived.test.mjs` → `… passed, 0 failed`; `npm test` → 42 pass.
- [ ] **Step 5:** Commit `programs/derived.mjs programs/derived.test.mjs`: `feat(derived): updateSessionPeak — per-batch max of live plausible gravity`.

---

### Task 2: `computeDerived` uses the session peak as OG

**Files:**
- Modify: `programs/derived.mjs` `computeDerived` (~lines 61-237)
- Test: `programs/derived.test.mjs` (harness section)

**Interfaces:**
- Consumes: new input fields `t.sessionPeakSg: number|null`, `t.batchAssigned: boolean|undefined`.
- Produces: output gains `observedOg: number|null` (= `effectiveOg`). Existing `og` input stays accepted. Output keys otherwise unchanged.

- [ ] **Step 1: Write the failing tests:**
  - **Peak wins:** `{ gravity:1.040, og:1.050, sessionPeakSg:1.080, expectedFg:1.010, … }` → `attenuationPct === 50` (from 1.080, not 1.050), `observedOg === 1.080`.
  - **Never negative (the live bug):** `{ gravity:1.0520, og:1.0517, sessionPeakSg:1.0520, expectedFg:1.010 }` → `attenuationPct === 0`.
  - **Fresh batch, no peak:** `{ gravity:1.050, og:1.045, sessionPeakSg:null, expectedFg:1.010 }` → `observedOg === 1.050`, `attenuationPct === 0`, `progressToFgPct === 0`.
  - **Batchless tank with a Tilt (Review Focus 3):** `{ gravity:1.011, og:null, sessionPeakSg:1.050, batchAssigned:false, expectedFg:1.010, gravity24hDeltaPts:-0.2, gravity8hMaxSg:1.012 }` → `attenuationPct === null`, `observedOg === null`, no `approaching_terminal` / `stalled` alerts.
  - **Explicit batchAssigned with no Brewfather OG:** `{ gravity:1.030, og:null, sessionPeakSg:1.060, batchAssigned:true, expectedFg:1.010 }` → `attenuationPct === 50`.
  - **Held gravity (Review Focus 2):** `{ gravity:1.030, gravityHeld:true, og:1.060, sessionPeakSg:1.060, … }` → `attenuationPct === 50`.
- [ ] **Step 2:** `node derived.test.mjs` → the new tests FAIL. Existing tests still pass at this point.
- [ ] **Step 3:** Implement. At the top of `computeDerived`: `batchAssigned = t.batchAssigned ?? (og != null)`; `effectiveOg = batchAssigned ? (n(t.sessionPeakSg) ?? gravity ?? null) : null`. Pass `effectiveOg` to `calcAttenuation` and `calcProgress`. Set `hasBatch = batchAssigned`; `isStableNow` uses `batchAssigned` in place of `og != null`. Add `observedOg: effectiveOg` to the returned object.
- [ ] **Step 4:** Run `node derived.test.mjs`. Existing fixtures that assert attenuation/progress against `og` (at least the first fixture: "attenuation (OG1.050 SG1.020) = 60%" and "progressToFg = 75%") now fail, because they pass no `sessionPeakSg`. Fix them by adding `sessionPeakSg` equal to that fixture's `og`, which is the true peak for those scenarios. Don't change their asserted numbers. Then the run must print `… passed, 0 failed`; `npm test` → 42 pass.
- [ ] **Step 5:** Commit `programs/derived.mjs programs/derived.test.mjs`: `fix(derived): OG = Tilt session peak, never Brewfather — no negative ABV`.

---

### Task 3: Runner tracks, persists, and passes the session peak

**Files:**
- Modify: `programs/runner.mjs`: per-batch state (~671-690), the `computeDerived` call (~713-740), the persist block (~810-822).
- Modify: `ha/glasshaus_runstate.yaml`: comment only (see Ruling 2).
- Test: `programs/runner.test.mjs`

**Interfaces:**
- Consumes: `updateSessionPeak`, `PEAK_MIN_SG` from Task 1; `computeDerived` inputs `sessionPeakSg`, `batchAssigned` from Task 2.
- Produces: `export function _seedSessionPeak(helperState: string|undefined, sameBatch: boolean): number|null` in `runner.mjs`. Constant `PEAK_UNSET_SG = 0.990` (the sentinel).

- [ ] **Step 1: Write the failing tests** (node:test, `runner.test.mjs`):
  - `_seedSessionPeak('1.0520', true) === 1.052`
  - `_seedSessionPeak('1.0520', false) === null` (different batch → start fresh)
  - `_seedSessionPeak('0.99', true) === null` (sentinel = unset; Review Focus 1)
  - `_seedSessionPeak('unavailable', true) === null`, `_seedSessionPeak(undefined, true) === null`, `_seedSessionPeak('abc', true) === null` (Review Focus 5)
- [ ] **Step 2:** `cd programs && npm test` → FAIL (`_seedSessionPeak` not exported).
- [ ] **Step 3:** Implement:
  - `_seedSessionPeak`: returns the parsed number when `sameBatch` and it is finite and `>= PEAK_MIN_SG`. Otherwise `null`.
  - First-sight state (`st = { batchKey, latched, stableSinceMs }` ~line 687): add `sessionPeakSg: _seedSessionPeak(s(\`input_number.${tankId}_session_peak_sg\`), sameBatch)`. Also record `before.sessionPeakSg` alongside the existing `before` snapshot.
  - Each tick, before `computeDerived`: `st.sessionPeakSg = updateSessionPeak(st.sessionPeakSg, gravityLive ? gravity : null)`. Use the **live** `gravity`, never `dispGravity`.
  - `computeDerived({...})`: add `sessionPeakSg: st.sessionPeakSg, batchAssigned: batchKey !== 'none'`.
  - Persist block: if `!sameBatch` → `input_number.set_value` to `st.sessionPeakSg ?? PEAK_UNSET_SG` (writes the sentinel on batch change). Else if `st.sessionPeakSg !== before.sessionPeakSg && st.sessionPeakSg != null` → write it rounded to 4 decimals. Same `.catch(() => {})` best-effort style as the neighbouring writes.
  - `ha/glasshaus_runstate.yaml`: add a comment that `input_number.tank_N_session_peak_sg` (min 0.990 sentinel, max 1.200, step 0.0001) is created through the HA API, deliberately not declared here.
- [ ] **Step 4:** `npm test` → all pass (42 + 6 new); `node derived.test.mjs` → `0 failed`.
- [ ] **Step 5:** Commit `programs/runner.mjs programs/runner.test.mjs ha/glasshaus_runstate.yaml`: `feat(runner): track per-batch Tilt session peak, persist to HA, feed computeDerived`.

---

### Task 4: Create helpers, deploy, verify live, push

**Files:** none changed (ops). Uses `deploy/_programs_deploy.sh`.

- [ ] **Step 1: Create the helpers** over the HA WebSocket API. Use the `hauswatch-observer` container's `HA_URL`/`HA_TOKEN` and the dependency-free raw-WS client pattern (`/tmp/ha-ws-*.mjs`, see memory `tilt-swap-mac-keyed-entities`). For N = 1..3 send `{type:'input_number/create', name:'tank_N_session_peak_sg', min:0.99, max:1.2, step:0.0001, mode:'box', icon:'mdi:arrow-collapse-up'}`. Expected: `success: true` ×3, and `/api/states/input_number.tank_1_session_peak_sg` returns 200. (Naming it `tank_1_session_peak_sg` makes HA derive exactly that entity id. Set a friendly name afterward if desired.)
- [ ] **Step 2: Deploy** `Glasshaus-programs`: tar the repo (excluding `node_modules`, `.git`) to `/tmp/programs-src.tar.gz` on the tower (192.168.168.21), copy `deploy/_programs_deploy.sh`, run it. Expected: `DRY_RUN=false confirmed`, build OK, runner ticking, no rollback.
- [ ] **Step 3: Verify live** after ≥2 ticks (5-min tick). Read `sensor.tank_1_derived` and `sensor.tank_2_derived` attrs: `observedOg` ≈ the batch's highest live Tilt reading so far, `attenuationPct >= 0`. Check that `input_number.tank_1_session_peak_sg` and `tank_2` hold real values (not 0.99), and `tank_3` (no batch) shows `observedOg: null`. Confirm the GlassHaus card no longer shows a negative ABV.
- [ ] **Step 4: Push** `main` to `homeassistantbanjo/brewdash-glasshaus` with the homeassistantbanjo token (the spec commit `f19667b`, this plan, and Tasks 1-3).
