# Tilt Session-Peak as OG — Design

**Status:** brainstormed w/ Jordan 2026-10-20. Ready to plan.
**Repo:** BrewDash/glasshaus.

## Problem

GlassHaus computes ABV / attenuation / progress from the **Brewfather OG**
(`input_number.batch_og`, surfaced to the runner as `t.og`). The Tilt is the
real measurement, and its live gravity routinely **drifts above the
hand-entered Brewfather OG** (fresh-unit calibration, OG typed low, Tilt Pro
4-decimal vs the 3-decimal helper). When current SG > OG, attenuation/ABV go
**negative** (`(og - sg) / (og - 1)` < 0) and the card shows garbage like
−0.1% ABV. Live case 2026-10-20: tank 1 Purple reads 1.0520, OG set 1.0517 →
ABV −0.04 → displays −0.1.

Jordan's rule: **the Tilt is truth above all.** OG must follow the Tilt, not a
Brewfather number that disagrees with the probe.

## Why the existing 8h-max is NOT the answer

`gravity8hMaxSg` (runner `roll8hMax`, `gravWindow` ≈ 8h rolling) is the
settling-proof reference for **drop-from-peak / actively-fermenting** only.
It is an 8-HOUR window: three days into fermentation it has slid down to ≈
current gravity, so using it as OG would make a half-attenuated beer read ~0%
attenuated. We need an **all-time (per-batch session) peak**, which does not
exist today.

## Design

### A. Session-peak gravity in the runner (new persisted per-batch state)

Track, per tank, the **highest live Tilt gravity observed since the current
batch was assigned** — `sessionPeakSg`. This mirrors the existing
`stableSinceMs` per-batch pattern exactly:

- **Storage:** a new HA helper `input_number.tank_N_session_peak_sg` (one per
  tank, N = 1..3), declared in `glasshaus_runstate.yaml` alongside the other
  per-tank helpers. Range/step chosen for 4-decimal SG (min 0.990, max 1.200,
  step 0.0001). Persisting to HA survives container redeploy AND HA reboot
  (in-memory alone dies on both — same rationale as `stableSinceMs`).
- **Hydration:** on first sight of a batch this process, seed `sessionPeakSg`
  from `input_number.tank_N_session_peak_sg` **only when `sameBatch`** (stored
  `state_batchkey` === current batchKey). Different/absent batch → start null
  (fresh), exactly like `hydratedStableMs`.
- **Update (per live tick only):** `sessionPeakSg = max(prevPeak ?? -inf,
  liveGravity)`. Update ONLY on a **live** reading (`!gravityHeld`), never on a
  held last-good value — a repeated held value must not inflate the peak (same
  guard `roll8hMax` already uses for the 8h window).
- **Reset on batch change:** when `batchKey` changes, `sessionPeakSg` resets to
  null and re-seeds from the (stale→ignored) helper, i.e. starts fresh for the
  new batch. No cross-batch bleed.
- **Gravity-suspect guard:** do NOT fold a physically-implausible reading into
  the peak. Reuse the existing `gravitySuspect` notion (SG < 0.995, or apparent
  attenuation > 100.5%): if the live reading is suspect, skip the peak update
  this tick. This directly mitigates the "one bad HIGH spike becomes a sticky
  OG" caveat Jordan was warned about — a spike below water or above 100.5%
  attenuation can't poison OG. (A plausible-but-high spike, e.g. Tilt lifted
  into dense trub reading 1.090, is still accepted; that residual risk is
  accepted per Jordan's "Tilt above all" ruling.)
- **Persist each tick:** write the current `sessionPeakSg` back to the HA helper
  in the same best-effort block that writes the other per-tank state.

### B. `computeDerived` uses an effective OG (pure, the core math change)

Add `sessionPeakSg` to the `computeDerived` input `t`. Compute:

```
effectiveOg =
    sessionPeakSg                       // Tilt session peak wins, ALWAYS
    ?? gravity (live)                    // no peak yet (fresh batch): seed from live gravity
    ?? null                             // no Tilt data at all
```

Brewfather `t.og` is **no longer used** for the gravity math. It MAY still be
returned for display/back-compat, but attenuation/progress/hasBatch key off
`effectiveOg`.

Rewire the existing call sites to `effectiveOg`:
- `calcAttenuation(effectiveOg, gravity)` — peak ≥ gravity by construction, so
  attenuation is **never negative**. (When seeding from live gravity on a fresh
  batch, og === sg → attenuation 0, not negative.)
- `calcProgress(effectiveOg, gravity, fg)`.
- `hasBatch = effectiveOg != null` (was `og != null`). A tank with a live Tilt
  is a real batch even if Brewfather OG was never entered — gravity alerts now
  gate on having a real gravity, not on a Brewfather field. **Borrowed-tilt
  invariant preserved:** a tank with NO batch assigned has no live gravity of
  its own → `effectiveOg` null → alerts stay silent, same as today.

Leave unchanged (not OG-based): velocity/ETA (delta-based), `dropFromPeakPts` /
`activelyFermenting` (already use the 8h peak — keep using it; session peak is
for OG only), `nearFg` / stability / conditioning (use `fg`), temp excursion
(controller safety, fires without a batch).

### C. Expose the Tilt OG

Return `effectiveOg` (name: `observedOg`) in the derived object so the UI can
display the Tilt-derived OG instead of the Brewfather number. Also keep
returning `og` (Brewfather) for reference. The runner already spreads the
derived object into `sensor.tank_N_derived` attributes.

## Schema facts / constraints

- `input_number.batch_og` (3-decimal, step 0.001) becomes **cosmetic** — it no
  longer drives the math. NOT removed (may still be displayed; removing it is
  out of scope).
- New helper `input_number.tank_N_session_peak_sg` must be registered in HA
  before the runner writes it (same "reload glasshaus_runstate.yaml" step the
  other helpers need; a write to an unregistered helper logs and is best-effort,
  never crashes the tick).
- No Brewfather API change. No app/TypeScript UI change required for the fix
  (UI already reads `sensor.tank_N_derived`); surfacing `observedOg` in the card
  is a nice-to-have, not required for correct ABV.

## Out of scope

- Removing/retiring `input_number.batch_og`.
- Changing drop-from-peak to use the session peak (8h peak stays correct there).
- Back-filling a session peak for the CURRENT in-flight batch 161 from history —
  the peak will establish itself from the next live tick forward (seeds from the
  current live gravity 1.0520, which IS ≈ the true OG for this just-pitched
  batch, so tank 1 is correct immediately).

## Testing

`programs/derived.test.mjs` (pure, existing `ok()` harness):
- peak wins: `sessionPeakSg` 1.080, `og` 1.050, gravity 1.040 → attenuation off
  1.080 (50%), NOT off 1.050.
- negative-ABV impossible: gravity 1.0520, `og` 1.0517, `sessionPeakSg` 1.0520 →
  attenuation ≥ 0 (0%), never negative.
- fresh batch, no peak: `sessionPeakSg` null, gravity 1.050 → effectiveOg seeds
  from live → attenuation 0, not negative; progress uses 1.050.
- no Tilt at all: gravity null, `sessionPeakSg` null, og null → attenuation null,
  no crash, no false alerts (unchanged).
- borrowed-tilt WITHOUT own batch stays silent (effectiveOg null when the tank
  has no live gravity of its own).
- `observedOg` exposed and equals effectiveOg.
- UPDATE existing attenuation/progress assertions that assumed Brewfather-og
  semantics to the new effectiveOg truth (behavior change, per TDD).

`programs/runner.test.mjs` (pure units where runner logic is factored):
- session-peak update: live tick raises peak to max(prev, gravity).
- held tick does NOT raise the peak.
- suspect reading (SG < 0.995) does NOT raise the peak.
- batch change resets the peak (no cross-batch bleed).
- hydration: sameBatch seeds from helper; different batch starts fresh.
  (If the peak logic isn't independently unit-testable in runner.mjs as-is,
  extract a small pure `updateSessionPeak(prev, gravity, {held, suspect})`
  helper — mirrors `updateStableClock` — and test that.)

## Rollout

1. Register the new HA helper(s) (`glasshaus_runstate.yaml`) → reload.
2. Rebuild/redeploy the `Glasshaus-programs` container.
3. Verify tank 1 (batch 161, Purple): `sensor.tank_1_derived` attenuation ≥ 0,
   `observedOg` ≈ 1.0520, ABV no longer negative.
4. Commit + push the repo with the `homeassistantbanjo` token (NOT the active
   wcbrusaders gh token — 403). Deploy ≠ version control.
