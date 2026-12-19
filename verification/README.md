# Verification & audits

This folder preserves the independent audits and the differential-testing oracle used while building the route checker. The shipped automated suites are in `tests/` (`npm test`, `npm run test:e2e`); the reports here are historical working documents from the build process and may refer to `.analysis/...` scratch paths that were removed afterwards.

**Later addition:** the sugar-lump magic refill action (+100 magic, capped at current max magic, at most two actual refills per route, instant, full-magic/overflow refills skipped without consuming a use) was requested after these audits and added afterwards. The oracle differentials above predate it (the refill action does not affect the RNG or spell mechanics); refill behavior is covered by dedicated cases in `tests/core.test.mjs` and `tests/e2e.mjs`.

**Later UI rework:** the Route section was rewritten after these audits as a planner-style table with cast-slot rows, live FtHoF predictions, action chips, reachability badges, and a sticky cell toolbar with Add/Modify/Delete/Swap tools. The core simulation semantics did not change. The UI audit below describes the earlier flat action-card UI and its selectors are historical; the shipped end-to-end coverage is in `tests/e2e.mjs`.

## Independent audits

- [`core-audit.md`](core-audit.md) — core simulation audit by a separate subagent. It built a **real-game oracle** that loads the actual `minigameGrimoire.js`, embedded seedrandom, spell win/fail branches, GFD timer, `M.logic` and `M.computeMagicM` from `cookieclicker-src/` into a Node VM and compared it with `simulateRoute`.
- [`ui-audit.md`](ui-audit.md) — UI/app-wrapper audit by a second subagent using headless Chromium/CDP: all actions, examples, invalidation, problem links, accessibility, responsive layout, server exposure and console cleanliness.

## Differential results (real game code vs `simulateRoute`)

| Area | Cases | Mismatches |
|---|---:|---:|
| Direct FtHoF (outcome, type, magic, cast count, draw stream) | 69,120 | 0 |
| GFD outer cast (chosen spell, cost lock, failure modes, refunds) | 9,600 | 0 |
| Full GFD resolve (real 30-frame magic logic, inner cast, buffs, onscreen, refunds) | 3,559 | 0 |
| Mixed routes / actions (tower waits, all 9 spells, GFD queue, clicks, max magic) | 1,500 routes / 12,575 steps | 0 |

These were run against the final semantics. The one real discrepancy the audit found was that Haggler's Charm and Summon Crafty Pixies must remove their opposite buff (`Haggler's luck` ↔ `Haggler's misery`, `Crafty pixies` ↔ `Nasty goblins`), which the game does in its win/fail branches; it was fixed and the GFD-resolve differential re-run to zero mismatches. The direct-FtHoF sweep was completed by the audit subagent before the final UI/robustness-only changes; the FtHoF reference vectors in `tests/core.test.mjs` cover those paths in the shipped suite.

## Re-running the oracle differentials

```bash
npm run build
node verification/oracle/diff-gfd.mjs
node verification/oracle/diff-gfd-resolve.mjs
node verification/oracle/diff-timing.mjs
node verification/oracle/diff-fthof.mjs   # heavy: 69,120 oracle cases
```

The scripts read the read-only game source from `cookieclicker-src/` and the built checker from `dist/`; they do not modify the game source. They are not part of `npm test` because they execute the game's own code and are relatively heavy.

## Audit findings and resolutions

### Core audit

- **Fixed:** Haggler's Charm / Summon Crafty Pixies did not remove the opposite buff (display/state fidelity; no route-outcome effect). Fixed; differential now 0 mismatches.
- **Fixed:** click outcome filters could not target a specific spawned non-useful outcome (e.g. a Frenzy in the middle of a list containing a starting Other and a Lucky). Filters now include every spawned outcome individually; `Other / non-useful` remains a wildcard.
- **Fixed:** malformed cast actions (e.g. `{type:'cast', spell:'bogus'}` or `null`) could throw during label generation. `executeAction` now reports malformed actions as problems and `actionLabel` is defensive; malformed actions never throw.
- **Clarified in assumptions:** `BuildingsOwned >= 10` plus at least one building type ≥ 10; GFD due-frame ordering relative to the 5-frame tick; fully-trained dragon threshold (`dragonLevel >= 24`).
- **Documented by design:** all reachable frames are multiples of 5, so tower changes at ticks wait 5 frames and GFD due frames coincide with ticks; the general 1–4 frame wait at a non-tick is retained for completeness but is unreachable from the event-driven timeline starting at frame 0.

### UI audit

- **High — fixed:** keyboard focus was dropped to `<body>` on select-driven edits, add/remove/move, example load and Check route. Focus is now restored by stable id / explicit target after re-renders, and Check moves focus to the result heading.
- **Medium — fixed:** GFD auto-resolution is now explained in the route hint and GFD-resolve note; an empty resolve after auto-resolution explains which GFD resolved automatically and at what frame. The GFD inner 50% backfire floor is now an explicit assumption and is called out in the cast note.
- **Medium — fixed:** WCAG AA contrast on placeholders, `footer-small`, and primary buttons was raised.
- **Low — fixed:** stale metamax note (now generic); assumptions disclosure has a visible chevron and persists open state; expected-count chips flag invalid values; negative initial magic is warned; blank metamax message fixed; click "Other" semantics documented; controls have action/row-specific accessible names; nested live regions removed; steps-table problem rows carry a ⚠ marker; palette is a group; result heading is focusable; example descriptions are shown under the picker; narrow 280–320px overflow (including starting-cookie chips) fixed and covered by E2E; mobile form controls are 16px; static server now allow-lists only `index.html`, `style.css` and `dist/`.
- **Not implemented (optional/low):** undo/confirm for destructive Clear/example load, `aria-describedby` wiring for every hint, per-field `aria-invalid` for start-state errors, and sticky first column for the wide action-summary table. (Route persistence and export/import were added later; see the main README.)
