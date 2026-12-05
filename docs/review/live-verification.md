# agent-deck live verification (Herdr app 0.1.20 / herdr-core 0.1.23)

Run on 2026-12-05 by dash-api (t1k). The installed copy at `~/.config/herdr-app/mods/agent-deck` was byte-identical to the source for `main.js`, `model.js`, `mod.json` and `icons/`.

Setup:
- Fakes came from `scripts/fake-agent.sh` with `HERDR_FAKE_DIR=<scratch>/fakes`.
- The deck ran as tab `DeckTest` (`herdr-app do tab.new --name DeckTest --mod agent-deck`), as two extra splits of that tab, and once as the popup (`mod.open`).

All screenshots are in `<scratch>/verify/` and were looked at. They are private: they show the person's terminals.

## Results

| # | Scenario | Result | Evidence |
|---|---|---|---|
| 1 | Root fake `blocked kind=permission` + msg → Needs you, "Approval" + msg | **Pass** | `01-tab-initial.png`: "Perm test · Approval · Bash: rm -rf build" |
| 2 | `kind=question`, `kind=auth`, `state=error` | **Pass** | `01-tab-initial.png`: "Question" (Codex icon), "Sign-in", "Failed · crashed: exit 1" |
| 3 | Child of a root goes blocked → root card in Needs you, naming the child | **Pass** | `01-tab-initial.png`: "Parent task · Approval · zz-child approve npm install", plus a red `! zz-child` child row. The root itself reported `working`. |
| 4 | working → done → To review. `review:<addr>` → Idle + label. New turn → To review again | **Pass** | `02-rev-done.png` shows To review. `04-rev-reviewed.png` shows Idle (muted). `03-rev-hcget.json`: `{"turn":1,"labels":{"deck.fake":"1","deck.reviewed":"1"}}`. `05-rev-turn2.png` shows To review again, and `05-rev-turn2.json` shows `turn:2`, `deck.reviewed:"1"`. The same review command also worked in the popup (`10-popup-after-review.png`: Bulk done 1 → Idle, `deck.reviewed=1`). |
| 5 | `deck.task` and `deck.wait` shown | **Pass** | `01-tab-initial.png`: the card title is "Labelled task name" from `deck.task`. "Wait test" shows "Waiting on: CI on PR 12" and sorts last in To review. |
| 6 | Paned agent that never reports → No status | **Not reproducible** (possible defect D3) | `06-nostatus.png`: no card. The pane process was a compiled sleeper named `claude`, so `program.key` was `claude`, but `program.agent` was `false` and `reported` was `false`. |
| 7a | `jump:<addr>` on a paned fake focuses its pane | **Pass** | `07-jump-paned-status.json`: the status after the jump is the fake's scratch space, tab and `focused_pane adopt:p:t38`. Note: the first try failed with `unknown command "agent-deck.jump:t38"` because no deck copy was shown at the time, which is expected (commands reach shown copies only). |
| 7b | `jump:<addr>` on a paneless fake peeks | **Pass** | `07-jump-paneless-peek.png`: the peek overlay "zz-rev finished" with its output; `overlays:["layout"]`. Closed with `overlay.close`. |
| 8 | 12+ fakes: layout holds, lanes scroll, no errors | **Pass with one defect** (lane scroll not exercised) | `08-bulk.png` / `08-bulk-settled.png`: 25 fakes plus real agents. Counts are 9/8/7/2, long msgs are truncated with `…`, and `herdr-app status` errors stayed `[]` the whole time. No lane overflowed at this window height, so scrolling was not driven. The order inside lanes is wrong: see **D1**. |
| 9 | Narrow pane / popup | **Pass** (pane) / not produced (popup) | `09-narrow-split.png`: two copies about 1130px wide each still show four lanes, which is correct (≥ 900). `09-narrow-split2.png`: the two right copies (under 900) switch to one stacked column, Needs you first, then To review. The popup is 0.9 × window width, so it could not be made narrow on this display. |
| — | Popup once | **Pass** | `10-popup.png`: the popup at the top with four lanes and an `esc close` hint. `overlays:["agent-deck"]`, errors `[]`. |

## Defects

### D1. Card order inside lanes is wrong in Herdr's JS engine (confirmed)

**Symptom.**
- Needs you showed Bulk blocked **1, 4, 2, 3**, although their start times were b1 < b2 < b3 < b4 (`hc get … status_ms`: …406248, …406517, …406781, …407048).
- Idle showed "Bulk done 1" (`since` …408663) above "Bulk reviewed 2" (…410847) and "Bulk reviewed 1" (…410409). Idle should be newest first.
- The same wrong order appeared in the tab, in both splits and in a fresh popup (`08-bulk.png`, `09-*`, `10-popup*.png`).

**Cause.**
- `compare` in `model.js` is not a consistent comparator over the whole `cards` array. `oldestFirst` is taken from `a.lane` only.
- So for a Needs card `a` and a Working card `b`, `compare(a, b)` and `compare(b, a)` can both be negative.
- `cards.sort(compare)` runs before the cards are split into lanes. V8 (Node, where `model.test.js` runs) happens to produce the right order inside each lane. QuickJS does not.

**Proof.**
- In Node, `buildDeck` with the live dump and the deck's stored `since` map gives 1, 2, 3, 4.
- The same `buildDeck`, the same data and the same times, run inside Herdr (probe mod importing a copy of `model.js`), gives 1, 4, 2, 3 and Idle = done 1, reviewed 2, reviewed 1, matching the screen.
- A plain numeric sort in the same QuickJS is fine.

**Repro.**
1. Start the fakes:
   ```
   for i in 1 2 3 4; do fake-agent.sh zz-b$i blocked permission "m$i" --title "B$i"; done
   for i in 1 2 3 4; do fake-agent.sh zz-w$i working - w --title "W$i"; done
   fake-agent.sh zz-d working --title D
   fake-agent.sh done zz-d
   ```
2. Open the deck. Needs you is not in start order.

**Fix direction.** Sort each lane after `filter` (or compare the lane index first), and add a test that sorts with a non-V8 order, for example by shuffling the input or using a hand-written merge sort, so Node catches it.

### D2. "since" stays stale when the phase changed while no deck copy was open (confirmed by data; mechanism from the code)

**Symptom.**
- The lead's card (t1h, working) showed **19m → 22m** in the tab copy, but **6m** in the popup copy at the same time.
- t1h's real `status_ms` was 1796482135346 (≈ 6m).
- The tab copies' `data/agent-deck/store.json` holds `t1h…: {"p":"working","at":1796481118365,"s":1}`. The popup's `store-b206486525c920b6.json` holds the correct 1796482135346.

**Cause.**
- `since()` returns `prev` whenever `prev.p === phase && prev.s`, even when the seed (`status_ms`) for the same word is newer than `prev.at`.
- A copy that was closed while the agent went working → done → working reopens with the old working start.
- `forgetChangedWords` only clears seeds for word changes seen while a copy is open.

**Repro.**
1. Open the deck tab with a working fake, so its `since` is seeded.
2. Close the tab.
3. Run `fake-agent.sh done <f>`, then `fake-agent.sh set <f> working`.
4. Reopen the deck tab. The working age counts from the first working.

**Fix direction.** If a seed for the driver's current word is newer than `prev.at`, take it: `status_ms` only moves on a word change. For paned agents, `agents().since` is live and needs no `hc get`.

### D3. "No status" may be unreachable on 0.1.20 (needs a real-agent check)

**Symptom.** In `model.js`, "No status" needs `(pane.program ?? t.program).agent === true` with `reported !== true`. On 0.1.20, a paned process named `claude` that never reported has `program.agent: false`; every reporting terminal has `agent: true`. If a real Claude or Codex waiting at a trust or startup prompt behaves the same way, the No status lane state never appears.

**Repro.**
```
cc -o bin/claude sleeper.c
hc run --bg --no-parent --no-notify --name x \
  --label herdr.space=spX --label herdr.tab=tbX -- bin/claude
```
Then `terminals()`/`panes()` for it show `program.agent: false`. Using a symlink to `/bin/sleep` shows `foreground: sleep`, and a copied `/bin/sleep` is SIGKILLed by code signing.

**Not checked.** A real agent at its trust prompt. Workers were told not to start agents. Someone who may start one should check `program.agent` before the first report. If it is false, key on `program.key` being in a known-agents list, e.g. `knownAgents()`, instead.

### D4. (nit) `herdr-app check` WARN about stranded tasks

**Not a deck defect.** The shipped `agents`, `spaces` and `picker` mods print the same WARN (platform.md H5). To silence it, add `if (checking()) return;` after the fields are set and before the timers and the `nextCommand` loop.

### D5. (nit) The installed copy carries dev files

`~/.config/herdr-app/mods/agent-deck` contains `model.test.js` and `NOTES.md`, because the trial install was not done with `install.sh`. Herdr does not load them, but re-installing with `scripts/install.sh --no-keys` removes them.

## Other observations

- With the selection on a card, its age is replaced by the peek eye icon (Perm test in every shot), so the selected card never shows its age.
- `review:<addr>` in the tab moved the selection as NOTES.md says.
- Paned fakes produced Herdr's real toast and sound, as expected.

## Cleanup

- `fake-agent.sh clean` removed 25 fakes. That includes the no-status terminal, which carried `deck.fake=1`. The fakes' `deck.*` labels went with them.
- Both scratch spaces disappeared from `herdr-app ls`.
- The `DeckTest` tab and its two splits are closed.
- The popup and the peek overlay are closed.
- The probe mod and `data/zz-probe` are removed. Its `seen.json` entry was removed too; a backup is at `<scratch>/seen.json.bak`.
- Final `herdr-app status`: space `sp6b18…`, tab `tb959f…`, `focused_pane p556a…`, agent `t11`, overlays `[]`, errors `[]`. This is the same as before the run.
- **Residue:** the deck's `since` maps (`data/agent-deck/store.json`, `store-b206486525c920b6.json`) still hold entries for the dead fakes. They belong to the deck's data, so I left them. The deck prunes entries for terminals gone more than 7 days.
