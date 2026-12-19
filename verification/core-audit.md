# Independent audit — deterministic core (Grimoire route checker)

Auditor: `core-auditor` (subagent). Scope: `src/core/*`, plus core↔game-source fidelity and core↔UI contract. Read-only on app source/tests for the audit; temporary scripts live in `.analysis/audit/`.

Audit target: workspace state at ~2026-12-19 15:02–15:12 (+08:00). The tree was being edited concurrently while I audited. A snapshot of the code I first read frozen is in `.analysis/audit/snapshot/`; final checks were re-run against the current tree (after the HC/SCP fix, auto-resolve message change, new ASSUMPTIONS bullet, and 60th test). Key hashes at final check:

```
20dfd452f2b94e191df4b8ffcd3c475bc49bcda5  src/core/simulator.ts   (changed during audit: HC/SCP fix + messages)
ac0cd4c16ba016ead9aed85d685951332c4f0401  src/core/constants.ts   (unchanged)
ecc7cd7fa98002b06baadaa8406b773c2906ae59  src/core/formulas.ts    (unchanged)
d48db63d6bdc9ffafd58aedc788b3e0713437b03  src/core/rng.ts         (unchanged)
ea50c259ba79f66e9f4494c778fcc2c2358c5fce  tests/core.test.mjs
```

`npm test`: **60/60 pass** (current tree). `npm test` at snapshot: 59/59.

## Method (independent of the existing test suite)

I wrote an oracle that loads the **actual game source** (`cookieclicker-src/minigameGrimoire.js`, the embedded seedrandom line from `main.js:793`, and the Golden-cookie `initFunc` RNG draws copied from `main.js:5416–5624`) into a Node VM with minimal DOM/Game mocks (`scripts`: `.analysis/audit/game-oracle.mjs`). Casts run the real `M.castSpell`, spell `win`/`fail`, GFD `setTimeout` callback, `M.computeMagicM` and `M.logic` (per-frame magic logic), instead of the checker's reimplementation. Differential drivers:

| Script | Coverage | Result on current tree |
|---|---|---|
| `diff-fthof.mjs` | 69,120 FtHoF cases: 9 seeds × rows 0–39 × 4 auras × 3 DI × n 0–3 × 2 seasons × 2 DF; outcome/type/magic/cast-count/draw-stream vs real `M.castSpell` | **0 mismatches** (run before the final cosmetic edits; rng/formulas/constants and FtHoF branch unchanged; rerun stopped at lead's request) |
| `diff-gfd.mjs` | 9,600 GFD outer-cast cases: chosen spell, self-cost, empty-pool vs insufficient-magic classification, magic, cast count | **0 mismatches** (8,960 chosen-spell checks) |
| `diff-gfd-resolve.mjs` | 3,559 full GFD resolve cases (random states + targeted full-pool cases): real `M.logic` × 30 frames then timer; compared magic, max magic, cast count, onscreen sequence/source/outcome, active buffs, inner/outer choices; includes pre-casts, low magic, insufficient inner magic, RA/ST/SE refunds, 0 towers, high tower levels, all auras/seasons/DI/DF/n | **0 mismatches** after HC/SCP fix |
| `diff-timing.mjs` | 1,500 random routes / 12,575 actions mixing tower changes (valid, same-count, >metamax), all 9 direct casts, GFD cast/resolve/skip, multiple/same-frame pending GFDs, clicks; per-action frame, magic, max magic, towers, cast count, pending, onscreen, final onscreen sequence and buff flags vs real `M.logic`/`M.castSpell` | **0 mismatches** |
| `draw-count` check | Real game RNG draws per FtHoF cast vs modeled draw count: 28,800 cases (incl. valentines, Christmas) | **0 mismatches**; Christmas consumes the same draws as no-season |

These cover the hard deterministic mechanics far beyond the 60 unit tests. The remaining findings below are things the differentials deliberately do **not** cover (action-shape validation, click-selector expressiveness) or spec/assumption notes.

## Findings (prioritized)

### 1. MEDIUM — Click selector cannot target a specific spawned non-useful outcome (`ClickOutcomeFilter` lumps all non-useful cookies)

**Where:** `src/core/types.ts:46–51` (`ClickOutcomeFilter = 'any' | 'click frenzy' | 'building special' | 'blood frenzy' | 'other'`), `src/core/simulator.ts:1000–1018` (`handleClickOnscreen`), UI selector `src/ui/app.ts` (outcome filter options). `'other'` matches `cookie.usefulKind === null` and then only `order: 'oldest' | 'newest'` disambiguates.

**Impact:** For a spawned cookie with a non-useful outcome, the route cannot say *which* non-useful cookie to click. Non-useful outcomes are not equivalent: `frenzy`/`clot`/`cursed finger`/`cookie storm` grant an active buff (matters for Stretch Time), whereas `lucky`/`ruin`/`blab`/`free sugar lump`/`cookie storm drop` do not; and any click removes the cookie from `n` (matters for later FtHoF fail chance). When a desired non-useful cookie is not the oldest or newest match, the route is inexpressible. With ≥3 same-type "Other" cookies, the middle ones can never be selected.

**Concrete repro (current build):**
```js
// seed qyhjm, startingCastCount 191, 530 towers L1 (100 magic), SI+RB, 1 starting golden "Other"
// GFD picks FtHoF; direct FtHoF spawns golden Frenzy (older); GFD inner FtHoF spawns golden Lucky (newer).
const base = { seed:'qyhjm', startingCastCount:191, towerLevel:1, metamax:530,
  initialTowerCount:530, initialMagic:null, expected:{cf:0,bs:0,ef:0},
  diBuff:'none', otherActiveBuffs:false, dragonflightActive:false,
  startingCookies:[{type:'golden', outcome:'other'}] };
const pre = [{type:'change-auras',auras:'si_rb'},{type:'cast',spell:'gfd'},
             {type:'cast',spell:'fthof'},{type:'gfd-resolve'}];
```
Observed:
- `click {cookieType:'golden', outcomeFilter:'other', order:'oldest'}` → removes the **starting Other**; onscreen `[FtHoF Frenzy, GFD FtHoF Lucky]`, `activeBuffs: []`.
- `... order:'newest'` → removes the **Lucky**; onscreen `[Starting Other, FtHoF Frenzy]`, `activeBuffs: []`.
- `oldest` then `oldest` → gains `Frenzy` active, but only by consuming the starting cookie (onscreen `[GFD Lucky]`).
- There is no filter that matches the Frenzy cookie (`'frenzy'` is rejected as invalid click params by `validFilters`).

So "click the spawned Frenzy cookie to make ST resolve, while leaving the starting Other + the newer Lucky onscreen (for `n`)" cannot be written. The UI now *documents* the lump (`Other / non-useful matches any non-useful cookie…`), so this appears to be a known limitation, but it conflicts with the prompt's "click onscreen golden/wrath cookie [which one]". The user's "CF/BS/EF/Other only" decision was explicitly about **starting** onscreen cookies, not spawned ones.

**Suggested fix:** Extend `ClickOutcomeFilter` (and UI) to accept exact spawned outcomes (`frenzy`, `lucky`, `clot`, `ruin`, `cursed finger`, `blab`, `free sugar lump`, `cookie storm`, `cookie storm drop`), keeping `'other'` as a shorthand; or add a cookie-index selector. Low-risk to implement; `handleClickOnscreen` default branch already compares `cookie.outcome === filter` and the onscreen model already carries exact outcomes.

### 2. LOW/MEDIUM — Unknown/invalid action objects crash instead of producing a FAILING problem; the "Unknown spell" validation is unreachable

**Where:** `src/core/simulator.ts:1203` calls `actionLabel(action)` before dispatch; `src/core/labels.ts:91–94` dereferences `SPELLS[action.spell].name`; the guard intended to report bad spells is `src/core/simulator.ts:780–783` (`performCastAction`), which is never reached.

**Repro (current build):**
```js
simulateRoute(validConfig, [{ type: 'cast', spell: 'bogus' }]) // TypeError: Cannot read properties of undefined (reading 'name')
simulateRoute(validConfig, [null])                            // TypeError: Cannot read properties of null (reading 'type')
```
Other malformed actions (unknown `type`, bad click params, fractional tower count, unknown season/aura) are handled and reported cleanly; only `cast` (and null/non-object route entries) throw.

**Impact:** The UI only builds valid actions, so this is not reachable from the shipped UI. It is a real bug in the public core API and makes the explicit `Unknown spell` guard dead code. Any future route import/persistence/JSON loading would hit it. Not covered by tests.

**Suggested fix:** Make `actionLabel` defensive (e.g., fall back to `Cast <spell>` when `SPELLS[action.spell]` is undefined) and/or validate `action`/spell before labeling; add tests for unknown spell and malformed action.

### 3. LOW/INFO — `BuildingsOwned >= 10` assumption is weaker than the game's building-special outcome condition

**Where:** `ASSUMPTIONS` (`src/core/simulator.ts:103`), `formulas.ts:139–141` (roll is consumed when `BuildingsOwned >= 10`), vs `main.js:5749–5754` (clicking a forced `building special` only grants BS if some single building type has `amount >= 10`; otherwise `choice='frenzy'`). Also `main.js:5759` gives a wrath BS a 30% chance of `building debuff` (Building Burden) — overridden by the user decision that starting wrath BS is useful BS.

**Impact:** The FtHoF *RNG draw* is correct for total `BuildingsOwned >= 10`, and the user explicitly decided a BS outcome always yields a useful BS buff, so the current behavior is per-spec. But the wording "BuildingsOwned >= 10 is assumed" alone does not guarantee the game would actually grant BS (e.g. 10 building types with 1 each). Worth wording the assumption as "at least one building type with ≥10 owned (and BuildingsOwned ≥ 10)" so the simplification is explicit.

### 4. LOW/INFO — GFD due-frame resolution ordering relative to the 5-frame tick is a convention not spelled out in ASSUMPTIONS

**Where:** `src/core/simulator.ts:891–919` (`tickFrame` runs the tick's `computeMagicM`/clamp/refill first, then `resolveDueGfds`). Note every action frame is a multiple of 5 (start 0; tower targets are multiples of 5; GFD due = cast frame + 30), so **every GFD due frame coincides with a max-magic tick**. If a pending GFD is due on the same frame a tower count drop is applied, the clamp happens *before* the inner cast in the checker.

**Example (current build):** seed `qyhjm`, cast 0, 530 towers L1, SI+RB; GFD picks FtHoF (self-cost 7, locked inner cost 31); tower changes 530→531→532→533→534→535 (frames 5,10,15,20,25) then →12 (frame 25→30). At frame 30 the tick clamps magic 93.05→17, then the inner FtHoF (cost 31) cannot cast and refunds 7: final magic **24 / max 17**, no cookie. If the timer fired *before* the frame-30 tick, magic would still be ~93, the inner FtHoF would succeed and spawn a cookie, and final magic would be 17.

This ordering is self-consistent with the model "state at frame f is after frame f's magic logic" (actions at frame 0 are post-tick; 30 frames later = post-frame-30 tick), and tests bake it in. Recommendation: state explicitly in `ASSUMPTIONS` that a GFD due at frame X resolves **after** frame X's magic logic/tick, and confirm with the user if in doubt — this choice can flip an inner cast when a tower reduction clamps magic below the locked half-cost.

### 5. LOW — "1–4 frames at non-tick" tower-change path is unreachable for any route

Because routes start at frame 0 and every time advance lands on a multiple of 5 (tower target ticks, GFD due = cast+30 where cast frames are multiples of 5), the non-tick branch in `handleChangeTowers` (`src/core/simulator.ts:964–967`) and the UI hint "5 frames at a tick, 1–4 at a non-tick" never trigger. Not a bug (branch is harmless and matches the spec's formula), but it may mislead users/tests; all real tower changes wait exactly 5 frames (or 0 if unchanged).

### 6. LOW — cosmetic comment inaccuracies

- `src/core/constants.ts:173`: "fully trained dragon (dragonLevel 25…)" — `Game.dragonLevels.length` is 25 entries with final index **24** (`Game.dragonLevel=Game.dragonLevels.length-1`), and RB→SI contribution requires `dragonLevel >= 20+4 = 24` (`main.js:15210`). The assumption is still satisfied; only the comment number is off by one (it is 25 if 1-based).
- `src/core/constants.ts:44–47`: "SPELL_ORDER … order used to assign spell ids" — ids are assigned in `M.spells` insertion order, which is also `SPELL_ORDER`; fine in practice.

### 7. FIXED DURING AUDIT — HC/SCP did not remove the opposite buff

Found via `diff-gfd-resolve`: 25/3,559 cases differed in `activeBuffs` because a successful Haggler's Charm / Summon Crafty Pixies must kill the opposite buff (`main.js` HC win/fail kill `Haggler's misery`/`Haggler's luck`; SCP win/fail kill `Nasty goblins`/`Crafty pixies`), and the snapshot simulator only added the new one. No route outcome was affected (Stretch Time only tests "any active buff"; a kill always adds a replacement), but the reported final active-buff list was wrong (UI displays it). The lead has since fixed this in `simulator.ts` (current lines ~655–676 delete the opposite); my rerun of `diff-gfd-resolve` = **0 mismatches** and `diff-timing` = **0 mismatches**, and the ASSUMPTIONS text now mentions it.

## Verified correct (evidence)

- **RNG port exact:** `rng.ts` matches the embedded seedrandom line from `main.js:793` on sampled seeds (exact bit-for-bit draws), and 69,120 real-game FtHoF casts produced identical outcomes/type/magic/cast count and identical draw-stream prefixes; modeled draw count (success 8/9/10 with valentines/storm-drop, fail 7/8 with valentines) matched 28,800 real casts; Christmas = no-season (0 differences). No `rng.ts`/`formulas.ts`/`constants.ts` changes occurred during the audit.
- **FtHoF fail chance/order:** base 0.15 → adept ×0.1 → inept ×5 → aura ×(1+0.1·SI) → FtHoF `+0.15·n`; `Math.random() < 1−failChance`; no roll for GFD; `noWrath`/`wrath` force flags suppress the elder-wrath random draws; valentines adds exactly one draw before x/y; `BuildingsOwned>=10` roll consumed; `cookie storm drop` sizeMult draw; DF removes CF before choices. All matched the real `M.castSpell`.
- **GFD mechanics:** pool order `[CBG, FtHoF, ST, SE, HC, SCP, RA, DI]`, eligibility `magic − selfCost >= cost·0.5`, half-cost lock at cast (unfloored), self-cost refund on inner insufficient magic / −1 (`RA`, `ST` no buffs, `SE` success), no refund on skip, `failChanceMax 0.5` floor for inner casts, resolve-time cast count/aura/season/DI/DF/n, same-frame multiple pendings resolved in cast order, inner casts passthrough. Verified against real `M.castSpell`/timer/`M.logic`.
- **Timing/magic:** strict next-tick tower wait (5 frames at a tick, 0 if unchanged), count applied immediately but `magicM` only at `T%5==0`, clamp then refill, per-frame regen formula, overflow after GFD refunds retained until next logic frame, due-frame auto-resolve during tower waits, GFD resolve waiting to oldest due, skip clearing only still-pending, pending-at-end allowed. Verified per action on 1,500 random routes / 12,575 steps against real `M.logic`.
- **Start validation:** seed required; cast count, tower level, metamax, initial tower count (0..metamax, default metamax), initial magic (0..max, default full), expected per-type integers, DI enum, starting-cookie type/outcome legality (golden CF/BS/Other; wrath CF/EF/BS/Other; wrath BS treated as useful BS), zero towers allowed. Invalid start returns FAILING with start problems and no steps.
- **Clicks / expected / reporting:** useful counted only on click, duplicates count, per-type mismatch → FAILING; `other` grants no useful/active buff; `blood frenzy` from FtHoF backfire counts EF; `otherActiveBuffs` and `Dragonflight` and DI state all feed ST/DF/fail chance correctly; all detected action problems are listed with 1-based action indices and simulation continues best-effort; pending GFDs at route end allowed; empty route works only with zero expected.
- **Auras/seasons:** only none/RB/SI/SI+RB are legal; fully trained dragon gives SI 1, RB 0.1, SI+RB 1.1 (cost ×0.90/×0.99/×0.89; fail ×1.10/×1.01/×1.11); verified against the source's `Game.auraMult` logic and real casts; valentines shifts RNG only at the golden-cookie init texture draw.
- **Examples & tests:** all 8 examples produce documented status/counts; `npm test` 60/60; prior e2e log 16/16 (not rerun by me).

## Residual notes / not covered

- I did not audit the UI beyond the core contract and click-selector gap; the lead reports UI/a11y fixes after my snapshot.
- `diff-fthof` was not rerun after the last cosmetic edits per lead's request; its inputs (`rng.ts`, `formulas.ts`, `constants.ts`) and the FtHoF branch are unchanged from the run that produced 69,120/0.
- Not modeled by design (matches user decisions): natural golden spawns/expiry, cookie storm drops, lump refills, Grandmapocalypse/wrinklers, building counts/sacrifices, season expiry, buff expiry, actual duration changes from ST, CpS/cookies.
- Ambiguity worth user confirmation: due-frame-vs-tick ordering (Finding 4); exact click targeting (Finding 1); and whether `BuildingsOwned≥10` should imply a ≥10 building for BS (Finding 3).

## Artifacts

- `.analysis/audit/game-oracle.mjs` — loads real `cookieclicker-src` game code + embedded seedrandom into a VM (real `M.castSpell`, spell win/fail, GFD timer, `M.logic`, `M.computeMagicM`; SE free-skip emulation; mock golden shimmer init using source's draw order).
- `.analysis/audit/diff-fthof.mjs`, `diff-gfd.mjs`, `diff-gfd-resolve.mjs`, `diff-timing.mjs` — differential drivers.
- `.analysis/audit/verify-rng.mjs` — RNG vs embedded seedrandom.
- `.analysis/audit/snapshot/` — frozen files I first audited; `.analysis/audit/test-output*.txt` — test runs.
- `.analysis/audit/seedrandom-game.js` — extracted seedrandom line.
