# UI / app-wrapper audit — Cookie Clicker Grimoire Route Checker

**Auditor:** ui-auditor (independent; read-only on `src/`, `tests/`, `docs/`, `cookieclicker-src/`, `PROMPT.md`; only files under `.analysis/audit/` and this report were written).
**Snapshot:** audited at 2026-12-19 ~15:01–15:08 CST against `src/ui/app.ts` (mtime 15:06:22), `style.css` (15:06:38), `src/core/*` (14:56–14:58), `tests/e2e.mjs` (15:01:44), `dist/` rebuilt 15:06:35. A lead fix for blank tower-amount messaging landed during the audit (14:58) and a narrow-width fix landed at 15:06; both were re-checked afterwards and are noted below. Everything else was re-validated against the 15:06 build/CSS or is unchanged in source.
**Tests run:** `npm run build` ✅, `npm test` 59/59 ✅, `npm run test:e2e` 16/16 ✅ (current build), custom CDP probes (`.analysis/audit/ui-probe.mjs`, `ui-followup.mjs`, `ui-narrow.mjs`, `ui-ax.mjs`).

## Verdict

- **No Critical or data-loss/correctness bugs found.** Every PROMPT.md action/start input is configurable and executes; examples produce their documented statuses; all detected problems are listed and linked to actions; results are invalidated on every edit; GFD/tower/ST/RA/SE semantics match the user decisions and the UI's stated model (with the documentation gaps below).
- **1 High** (keyboard/AT focus lost on every re-render, including Check route), **3 Medium** (GFD auto-resolve wording/error, missing GFD 50% floor in model notes, contrast), **12 Low** (incl. residual 280–300px chip overflow after the lead's fix).

| # | Severity | Finding | Key evidence |
|---|---|---|---|
| H1 | **High** | Focus dropped to `<body>` on every select-driven edit, add/remove/move, example load, and Check route; result is scrolled to but never focused | `.analysis/audit/ui-probe.log` → P7 `focus:` |
| M1 | **Medium** | Auto-resolve on time advance is not explained in GFD-resolve note/route hint; "GFD resolve" fails with "Resolve without corresponding GFD" after a GFD auto-resolved | `ui-probe.log` → `GFD autoResolve`; repro below |
| M2 | **Medium** | GFD-selected spell's 50% minimum backfire chance is absent from Model & assumptions and action notes; cast note also omits onscreen-cookie backfire term | 22 assumptions contain no 50%/0.5; trace prints `(GFD inner: fail chance floored at 50.00%)`; `minigameGrimoire.js:206` |
| M3 | **Medium** | Contrast below WCAG AA: input placeholders 2.90:1, footer-small 3.57:1, primary-button white on gradient top 4.16:1 | `ui-probe.log` → `contrast`; computed from CSS |
| L1 | Low | Change-tower action note keeps stale metamax value after Metamax start field is edited | `ui-probe.log` → `STALE-METAMAX-NOTE` |
| L2 | Low | "Model & assumptions" has no visible disclosure indicator and collapses on every re-render | `ui-01-initial-desktop.png`, `ui-02-assumptions-open.png`; `display:flex`; details reset |
| L3 | Low | Start-input validation/hint inconsistencies: `-1` expected shows "0 total" though check fails; decimal shows "1.5 total"; negative initial magic gets no warning; blank metamax hint blames wrong field; start problems not linked to fields | `ui-probe.log` → `EDGE negExpected/decExpected/negMagic/metamaxBlank` |
| L4 | Low | Click filter "Other / non-useful" can still make Stretch Time resolve (Frenzy/Clot/Cursed Finger/Cookie Storm), unlike a starting "Other" cookie; click note doesn't say so, and "starting buffs do not" is ambiguous | `ui-followup.log` → `clickOtherFrenzy`; `ui-probe.log` → `otherST` |
| L5 | Low | Accessible names for repeated cookie/action controls lack row/action context ("TYPE", "OUTCOME", "Spell", "Cookie", "Outcome", "Which one") | `ui-ax.mjs` output |
| L6 | Low | Remaining a11y polish: no `aria-describedby` on hints; dynamic hints not live; nested live regions (polite region + role=status + role=alert); steps-table problem rows colour-only; `aria-label` on generic palette div | `ui-probe.log` → `a11y-structure`, `a11y failing` |
| L7 | Low | No persistence or history: refresh/back loses the whole route; "Clear route"/example load are destructive without confirm/undo | `ui-probe.log` → `nav`, `clearRoute` |
| L8 | Low | Static server serves the whole repo (`docs/`, `.analysis/`, `tests/`, `cookieclicker-src/`, `package.json`) | `ui-probe.log` → `SERVER` lines |
| L9 | Low | No README; opening `index.html` via `file://` is a blank page (ES-module CORS); build relies on global `tsc` | file:// dump; no `README*`; no `node_modules` |
| L10 | Low | Mobile: inputs/selects <16px (iOS auto-zoom); 32–39px buttons; steps table horizontal scroll lacks affordance | `ui-probe.log` → `mobile inputs <16px`, `mobile targets` |
| L11 | Low | Residual narrow-width overflow at 280–300px when starting cookies exist (`.cookie-chip` `nowrap`, 260px) — 320px is clean after lead fix | `ui-narrow-after.log` → `280-m-allActions`, `300-m-allActions` |
| L12 | Low | Detailed example descriptions exist in `examples.ts` but are never shown in the UI | `ui-probe.log` → `example descriptions` |

---

## Findings in detail

### H1 — High — Keyboard/AT focus is destroyed by every full re-render
`render()` replaces `root.innerHTML` on: action parameter selects (spell/click/season/aura/type), starting-cookie type/outcome, Add/Remove/Move action, Add/Remove starting cookie, example load, and Check route. The old focused element is removed, so `document.activeElement` becomes `<body>`. DI select and the two start checkboxes keep focus only because they avoid `render()`.

Repro (or any keyboard edit):
1. Load "Working — one FtHoF gives Click Frenzy".
2. Focus **Spell** (`#action-0-spell`), press ArrowDown to change it → focus moves to `<body>`; the next Tab restarts at the **Examples** select.
3. Focus the toolbar **Check route**, activate it → result scrolls into view, but focus is on `<body>`, not in `#result-region`; Tab starts at the top of the page. Same for Add action, Move up/down, Remove, starting-cookie selects, and example select.

Evidence (`ui-probe.log`, P7): `actionSpell`, `startCookieType`, `checkButton`, `moveButton`, `removeButton`, `addAction`, `exampleSelect` all report `after: "BODY"`; `resultFocus: {"active":"BODY","inResult":false,"resultRole":"polite"}`. Only `diSelect` and `checkbox` stay focused.

Suggested fix (small, no framework): either update only the affected card/result instead of full `render()`, or capture `(data-action-index/data-start-field/id, selection/focus)` before `render()` and restore it after (stable IDs exist); after `runCheck()` focus the result heading/status (`#result-heading`, `tabindex="-1"`) after scrolling; after Add action focus the new card's type select. Add an e2e check for `document.activeElement` after a spell change and after Check.

### M1 — Medium — GFD auto-resolve is hidden; "GFD resolve" fails with a misleading "no unresolved GFD" message
Model (per user decision): pending GFDs resolve automatically when time advances to/past cast+30, e.g. during a tower change. The **GFD resolve** action card says only: *"Waits until the oldest unresolved GFD is due (cast frame + 30) … Fails if nothing is pending."* The route hint says only *"tower-count changes and GFD resolves advance time."* Neither mentions auto-resolve. So a route that casts a GFD, advances time with tower changes, and then uses GFD resolve fails with `Resolve without corresponding GFD: there is no unresolved Gambler's Fever Dream to resolve.` — even though a corresponding GFD existed and did resolve at frame 30.

Repro (exact, verified in `ui-probe.log` → `GFD autoResolve`):
- Start: seed `abcde`, cast count `0`, level `1`, metamax `12`, expected `0/0/0`.
- Actions: `Cast spell → Gambler's Fever Dream`; six `Change tower count` actions with amounts `11,12,11,12,11,12`; then `GFD resolve`.
- Check → **FAILING**, `Action 8 — GFD resolve`: "Resolve without corresponding GFD: there is no unresolved Gambler's Fever Dream to resolve."
- Trace shows: `f25 action 7 tower Change tower count: 11 → 12 … waiting … frame 30`; `f30 action 7 gfd-resolve GFD resolve: Conjure Baked Goods (GFD #1, due frame 30)`; `f30 action 8 problem …`. Step 7 is `f25 → f30`, pending `1 → 0`; step 8 is `f30`, pending `0 → 0`.
- With only five tower changes (frame 25), GFD resolve correctly waits to frame 30 and resolves (`resolveAfter5` ✅), so the failure only appears when time auto-crossed the due frame.

Suggested fix: add "Pending GFDs auto-resolve when another action advances time to/past cast+30; use GFD resolve only if time has not already advanced past it" to the resolve note/route hint; enrich the error when pending is empty (e.g. "no unresolved GFD; the last GFD already auto-resolved at frame 30 during action 7"). Model behavior itself is correct and matches the user decision.

### M2 — Medium — GFD inner-spell 50% backfire floor is not in the stated model; cast note omits onscreen backfire term
- Source (`cookieclicker-src/minigameGrimoire.js:206`) calls the chosen spell with `failChanceMax: 0.5`; the model implements it (`formulas.ts:240`, `simulator.ts:143`). The trace exposes it: `Roll 0.234663 vs success threshold 0.500000 → success (GFD inner: fail chance floored at 50.00%)` (`cast GFD → resolve` on default start). Yet none of the 22 `ASSUMPTIONS` (UI shows "22 notes") nor the GFD cast/resolve notes mention "50%", "0.5" or "failChanceMax" (`ui-probe.log` P11: `has50:false, hasInnerFail:false`).
- The **Cast spell** note says *"Cast cost and backfire chance use the magic max, auras and DI state at this frame."* That enumeration omits the onscreen-cookie term (+15% per onscreen golden/wrath cookie, FtHoF only) — even though the starting-cookie hint states it — and omits the GFD floor. A GFD inner FtHoF also uses the resolve-time onscreen count.
- Repro: default start, add `Cast spell → GFD`, `GFD resolve`; run and open trace → see the 50% line; compare with Model & assumptions (no mention).

Suggested fix: add the floor (and no-fail-roll nature of GFD itself) to `ASSUMPTIONS` #6/#7 and the GFD notes; change the cast note to "backfire chance uses magic max, auras, DI state, and for FtHoF the onscreen cookie count at cast (or resolve, for GFD-inner FtHoF)".

### M3 — Medium — WCAG AA contrast failures on small text
Measured from computed styles (`ui-probe.log` → `contrast:`) and CSS:
- `input::placeholder` `#a39684` on `#fff`: **2.90:1** (needs 4.5). Placeholders carry real information here: initial tower count `12` (blank = metamax), initial magic `full (17)` (blank = full), seed `abcde`.
- `.footer-small` `#8a7d6d` on body `#f5f0e6`/`#f8f1e3`: **3.53–3.57:1** (12px; needs 4.5).
- `.btn-primary`: white on gradient top `#c2620f`: **4.16:1** (13.76px bold; needs 4.5; bottom stop `#b45309` is 5.02:1). Affects the two "Check route" primary buttons.
- Everything else sampled passes (lowest passing: muted `#6d6154` 5.30:1; status badges 6.47–7.13:1; problem text 5.91–11.48:1).
Suggested fix: darken placeholder colour (e.g. `#7a6f60` ≈ 5:1), footer-small to `--muted`, and primary button gradient start to `#b45309`/`#a84a08` (white ≥ 4.5).

---

## Low findings

### L1 — Stale metamax in the Change-tower action note
`renderActionParams` bakes `state.start.metamax` into the note (`"Exceeding metamax (12) fails."`), but editing the Metamax input only calls `updateStartHints()` + `invalidateResult()`, not a route re-render. Repro: Add **Change tower count**, change Metamax `12 → 21`: magic hint updates to "max magic 23", but the card still says "Exceeding metamax (12) fails." It corrects on the next full re-render. Fix: update the note in `updateStartHints()`/`handleInput`, or compute it via a data attribute + DOM update (and live-update the tower input's hint). Evidence: `ui-probe.log` → `stale metamax note` / `stale after render`.

### L2 — "Model & assumptions" disclosure has no visible chevron and collapses on edits
`.assumptions > summary { display: flex; list-style-position: inside }` removes Chromium's native disclosure triangle, so the bar looks static (screenshots `ui-01-initial-desktop.png`, `ui-02-assumptions-open.png`; AX role is `DisclosureTriangle` and Enter/Space work). In addition, the open state is lost whenever `render()` runs (add action, load example, any select change): `openBefore:true → openAfterAdd:false → openAfterExample:false` (`ui-probe.log` → `assumptions details`). Fix: add an explicit chevron/`Show`/`Hide` text, and persist `state.assumptionsOpen` across renders.

### L3 — Start-input validation and hint inconsistencies
Verified in `ui-probe.log` → P2:
- Expected CF `-1`: total chip says **`0 total`** (negative ignored) while Check fails "Expected CF count must be a whole number ≥ 0."; CF `1.5`: chip says **`1.5 total`** while Check fails. The chip should mirror validation (flag invalid or show "—").
- Initial magic `-1`: hint says "Initial magic override: -1." with no warning, while `99` gets "(above max)" — add a red warning for negative/non-finite.
- Metamax blank with initial towers blank: hint says "Enter a whole-number tower level (≥ 1) and a valid initial tower count…" — tower level and initial towers are fine; the invalid field is metamax. Mention metamax in the message when it is the invalid one.
- Start problems are all `scope:'start'` with no field link (unlike action problems, which jump to `#action-N`); no field is marked `aria-invalid` and no inline error is shown. Messages do name the field, so this is polish, not blocking.
- Blank expected field is silently treated as `0` (works, but undocumented).
- Already fixed during audit: blank Change-tower amount now shows `Change tower count (enter an amount)` and fails with `Tower count is required (a whole number ≥ 0).` (verified in `ui-followup.log`).

### L4 — "Other / non-useful" click semantics vs starting "Other" (and ST)
- Starting golden/wrath **Other** gives no useful buff **and no active buff** (hint is accurate): a starting `Other` cookie + ST fizzles (`otherST`: ST returns -1, active buffs `none`).
- A **spawned non-useful outcome** can activate ST: seed `abcde`, cast 3, 212 towers, SI+RB → FtHoF spawns golden **Frenzy**; `Click onscreen → other` clicks it (0 useful), active buffs = `Frenzy`, and the following **Stretch Time resolves** (cost 19, magic 24→5) (`ui-followup.log` → `clickOtherFrenzy`).
- The click option is labelled "Other / non-useful" and the note doesn't mention active buffs; "non-useful" refers only to the CF/BS/EF count. Suggested: label "Other / non-useful (may still grant an active buff)" and add one sentence to the click note; the expected-buffs hint's *"starting buffs do not [count]"* should say *"pre-existing active buffs do not count (starting cookies count when clicked)"*.

### L5 — Repeated controls lack row/action context in accessible names
CDP AX tree (`ui-ax.mjs`): `#cookie-0-type` and `#cookie-1-type` are both named **"TYPE"**, both outcomes **"OUTCOME"**; `#action-0-spell` and `#action-1-spell` are both **"Spell"**; the click action's controls are **"Cookie"/"Outcome"/"Which one"** and towers **"New tower count"**, with no action number. The `#N` row marker and the action number are visual/`aria-hidden`; only the action-type select has `aria-label="Action N type"`. With several cookies/actions a screen-reader user cannot tell which row/action a control belongs to. Fix: `aria-label="Cookie 2 type"`, `"Action 3 spell"`, etc. (or `<fieldset><legend>` per card/row), and give each card an accessible name.

### L6 — Remaining a11y polish
- No `aria-describedby`: 28 inputs/selects vs 20 hint/note paragraphs; focusing a control does not announce its hint (blank defaults, +15% onscreen rule, "fails if nothing is pending", etc.). `#magic-hint` and `#expected-total` update silently (no `aria-live`) when inputs change.
- Result announcements are nested: `#result-region[aria-live="polite"]` + `.status-banner[role="status"]` + `.problems[role="alert"]` — a failure can be announced 2–3 times; the long status description competes with the alert. With H1, focus handling should be fixed together with this.
- `.steps-table tr.step-problem` rows are indicated only by red background/left bar (no text/icon/`aria-label`); the problem badge is on the action card, not in the table row.
- `<div class="palette" aria-label="Add an action">` has no role; wrap in `role="group"` or use a `<fieldset>`/heading.
- Steps table scrolls horizontally at ≤768px (client 680 vs scroll 802 at 768; 334 vs 802 at 390) with no visual "scroll →" cue or sticky first column.
- Positive: no duplicate IDs in initial/working/failing/10-action states; every control labelled; heading order h1 → h2 → h3 valid; `lang`, viewport, meta description set; keyboard toggling of details works (Enter opens/Space closes); problem links focus the target card; ✓/✗ + text used for match/status; `prefers-reduced-motion` covered.

### L7 — Persistence / destructive actions
State is module-memory only: `history.length` stays 1 after loading an example or editing; hard refresh resets seed `abcde`, 0 actions, placeholder; browser Back has nothing to restore (`ui-probe.log` → `nav`). "Clear route" immediately drops all actions and result (leaves start state incl. the example's expected counts); selecting an example overwrites the current route — no confirm/undo. Not required by PROMPT.md, but for long routes consider URL-hash/localStorage save (and/or a confirm/undo on Clear/example load).

### L8 — Static server exposes the whole repository
`serve.mjs` serves `ROOT`, so `GET /package.json`, `/PROMPT.md`, `/tests/e2e.mjs`, `/.analysis/audit/ui-probe.mjs`, `/cookieclicker-src/minigameGrimoire.js`, `/docs/Combo%20Guide.docx` all return 200 (`ui-probe.log` → `SERVER`). Default bind is `127.0.0.1`, so local risk is low, but `HOST=0.0.0.0` (supported) exposes the workspace. Path traversal is correctly blocked (encoded `../` → 404/403) and MIME/404/HEAD look right. Suggest allow-listing `/`, `/index.html`, `/style.css`, `/dist/*`.

### L9 — Missing README / serving pitfalls
No `README*` in the root; run/build/test instructions exist only in `package.json` scripts and the `scripts/serve.mjs` header. `npm run serve` does not build (needs a prior `npm run build`/`npm run dev`), `dist/` is not reproducible from docs alone, and there is no `node_modules`/lockfile — `npm run build` relies on the globally installed `tsc` 5.5.4. Opening `index.html` directly (`file:///…/index.html`) renders an empty page: the module script is blocked by CORS (`Access to script at 'file:///…/dist/main.js' … blocked by CORS policy`) and no visible fallback is shown (the `<noscript>` message does not cover it). Add a short README (build/serve/test, Chrome binary/`CHROME_PATH` for e2e, tsc requirement, "must be served over http") and optionally a module-load error fallback in `index.html`.

### L10 — Mobile / touch
- 19 input/select controls compute <16px at 390px (start fields 15px; action params 14.08px; action type 13.6px; checkbox labels 13.44px). iOS Safari auto-zooms on focus; set ≥16px for form controls at touch widths.
- Buttons are 32–39px high (palette 32, Check 37, inputs 39); WCAG 2.5.8 AA minimum 24px passes, but 44px is the common touch best practice.
- Note the e2e 390px overflow test only covers the working example; the lead's new ≤380px media rules are untested by e2e (see L11).

### L11 — Residual narrow-width overflow at 280–300px with starting cookies
Lead's fix verified post-fix (`ui-narrow-after.log`, `ui-11-mobile-320-override.png`):
- 320px: initial, working, and all-actions (2 starting cookies + 7 actions) are clean (`scrollWidth == innerWidth == 320`, no overflowing elements); 280/300 initial and working are clean; 340+ clean. Buff table is wrapped in `.table-scroll.buff-table-scroll`; `.buff-table` no longer overflows the card.
- Residual: in the all-actions state with starting cookies, at 280px and 300px a final-state chip `Starting wrath cookie #2 — Elder Frenzy` (`.cookie-chip`, `white-space: nowrap`, width 260px) extends to right=304 (`scrollWidth 304`). Fix: allow chips to wrap at ≤380px (`white-space: normal; overflow-wrap: anywhere`) or shrink chip text. Also add a 320px case (with starting cookies) to e2e.

### L12 — Example descriptions never shown
`EXAMPLES[].description` (seed/cast count/route reasoning, e.g. "Cast GFD twice in the same frame so both pick FtHoF; both resolve at frame 30…") is used only by tests; the picker shows only `name`. The dropdown names ("Working — GFD offset → 2× Building Special") are good, but showing the description under the picker after load would help users understand what the example demonstrates. Low/optional.

---

## Verified working (evidence in logs/screenshots)

**Build/tests/serve**
- `npm run build` ✅; `npm test` 59/59 ✅; `npm run test:e2e` 16/16 ✅ (15:06 build); `node scripts/serve.mjs` serves `/`, `/style.css`, `/dist/*` with correct MIME, `Cache-Control: no-store`, 404 for missing, traversal blocked.
- `index.html`/`style.css` load per README-less setup; no console errors/warnings across the whole audit (only the expected `file://` CORS when opening directly).

**Start inputs (all user decisions represented)**
- Seed (XSS payload `"><img src=x onerror=…>` safely escaped in input, result context and trace; no injected element/execution), starting cast count, tower level, metamax, optional initial tower count (blank = metamax, placeholder shows metamax, warn when > metamax, 0 towers allowed with magic formula using 1 tower), optional initial magic (blank = full, fractions/0/exact max accepted, > max rejected with "(above max)" hint). DI none/adept/inept; "Any other active buffs"; "Dragonflight active". Starting cookies: per-row type + outcome; golden offers CF/BS/Other (no EF); wrath offers EF/BS/CF/Other; summary counts; remove.
- Expected CF/BS/EF separate + total chip; live update; used by validation/simulation.

**Actions**
- All 7 action types configurable: Cast (all 9 spells in `SPELL_ORDER`, each executed successfully via UI), GFD resolve, GFD skip, Click onscreen (type any/golden/wrath; outcome any/CF/BS/EF/other; order oldest/newest), Change tower count (0, whole, > metamax, decimal/negative/blank/1e2 errors; same-count no-op consumes no time), Change season (none/Valentine's; Valentine's shifts FtHoF as documented; e2e), Change dragon auras (none/RB/SI/SI+RB; note updates).
- Reorder ↑/↓, remove, type change (resets to that type's defaults), add, clear; examples; problem links/action indexes stay aligned after reorder (verified with swapped actions and a 10-action route: link `#action-10` focuses `SELECT` in `action-10`, card flashes, no duplicate IDs, hash unchanged).
- Starting-cookie clicks: oldest/newest pick the correct row when multiple match (oldest=#1, newest=#3; any+oldest picks golden CF, any+newest picks wrath EF); wrath CF counts as CF; click failure lists the onscreen cookies; "other" filter on a starting CF fails informatively.

**Results & problem reporting**
- All 8 examples produce documented statuses: single-fthof, valentine, gfd-fthof, gfd-skip, dualcast, gfd-offset = WORKING; insufficient-magic, mismatch = FAILING. Description claims checked against trace (gfd-offset: both inner FtHoF at frame 30, casts 23→25, magic 14.05/69; dualcast: 69→17 clamp, FtHoF costs 17, 2 BS; gfd-fthof: 7-spell pool).
- 5 simultaneous problems (3 failed casts + click + expectation) are all listed, all 4 failing action cards highlighted, trace auto-opens; start-invalid shows start problems and hides simulation tables; problem ordering and messages are specific.
- Expected vs actual CF/BS/EF + total; total-equal composition mismatch (expected 1 CF+1 BS, actual 2 BS) is FAILING with "Useful buffs do not match the expectation", CF/BS ✗ and Total ✓; empty route with expected CF 1 FAILING with result-only problem; performable-but-wrong route FAILING; pending-GFD-at-end WORKING with note + final-state chips; GFD skip no-op WORKING; GFD resolve empty FAILING.
- GFD timing: resolve waits 25→30; same-frame two GFDs both resolve in one action (pending 2→0); different due frames resolve oldest only (30 then 55); skip clears pending, keeps cost/cast count; auto-resolve during tower change (M1); pending end allowed.
- Tower timing: every change waits to next tick (observed f0→f5, f5→f10 …); clamp magic on update; no-op same count; 0 towers; all observed reachable frames are multiples of 5 (`distinctFrames: 0,5,10,15,20,25,30,60`; `nonMultiples: []`), so the "1–4 at a non-tick" branch is unreachable in this event-driven model (see Observations).
- ST fizzles with zero active buffs, resolves with buffs (DI buff, other buff, clicked starting CF, clicked spawned Frenzy); RA/SE return -1 free; all spells' behavior and trace text match assumptions.
- Result composition & final state: context bar (seed, start cast count, level, metamax, initial towers, initial magic, expected), buff table, final state (frame, magic/max, towers, all-time casts, season, auras, onscreen cookies, pending GFDs, active buffs), useful events with action/frame/source links, action summary table, simulation trace, pending note. Useful buffs count only on click; unclicked spawned cookies don't count.

**Invalidation / state**
- Every edit tested clears the result and problem highlights and restores the placeholder: start inputs, expected fields, checkboxes, DI select, starting-cookie type/outcome/add/remove, action type/params, tower amount, add/remove/move, clear route, example placeholder. Example select resets to placeholder on any edit; re-selecting an example reloads it; loading a placeholder clears the result but keeps edits (reasonable). Clear route clears actions/result while keeping start state (matches its label). Scroll position is preserved on edit; Check/example scroll the result into view; Add action scrolls the new card into view (verified visible at 1280×1400 and mid-scroll).
- Screenshots: `ui-01-initial-desktop.png`, `ui-02-assumptions-open.png`, `ui-03-working-gfd-offset-desktop.png`, `ui-04-failing-insufficient-desktop.png`, `ui-05-failing-mismatch-desktop.png`, `ui-06-all-actions-desktop.png`, `ui-07-mobile-390-working-full.png`, `ui-08-mobile-320-working-full.png` (pre-fix), `ui-09-mobile-390-initial.png`, `ui-10-mobile-390-failing-full.png`, `ui-11-mobile-320-override.png` (post-fix).

---

## Observations / decisions that match the model (not bugs)

- **GFD/tower/season/aura/RA/SE/ST semantics match the user decisions**; `ASSUMPTIONS` covers GPOC off (RA free), SE success free / backfire normal, ST zero-buff refund, no expiry tracking, BuildingsOwned ≥ 10, click-counted useful buffs, wrath CF / golden-no-EF, starting "Other" no active buff, GFD locked half-cost/resolve-time state, pending-at-end allowed, skip no-op. Only the 50% floor / auto-resolve wording gaps (M1/M2) are missing from the notes.
- **"5 frames at a tick, 1–4 at a non-tick"** is accurate as a general rule but the 1–4 branch is unreachable because every action lands on a multiple of 5 (start 0; tower changes→next tick; GFD due=cast+30). Consider simplifying the note to "always the next 5-frame tick (5 frames from any reachable frame)" or leave as-is; no behavioral issue.
- **Default new action quirks**: "Change tower count" defaults to `12`, which equals the default initial/metamax count → a newly added action is a no-op (trace explains "Tower count is already 12; no time passes"); default Click type is "Golden cookie only", so it won't match a wrath cookie even though the action is "Click onscreen cookie" (summary makes the filter explicit: "oldest golden cookie with any outcome"). Both are discoverable from the summary/note; consider defaults `current−1`/`any` if you want them to do something out of the box.
- **Starting cookie type switch**: wrath EF → golden silently resets outcome to "Other" (necessary because goldens cannot EF); golden CF → wrath preserves CF. Works; an inline note ("golden cookies cannot give EF — outcome reset to Other") would avoid surprise.
- **Problem rows in the steps table** are colour-only (see L6) while the problems list and action cards carry explicit "⚠ problem" text for the same actions.
- **`examples.ts` descriptions** are unused by the UI (L12).
- **Server**: `serve.mjs` is clean (MIME, HEAD, 404, traversal, EADDRINUSE message); only root exposure (L8) is noteworthy.
- **No `README`**, no `.git`; `dist/` is present; e2e writes screenshots to `.analysis/shots/`.

## Limitations
- Headless Chromium via CDP only; no real screen reader (VoiceOver/NVDA) session, Safari/Firefox, or physical iOS device. AX names via `Accessibility.getPartialAXTree`; iOS auto-zoom inferred from computed font sizes; contrast computed from CSS/computed styles (not a pixel/axe scan).
- The audit ran while the lead was editing (`app.ts`/`style.css` at 15:06, e2e at 15:01); findings were re-checked against the 15:06 build/CSS where possible. Focus, contrast, copy and details findings are unchanged in the current source. The e2e suite does not cover: 320px with starting cookies, focus after Check/select, GFD auto-resolve, contrast, or the assumptions disclosure.
- No servers/browsers left running: each probe kills its own server/Chrome in `finally`.

## Artifacts
- Probes: `.analysis/audit/ui-probe.mjs`, `ui-helpers.js`, `ui-followup.mjs`, `ui-narrow.mjs`, `ui-ax.mjs`, `ui-probe.mjs` (and logs `ui-probe.log`, `ui-followup.log`, `ui-narrow-after.log`; results `ui-probe-findings.json`, `ui-followup-results.json`).
- Screenshots: `.analysis/audit/shots/ui-01…ui-11*.png` (plus `_crop-*` inspection crops).
- This report: `.analysis/audit-ui.md`.
