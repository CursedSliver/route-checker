# Grimoire Route Checker

A small, dependency-free web app that validates a **Cookie Clicker Grimoire route** against a game seed and starting cast count. AI-generated.

Given a start state (seed, all-time cast count, tower level, metamax, initial towers/magic, starting onscreen cookies, DI/other active buffs, expected useful buffs) and an ordered sequence of actions (casts, GFD resolves/skips, waits, sugar-lump magic refills, cookie clicks, tower-count/auras/season changes), it simulates the route frame by frame and answers:

- **WORKING** — the route can be performed as stated and yields exactly the expected useful buffs (CF, BS, EF).
- **FAILING** — the route cannot be completed as stated (or yields the wrong useful buffs). Every detected problem is listed with its action number, plus expected-vs-actual buffs, the final state, an action summary and a simulation trace.

Built with **TypeScript and vanilla DOM/CSS only** — no UI framework and no runtime dependencies. The deterministic model is ported from the shipped Cookie Clicker **v2.058** source in `cookieclicker-src/` and cross-checked against the **FtHoF Planner v6.1** guide and planner.

Explanatory hints are not shown inline: hover over a labelled field, button or section title to see its tooltip. Hold **Shift** to hide all tooltips. Inside the Modify-current-actions popover, hover tooltips are replaced by a round **?** button that opens the selected action's help.

![Working example result with the route table, sticky cell toolbar and result panel](screenshots/working-result.png)

> More verification screenshots are in `screenshots/`.

---

## Quick start

```bash
# Node 22+ recommended (the E2E harness uses Node's built-in WebSocket).
npm install          # installs only TypeScript (dev dependency)
npm run build        # tsc -> dist/
npm run serve        # http://127.0.0.1:5173/
# or simply: npm run dev   (build + serve)
```

`dist/` is prebuilt in this workspace, so `npm run serve` works immediately without installing anything. ES modules need HTTP(S), so use the local server rather than opening `index.html` from `file://` (a fallback message explains this if opened from `file://` or if `dist/` is missing). The dev server only exposes `index.html`, `style.css` and `dist/`.

### Tests

```bash
npm test             # build + 75 core tests (node:test) against source/planner vectors
npm run test:e2e     # build + headless-Chrome end-to-end UI suite (self-contained)
npm run check        # type-check only
```

`npm run test:e2e` starts its own static server and launches a headless Chromium over CDP. It looks for Chromium in `CHROME_PATH`, the Playwright browser cache, and the standard Chrome/Chromium app locations. It exercises the real DOM: the planner table and live predictions, sticky cell toolbar, Add/Modify bubbles, armable delete/swap tools, reachability problems, cast-last rules, starting cookies, failing routes, GRC2 export/import, reload persistence, responsive layout with an open toolbar and console cleanliness. Screenshots produced by the suite are written to `.analysis/shots/` (ignored).

---

## Using the app

### 1. Start state

| Field | Meaning |
|---|---|
| **Seed** | Game seed (usually 5 lowercase letters). The spell RNG is `seedrandom(seed + "/" + spellsCastTotal)`. Any non-empty string is accepted verbatim. |
| **Starting cast count** | The **all-time** `spellsCastTotal` before the first action — this is what seeds the RNG and what the FtHoF guide calls the all-time spell number. |
| **Tower level** | Wizard tower level (routing tables typically use 1–10; the formula accepts any level ≥ 1). |
| **Metamax** | Highest affordable wizard tower count (right) and its max magic (left). The two halves update each other for the current tower level. Any tower count above the metamax fails the route. |
| **Initial towers (optional)** | Right: leave blank to start at metamax; otherwise start mid-bar at 0…metamax. Left: the max magic of that tower count. Requesting a max magic above the metamax clamps the tower count to the metamax. |
| **Initial magic** | Leave blank for full magic at the initial tower count/level. Otherwise a fraction/number up to the max. |
| **Expected useful buffs** | **CF** (Click Frenzy) and **EF** (Elder Frenzy) are checkboxes (checked = expect it at least once) because they do not stack with themselves; **BS** (Building Special) is a count because it stacks. The total is CF present + BS count + EF present. A useful buff counts only when it is actually granted by clicking a golden/wrath cookie. Pre-existing active buffs do not count, while starting onscreen cookies do count when clicked. |
| **Diminish Ineptitude buff** | `None`, `Magic adept` (DI success — ×0.1 backfire chance) or `Magic inept` (DI backfire — ×5 backfire chance). |
| **Any other active buffs at start** | Makes Stretch Time non-refunding (it only fizzles with zero active buffs). Non-useful buffs are otherwise not named or duration-tracked. |
| **Dragonflight buff active at start** | Removes Click Frenzy from subsequent FtHoF outcome pools and counts as an active buff for Stretch Time. |
| **Onscreen cookies at start** | A list of starting golden/wrath cookies, each with an outcome. Every onscreen cookie adds +15% to FtHoF's backfire chance. Golden outcomes: CF / BS / Other. Wrath outcomes: EF / BS / CF / Other. A starting wrath BS is treated as the useful BS buff, not the 30% Building Burden. "Other" gives no useful buff and no relevant active buff. |

On a fresh load with no stored data every Start-state text/number input is blank and the route table is hidden until a seed is entered. Placeholders are short gray hints (one word, except the split inputs use `max magic` / `tower count`). The route always starts at **frame 0** with no season and no auras; use route actions to change them. Starting buffs are not expiry-tracked (see *Timing & semantics*).

### 2. Route

The Route section is a planner-style table that appears whenever the seed is non-empty (a fresh load starts blank, so the table is hidden until then). Each row is one planner slot for the all-time cast count shown in the short left cell. Below the cast count, the left cell shows the compact prediction `<no season> / <any season other than Christmas> / G!<GFD outcome>` using shorthands (F, L, CF, BS, EF, CS, CSD, SWEET, CUF, CLOT, RUIN, BLAB) and the GFD spell shorthand prefixed with `G!` (e.g. `CF / CS / G!ST`). A second, smaller line under it shows the first RNG draw after seedrandom to 8 decimal places (the roll that decides FtHoF backfire / GFD spell selection). It does not show magic/tower state; that state is shown by the fixed Start action and the embedded chips described below. The top row starts at the Start state's cast count; each row is one cast-count slot after it.

An empty right cell shows live **Default** and **Valentine's** FtHoF predictions for that row and highlights the season currently in effect. A cell containing actions shows those actions as colored chips in execution order; every action chip starts with its route action index (e.g. `1. Cast Force the Hand of Fate`). The first row starts with a fixed `0. Start` chip showing the standard form `magic / max magic`; it cannot be moved, edited or deleted. Whenever an action changes magic or max magic (except refill magic), the chip embeds a small standard-form state chip; change-towers actions always show it. Actions have their live outcomes after an arrow. A row is a planner slot: a successful incrementing cast moves the next row to the next cast count. Rows below a slot that never advanced are marked **Not reached** in the right cell; their predictions remain visible, and **Check route** reports any actions in those rows as unreachable.

Click a right cell to open the sticky toolbar at the bottom of the viewport. Its tools are:

- **Add action** — opens a bubble popover. Clicking a bubble adds that action with default parameters to the selected cell. Non-cast actions are inserted before an existing cast so a cast always remains last. The popover stays open for adding several actions; a cast bubble is disabled when the cell already has a cast.
- **Modify current actions** — opens the selected cell's actions in order. Selecting one opens its parameter editor; clicking an action chip directly in the cell also opens that action's editor. The round **?** to the right of the popover header opens the selected action's help text; there are no hover tooltips inside this popover.
- **Delete / swap with left / swap with right** — icon tools that arm themselves; the next action clicked in the selected cell is deleted or swapped with its immediate neighbor. A swap that would put a cast before another action is blocked. Each tool disarms after one operation.
- **Close** — closes the toolbar. Clicking outside the toolbar closes only an open Add/Modify tooltip; the toolbar itself stays open. Escape closes an open tooltip or disarms a tool.

The bottommost right cell adds one new row beneath it when its background is clicked (and selects that cell). Clicking an action chip does not add a row. **Remove last row** sits at the bottom of the route section, is disabled at one row, and selects the new last row if the removed row was selected. Toolbar selection and open tooltips are not restored after a reload.

Casts always occupy the last position in a cell because they increment the all-time cast count. Follow-up actions after a cast — clicking the spawned cookie, GFD resolve/skip, a refill, or the next cast — belong in the next row. A cast consumes one frame by default (check **0-frames** in its editor to make it instant); clicks, GFD skip, refills and season/aura changes are instant, and a Wait action advances an explicit number of frames. Superhuman action ordering is allowed.

| Action | Behavior |
|---|---|
| **Cast spell** | Any of the 9 Grimoire spells: Conjure Baked Goods, Force the Hand of Fate, Stretch Time, Spontaneous Edifice, Haggler's Charm, Summon Crafty Pixies, Gambler's Fever Dream, Resurrect Abomination, Diminish Ineptitude. Cost/backfire chance use the magic max, auras and DI state at this frame. Takes **1 frame** by default; check **0-frames** to cast instantly. |
| **GFD resolve** | Waits until the oldest unresolved GFD is due (cast frame + 30) and resolves **strictly that one** GFD. Other GFDs due in the same frame stay pending. Pending GFDs also auto-resolve when time advances to their due frame (e.g. during a tower wait or Wait action), so an explicit resolve after that fails as an empty resolve. Fails if nothing is pending. |
| **Wait** | Advances an explicit whole number of frames (≥ 0). Magic regenerates each frame, max magic updates every 5 frames, and pending GFDs resolve when due. |
| **GFD skip** | Clears all still-pending GFD resolves (the save/reload skip). Cast counts and magic already spent on those GFD casts remain spent; no refunds. Harmless no-op when nothing is pending. |
| **Refill magic (+100, sugar lump)** | Instant (no frames): adds +100 magic, capped at the current max magic. Up to **two** refills that actually apply are allowed per route (normal + caramelized lump; infinite lump supply assumed). As in the game, if magic is already at/above max (including a temporary GFD-refund overflow), the refill does nothing and does not consume a refill; a third actual refill fails the route. |
| **Click onscreen cookie** | Clicks the oldest matching onscreen cookie (default any golden/wrath cookie, oldest first). Filters include any, CF/BS/EF, each spawned non-useful outcome individually (Frenzy, Lucky, Cookie Storm, Cookie Storm Drop, Blab, Free Sugar Lump, Clot, Ruin, Cursed Finger), and a wildcard "Other / non-useful". Check **Spawned in-route?** to ignore starting cookies and only search cookies spawned during the route. Fails if no cookie matches. Clicking consumes the cookie and reduces the onscreen count. |
| **Change tower count** | Split input labeled **Max magic / Tower count** (the two halves update each other). With **Auto** checked (default for new actions) the stored count is ignored and the lowest whole tower count (≥ 1, ≤ metamax) whose max magic can hold the magic at that point is used. Sets the tower count and waits for the next 5-frame max-magic update strictly after the current frame (5 frames at a tick, 1–4 at a non-tick; no time passes if the count is unchanged). Magic clamps to the new maximum. Exceeding metamax fails. |
| **Change season** | No season/Christmas or Valentine's Day. Instant and free. |
| **Change dragon auras** | No aura, Reality Bending, Supreme Intellect, or Supreme Intellect + Reality Bending (two slots, no duplicate non-none aura). Instant and free. |

#### Save, export and import

- **Export code** (bottom of the route section) copies a compact `GRC2.…` code to the clipboard. The code captures the start state, the complete row-and-action route and whether a Check route result was being shown. If browser clipboard access is blocked, a small dialog shows the code for manual copying. Old `GRC1` flat-route codes are no longer accepted; this UI rework intentionally changed the stored route shape.
- **Import code** opens a small prompt for an exported code. Importing replaces the current start state, route and result with the exact state captured when Export code was pressed; invalid codes are rejected without changing anything. Press Enter (or Ctrl/Cmd+Enter) in the prompt's code box (or click **Import route**) to confirm.
- **Automatic persistence**: the current state (and whether a result was showing) is saved to `localStorage` on every edit and restored on reload, including the result (which is recomputed on load rather than stored in full). Opening the app with a stored route and result brings both back; editing after a reload updates the saved state immediately.

### 3. Results

- **Status banner**: WORKING or FAILING with a plain-language reason.
- **Problems**: every detected problem, in order, with the action index and a link that scrolls to and focuses the action chip. Action chips with problems are highlighted. A performable route with the wrong useful buffs is FAILING (reported as an expected-vs-actual mismatch).
- **Useful buffs table**: expected vs actual per buff and total, with match marks. CF and EF are shown as **YES**/**NO** (present or absent); BS keeps its count. The total counts CF/EF presence plus the BS count.
- **Final state**: frame (with seconds), final magic / max (with a `(refilled N time(s))` note when sugar-lump refills were used), onscreen cookies (only when any exist), pending GFD resolves (only when any exist) and active buffs. Tower count, all-time casts, season and auras stats are no longer shown.
- **Action summary**: per-action frames, magic, max magic, towers, casts, onscreen and pending counts (problem rows carry a ⚠ marker). Unchanged values are shown once instead of as an `x → x` arrow. Collapsed by default.
- **Simulation trace**: every event with `frame N`, `row N` and detail (RNG rolls vs thresholds, GFD choices, refunds, click effects, tower updates, problems), plus a right-side state summary `<magic> / <max magic>, <n>GCs, <n> pending`. Collapsed by default, including on failure.

### Examples

The Examples picker has been removed from the UI. The ten example routes remain defined in `src/core/examples.ts` and are asserted by the core test suite, but they are no longer loadable from the page.

---

## Timing & semantics

These are the decisions that pin down the prompt's ambiguous parts. They are implemented in `src/core/simulator.ts`; the in-app *Model & assumptions* disclosure is hidden.

### Event-driven timeline

- The route starts at **frame 0**, where the initial max magic has already been computed for the initial tower count/level.
- Clicks, GFD skip, sugar-lump refills and season/aura changes are **instant** at the current frame. A direct cast consumes **1 frame** by default (0 frames when its `zeroFrames` checkbox is on). A `wait` action consumes an explicit number of frames.
- Time also advances for:
  1. **Tower-count changes**: set the tower count immediately and wait for the next 5-frame max-magic update **strictly after** the current frame. At frame 0, 5, 10, … that is 5 frames; at a non-tick frame it is 1–4. (A change to the current count consumes no time.) Max magic is recomputed at the tick and magic clamps to it; magic regenerates each elapsed frame with the game formula.
  2. **GFD resolves**: a GFD cast at frame F is due at F+30. Pending GFDs **auto-resolve at their due frame** whenever time advances to/past it, in cast order. A `GFD resolve` action waits to the oldest pending due frame and resolves strictly that GFD; other GFDs due in the same frame remain pending. `GFD skip` only clears resolves that are still pending (not yet due).
- **Sugar-lump refills** are click actions, not waits: each one adds +100 magic capped at the current max and consumes no frames. At most two refills that actually apply are allowed per route; infinite lumps are assumed. The game's `if (magic < magicM)` guard is honored: at full magic or during a refund overflow the refill is skipped without consuming a use, and a third actual refill is a route failure.
- After a GFD refund, magic is not clamped until the next logic frame (the game's "funny frame"/overflow window), so a same-frame cast can use the temporary overflow.
- GFD resolutions happen after the due frame's magic logic (including any max-magic update/clamp on that frame), before any actions at that frame.

### RNG

- `Math.seedrandom(seed + "/" + spellsCastTotal)` using an exact port of the seedrandom implementation embedded at `cookieclicker-src/main.js:793` (`src/core/rng.ts`).
- The **all-time** cast count seeds the RNG. Only non-passthrough casts that do not return `-1` increment it. GFD increments once at cast; its inner spell is `passthrough` and does not increment; GFD skip keeps the increment.
- Exact draw order is mirrored from the source:
  - FtHoF: failure roll → golden-cookie init (Valentine's texture draw only if in Valentine's, then x, y) → storm/blab, building-special (`BuildingsOwned >= 10` and a building type ≥ 10 assumed), cookie-storm-drop override, free-sugar-lump, `choose`, optional `sizeMult`.
  - Backfire: failure roll → init draws → cursed-finger/EF, free-sugar-lump, blab override, `choose`.
  - GFD: no failure roll; the first draw picks the inner spell from the eligible pool.
- Valentine's adds exactly one extra RNG draw (texture) before x/y; it matters at FtHoF cast time and at GFD-inner FtHoF resolve time. No season and Christmas share the same stream.
- The static FtHoF tables in `tests/core.test.mjs` reproduce the guide/planner reference rows for seeds `abcde` and `pickl` (default, Valentine's, no aura, `n=1`, Magic adept), the GFD worked examples (`zqvqx`, `qyhjm`, `abcde`, `apkqs`), and a GFD offset 2×BS route (`apkqs`).

### Magic, spells and GFD

- Max magic: `floor(4 + towers^0.6 + ln((towers + 10*(level-1))/15 + 1) * 15)` using `max(towers,1)` and `max(level,1)`.
- Spell cost: `floor((costMin + costPercent * magicM) * (1 - 0.1 * auraMult(SI)))`.
- Per-frame regen: `max(0.002, sqrt(magic / max(magicM, 100))) * 0.002`, capped at max magic.
- Backfire chance: `0.15 × DI × (1 + 0.1 × auraMult(SI))`, plus `0.15 × n` onscreen cookies for FtHoF only. Every onscreen golden **or wrath** cookie counts; GFD's inner spell has a floor of 50% (`max(failChance, 0.5)`).
- GFD pool at cast: non-GFD spells in `M.spells` order `[CBG, FtHoF, ST, SE, HC, SCP, RA, DI]` where `magic - selfCost >= getSpellCost(spell) * 0.5`. `selfCost` and the chosen spell's half-cost (`0.5 × full cost`, not floored) are locked at cast. The inner spell resolves at resolve-time cast count/onscreen/DI/aura/season/Dragonflight.
- GFD refunds its own self-cost (unclamped until the next logic frame) if the inner spell cannot be cast (insufficient magic) or returns `-1`.
- A direct GFD with no eligible spells is a route failure; direct casts with insufficient magic are route failures and leave state unchanged.

### Auras, seasons, buffs and refund assumptions

- Auras: two slots, no duplicate non-none; fully trained dragon assumed. `auraMult(SI)` = 0 (none), 0.1 (RB only), 1 (SI), 1.1 (SI+RB). Cost ×1/0.99/0.90/0.89; base backfire ×1/1.01/1.10/1.11.
- **Grandmapocalypse OFF**: RA cannot spawn or pop a wrinkler, so direct RA always returns `-1` (free no-op; no cast count, no magic) and GFD-selected RA always refunds the GFD cost.
- **SE**: success is treated as the free skip reachable by temporarily owning 400+ of every building (bought back before max magic updates, so tower count is unchanged) → returns `-1`. SE backfire resolves normally (costs magic, increments count, destroys a building).
- **ST**: returns `-1` iff zero buffs are active at cast/resolve; otherwise resolves normally (costs magic, increments count; durations not tracked).
- Active buffs never expire for this checker (user decision: no expiry tracking). Active buffs are the starting DI buff, the "other active buffs" flag, starting Dragonflight, and buffs gained from clicks/spells (CBG backfire → Clot, Haggler/Pixies win/fail buffs, DI → Magic adept/inept, clicked CF/BS/EF/Frenzy/Cookie Storm/Clot/Cursed Finger). DI success removes Magic inept; DI backfire removes Magic adept.
- **BuildingsOwned ≥ 10** and at least one building type ≥ 10 assumed, so the FtHoF building-special roll is always consumed and a BS outcome yields a useful BS buff (the game would otherwise fall back to Frenzy; the 30% wrath Building Burden branch is not modeled). Building counts are otherwise not modeled.
- Useful buffs are exactly CF, BS and EF; only clicks grant them. A spawned-but-unclicked cookie does not count. Starting "Other" cookies grant neither a useful buff nor an active buff.
- No natural golden-cookie spawns, no golden-cookie expiry and no Cookie Storm-buff drops are modeled; cookies stay onscreen until clicked or the route ends. Aura-switch costs, building sacrifices, cookies/CpS, sugar lumps and other game systems are ignored.

### What "starting cast count" means

The prompt says "starting cast count". The game seeds with **all-time** `M.spellsCastTotal` (the per-ascension `M.spellsCast` resets on ascend and is not used by the RNG). The UI labels this clearly and the start state summary shows it.

### Why the prompt's "5-frame" and "30-frame" notes matter

Tower-count changes always wait for a real 5-frame tick, so a GFD can auto-resolve while a tower-change wait is in progress (there is a test for this). With default one-frame casts and explicit Wait actions, routes can reach non-tick frames, so tower changes can wait 1–4 frames there; at a tick (including frame 0) they wait 5 frames. GFDs resolve at cast frame + 30 regardless of how many actions share the cast frame, so GFD offset / multiple pending resolves work as in the guide, with an explicit resolve action picking strictly the oldest GFD.

---

## Model assumptions (full list)

The complete, authoritative list lives in `ASSUMPTIONS` in `src/core/simulator.ts`. The in-app **Model & assumptions** disclosure is hidden. Highlights:

- Cookie Clicker **v2.058**, 30 logic frames per second.
- Waiting is explicit through the Wait action; the only sugar-lump mechanic is the explicit refill action (infinite lumps assumed, at most two actual refills per route); natural spawns, cookie expiry, storm drops, building counts (beyond ≥10), aura-switch costs and cookies/CpS ignored.
- Starting onscreen cookies' outcomes are specified by the user; starting "Other" gives no buff; spawned non-useful outcomes grant their actual buff for ST purposes, and spawned outcomes can be targeted individually by the click filter.
- Sugar-lump refills: +100 capped at current max magic; instant; at most two actual refills per route; full/overflow refills are skipped no-ops that consume no refill; a third actual refill fails.
- Pending GFDs at route end are allowed and reported; GFD skip with nothing pending is a no-op; GFD resolve with nothing pending fails.
- All detected problems are listed; a performable route with a buff mismatch is FAILING.
- Tower counts may be 0…metamax; at 0 towers the game formula uses `max(towers,1) = 1` for magic max. The split max-magic/tower-count inverse picks the lowest whole tower count (≥ 1) whose max magic reaches the request; a request above metamax clamps to metamax, and an unreachable fractional/sub-1 request uses the lowest achievable max magic above it. When the tower level changes, every split input tries to keep max magic constant, then falls back to the rules above.

---

## Project structure

```
index.html               Single page; loads ./dist/main.js and ./style.css
style.css                Minimal hand-written CSS (responsive, accessible focus states)
src/
  main.ts                Entry point (imports the UI)
  core/
    constants.ts         Spell defs/order, aura configs, outcomes, buff labels
    rng.ts               Exact seedrandom port (ARC4) from main.js:793
    formulas.ts          Magic/cost/fail-chance/refill, FtHoF outcome draws, GFD pool
    simulator.ts         Event-driven route simulator, validation, trace, assumptions
    types.ts             Shared types for start config, actions, trace/result
    labels.ts            Human-readable action/problem labels
    examples.ts          Ten verified example routes (not exposed in the UI)
    index.ts             Public core re-exports
  ui/
    app.ts               Vanilla-DOM state, rendering, event delegation, result views, localStorage + export/import codecs
scripts/serve.mjs        Tiny zero-dependency static server
tests/
  core.test.mjs          75 node:test cases (RNG vectors, formulas, state machine, UI-facing semantics)
  e2e.mjs                Headless-Chrome CDP suite for the real UI
verification/            Independent audit reports + real-game oracle differential scripts
  README.md              Audit summary, differential results, resolutions, how to re-run
  core-audit.md          Core audit report
  ui-audit.md            UI/app-wrapper audit report
  oracle/                game-oracle.mjs + diff-fthof / diff-gfd / diff-gfd-resolve / diff-timing
dist/                    Prebuilt app (tsc output)
screenshots/             README / verification images
docs/, cookieclicker-src/, PROMPT.md   Read-only inputs; untouched
```

UI accessibility/behaviour notes: every control has a label and context in its accessible name; keyboard focus is restored across re-renders (and moves to the result heading after **Check route**); the result region is an `aria-live` region; problem rows in the action summary carry a text/icon marker; `prefers-reduced-motion` is respected; the layout is overflow-free down to 280–320px (including starting-cookie chips).

Core API (used by the UI and tests):

```ts
import { simulateRoute } from './src/core/index.js';

const result = simulateRoute(startConfig, routeActions);
// result.status: 'WORKING' | 'FAILING'
// result.problems, result.expected, result.actual, result.steps, result.events, result.finalState ...
```

---

## Verification

- **75 core tests** cover:
  - seedrandom reference vectors (`abcde/0`, `abcde/1`, `abcde/2`, `pickl/0`);
  - magic formula and reference table; spell costs per aura; per-frame magic regeneration; fail-chance modifiers;
  - direct FtHoF tables for `abcde`/`pickl` across default, no-aura, Valentine's, `n=1` and Magic adept;
  - Dragonflight pool change; Valentine's one-draw shift;
  - GFD pools/selection/costs, `zqvqx`/`qyhjm`/`abcde`/`apkqs` examples, low-magic pool edge, GFD refunds (RA, ST, SE success/backfire), GFD cancel, GFD skip, pending-at-end, auto-resolve during tower wait;
  - direct RA/SE/ST refunds, CBG/HC/SCP/DI effects, insufficient magic;
  - starting cookies (including wrath CF and starting BS), click filters/order (including exact spawned non-useful outcomes), onscreen `n` feedback, useful-buff-on-click semantics, auto-resolve failure context, malformed route actions (reported, never thrown);
  - expected-buff composition, all-problem reporting, invalid start states, empty route, seasons, Dragonflight;
  - sugar-lump refills (+100/cap, instant frames, two-refill limit, full-magic and overflow skip no-ops), the refill working example and third-refill failure;
  - one-frame casts vs `zeroFrames`, `wait`, change-towers `auto`, max-magic/tower-count split lookup (exact/inexact/cap), strict oldest-GFD resolving, click defaults and `spawnedOnly`, outcome shorthands/standard form;
  - all ten shipped examples.
- **19 E2E steps** drive the real DOM: blank initial start, table after entering a start, one-word placeholders, compact outcomes with G! and the 8-decimal roll line, start chip, hover tooltips, split max-magic/tower inputs and tower-level sync, empty check, sticky toolbar and add bubbles, Wait / 0-frame casts / plain frame displays, final-state refill notes and hidden boxes / removed useful-buffs section, Modify and armed delete/swap tools, change-towers Auto and legacy import normalisation, reachability failures for missing or non-incrementing casts, caret-preserving typing in numeric/text inputs, working/mismatch route checks, starting cookies, spawned-in-route click filtering, failing-route problem links, GRC2 export/import and GRC1 rejection, mobile layout with an open toolbar at 390px and 320px, accessibility basics, and reload persistence with the toolbar staying closed.
- An independent differential audit against a real-game oracle (executing the shipped `minigameGrimoire` / `main.js` logic under a DOM sandbox) compared:
  - 69,120 direct FtHoF casts (outcome/type/magic/cast count/draw stream; 28,800 draw-count cases),
  - 9,600 GFD outer casts (chosen spell, magic, cast count, failure modes),
  - 3,559 full GFD-resolve scenarios (inner cast, magic, buffs, onscreen sequence, refunds), and
  - 1,500 mixed routes / 12,575 action steps (tower waits, magic/max magic, GFD auto-resolves, onscreen feedback),

  with **zero mismatches** after fixing Haggler's Charm / Summon Crafty Pixies to remove their opposite buffs (the game's win/fail branches do this). The direct FtHoF run was completed by the audit subagent before our final cosmetic/idempotent edits; the reference vectors in `tests/core.test.mjs` cover the same paths in the shipped test suite. These differentials predate the sugar-lump refill action added later; refill behavior is covered by the core/E2E suites.
- Mechanics were cross-checked against:
  - `cookieclicker-src/minigameGrimoire.js` and `main.js` (v2.058),
  - the FtHoF Planner v6.1 guide and the live planner (`https://plasma4.github.io/FtHoF-Planner-v6/`),
  - the Combo Guide and the Cookie Clicker Complete Dictionary in `docs/`.

A note on the planner: the live planner's `getSpellCost` currently multiplies by `Math.floor(1 - costMult)`, making GFD self-cost zero and ignoring Reality Bending; its combo-finder GFD/SE logic has other known gaps. This checker intentionally follows the **game source** formulas instead (and is validated against the planner's RNG model rows where they agree).

---

## Sources & acknowledgements

- `cookieclicker-src/` — Cookie Clicker v2.058 source in this workspace (read-only input).
- `docs/FtHoF Planner v6.1 _ Finnless Grimoire Guide.docx`, `docs/Combo Guide.docx`, `docs/Cookie Clicker Complete Dictionary and Abbreviation Guide.md`.
- FtHoF Planner v6.1: <https://plasma4.github.io/FtHoF-Planner-v6/>.
- Cookie Clicker by Orteil / Dashnet. This is an unofficial fan-made checker; not affiliated with or endorsed by them.

The files in `docs/`, `cookieclicker-src/` and `PROMPT.md` were not modified. The app runs entirely locally in the browser; no data leaves the page.
