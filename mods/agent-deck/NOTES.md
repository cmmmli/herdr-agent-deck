# Agent Deck: implementation notes

Built against Herdr app 0.1.20 / herdr-core 0.1.23. The fixes for `docs/review/codex-review.md` (F01–F08, F12) and
`docs/review/live-verification.md` (D1–D3) are in; each is listed under "Review fixes".

## Files

- `model.js`: the pure view model. It holds every lane, review, rollup, tree, title, meta, status-line, ordering and
  clock rule. It also owns the review-write bookkeeping (`startReview`, `finishReview`, `settlePending`).
- `model.test.js`: `node --test` fixtures shaped like the live records in `docs/research/platform.md`.
- `main.js`: the View. It reads live data, calls `buildDeck` once per render, draws, and runs actions.
- `main.test.js`: runs the real View under stub `gpui-kit` / `gpui-base` / `herdr` modules (a Node module hook). It
  checks behaviour at the host boundary: check mode, storage, `hc`, notify while hidden, review tokens, scroll reveal.
- `icons/`: our own SVGs (spinner, check, peek, undo, chevrons).

Run the tests with `node --test 'mods/agent-deck/*.test.js'`. On Node 24 a directory argument is
loaded as a module, so pass the glob.

## Review fixes

**F01 / D2: stale clock after reopen. Fixed by deleting our own time tracking.**
- There is no persisted `since` map and no phase/`lo`/seed reconciliation any more.
- The card's clock is its driver's:
  - For paned agents it is `agents().since`, which is live and is not reset by looking at the agent.
  - For the rest (paneless roots, sub-agent drivers) it is `hc get <t> --json` `status_ms`. This is kept in memory
    under the **episode** key `address@created_ms|word|turn`.
- `turn` rises every time the word leaves `working`, so a later run is always a new episode and fetches its own
  time. The same word coming back inside one turn (idle → blocked → idle) is also handled: each tick drops clocks of
  episodes no live terminal is in any more (`keepCurrent`).
- Cost of the change:
  - A paneless card shows no age for about 1 s after the deck opens, until its fetch lands.
  - "No status" cards show no age at all, because there is no core time for "never reported".
  - A card with no clock yet sorts as if it started now.

**F02: an old failure clears a newer pending review. Fixed.**
- Each write gets a token. `finishReview` only touches the pending entry with the same token.
- The echo timeout (5 s) starts when the write **finishes**. A write still in flight never times out.
- Only one write per terminal can be in flight. Review/Unreview is refused while one is pending (the card shows
  "Saving…").
- A write that succeeded but never echoed raises the "Review not saved" toast.
- Tested in the model and through `Deck.review()` with deferred `hc` promises.

**F03: per-terminal state keyed by address. Fixed.**
- Everything is keyed by incarnation `address@created_ms`: cards and selection, pending writes, hover, expand state,
  and clocks (the episode key embeds it).
- Pending entries and clocks of incarnations that are gone are dropped.
- `hc get` answers are filed under the `created_ms` in the answer, so a reused address cannot inherit an old time.
- A review write is skipped (with the error toast) if, at dispatch, the address no longer holds the incarnation the
  card was built from.

**F04: loose label parse. Fixed.**
- `deck.reviewed` counts only if it is a whole decimal integer matching `^\d+$` and is a safe integer. Anything else
  counts as unreviewed.

**F05: blocked children hidden past six rows. Fixed.**
- A collapsed card keeps every blocked or failed descendant, plus the rows above it (so the indents stay true). It
  then fills up to 6 rows in tree order.
- If more blockers than that exist, all of them are still shown.
- "N more" is a toggle: click it, press `e` on the selected card, or send `agent-deck.expand[:addr]`. Expanded, the
  card shows every descendant and a "Show fewer" row. The footer shows the `e` hint when the selected card can expand.
- Every child row jumps or peeks on click, as before.

**F06: keyboard selection not kept in view. Fixed.**
- Each lane's scroll list and the narrow list have a `ScrollHandle`. Moving the selection, and the selection change
  after a review, call `scroll_to_item`.
- `scroll_to_item` only reveals direct children, so the narrow list is now one flat list. Each card sits in its own
  padded row next to the lane headers, instead of in one wrapper per lane.
- New command `agent-deck.move:<up|down|left|right|h|j|k|l>` runs the same path as the keys. It is also how the
  scroll was verified live, since keys cannot be injected.

**F07: undisplayable ancestors swallow live descendants. Fixed.**
- Parent links are taken over live terminals only.
- Parent cycles (including self-parenting) are cut at the oldest member by `created_ms`, then address. That member
  becomes the top.
- A terminal becomes a card when it can be one and no ancestor is a card. So:
  - Workers under a cleared agent or under a plain shell are promoted.
  - A silent terminal *between* a card and a worker stays a child row, so the worker keeps its place in the tree.

**F08: hidden copies keep notifying. Fixed.**
- The 30 s redraw timer is gone.
- The one 1 s tick does two kinds of work:
  - Always: settles pending writes and drops stale clocks. This is cheap and touches only memory.
  - Only while `window()?.visible !== false`: fetches clocks and agent names, and redraws. It redraws only when a
    pending write settled or a shown age string actually changed.
- So a hidden window gets no redraws and no `hc` calls. A shown deck redraws about once a minute for ages.
- **Judgment:** the timer is not cancelled and restarted. Gating inside the tick is the same work at one comparison
  per second, and it needs no restart path. `visible` is false only for a hidden or covered *window*. A deck tab
  behind another tab still ticks, but redraws only on minute boundaries.

**F12: storage writes in render. Fixed by removal.**
- The deck no longer uses `localStorage` at all (see F01).
- `render()` performs no storage writes and no `hc`/`exec` calls. `main.test.js` asserts this.

**D1: lane order wrong under QuickJS. Fixed.**
- Each lane is sorted on its own with `laneComparator(lane, now)`, a total order:
  1. rank;
  2. clock (oldest first in Needs you / To review, newest first in Working / Idle);
  3. `created_ms`;
  4. key.
- Tests:
  - Shuffled input must give the same lanes.
  - Antisymmetry and transitivity are checked over real cards.
  - A hand-written insertion sort must agree with the result, so nothing depends on V8's sort.

**D3: "No status" unreachable on 0.1.20. Fixed with a new signal.**
- `program.agent` is false until an agent first reports, so it cannot be used.
- The deck instead asks `knownAgents()` once, from the first visible tick and never in `init`/check. It treats a
  paned terminal as a silent agent when it has never reported (`reported !== true`) and one of these matches a known
  agent:
  - its pane `program.key`;
  - the basename of its foreground `argv[0]`;

  The known names are each agent's `key` and the basename of its `run[0]`.
- Verified live: a compiled sleeper named `claude`, paned, never reporting. It has `program: {key: "claude", agent:
  false}` and showed as "No status" with the Claude Code icon, sorted last in Needs you.
- Not checked: a real Claude/Codex at its trust prompt. Workers may not start agents.

**D4 (nit): stranded-task WARN.** `init` returns after the fields when `checking()` is true. `herdr-app check` now
passes with no WARN.

**D5 (nit): dev files in the installed copy.**
- I removed `model.test.js` and `NOTES.md` from the installed folder by hand.
- `scripts/install.sh --no-keys` does **not** remove them, contrary to the report: rsync `--exclude` also protects
  excluded files on the receiving side from `--delete`. That script belongs to another worker; it would need
  `--delete-excluded` or an explicit cleanup.

## Deviations from DESIGN.md

1. **Popup height.** A popup sizes to its content, and `overlay.height` only caps it. A scroll container inside a
   content-sized popup measures 0 tall.
   - Every card row has a fixed height, so `main.js` computes the body height from the cards.
   - It caps the body at 80% of `window.viewport_size()` (divided by zoom). Lanes scroll past the cap.
2. **Clock per card phase.**
   - The time counts from the status change of the terminal that decides the card's phase:
     - a blocked or failed descendant, else the root if it is working;
     - else a working descendant, else the root.
   - A card in To review always counts from the root, so its age means "finished N ago" even while a child still
     works.
   - done and idle are separate words to core, but `agents().since` does not move when someone looks at the agent,
     so reviewing or glancing never resets a paned agent's clock.
3. **"No status"** requires `reported !== true` and a known agent program (D3). A paned agent that sent
   `state=clear` is not a card, but its reporting descendants are (F07). These cards sort after real blockers.
4. **Title fallback** adds the first line of an `hc run` launch prompt (the last `argv` element) before the program
   name. This helps sub-agents promoted to cards.
5. **Sub-agent rows** draw `done` like `idle` (a ring): a child's done is news for its parent, not for you.
6. **Review moves the selection** to the next card in the same lane. If it was the last card there, the selection
   follows the card into Idle, so Unreview is one key away. The new selection is scrolled into view.
7. **"Mark all reviewed"** shows only when two or more cards are reviewable.
8. **Peek closes the popup**, because the peek overlay opens over the tab and the popup would cover it. In a tab or
   pane the deck stays.
9. **`setAgentOrder` is not called.** The shipped agents sidebar calls it on every render, and the two would fight
   while both are shown.
10. **Commands.** `nextCommand()` accepts:
    - `focus`;
    - `move:<dir>`;
    - `jump`, `review`, `peek`, `expand`, each with an optional `:<address>`.

    They reach shown copies only. Keys `↑↓←→`/`hjkl`, Enter, `r`, `p`, `e` go through the same `command()`.
11. **The selected card shows its age as well as its actions.** Before, the actions replaced the age (a
    live-verification observation).

## Known gaps

- Key presses cannot be injected in the live app. The key handler only maps keys to `command()`, which was driven
  live through `herdr-app do agent-deck.<command>`.
- Whether Claude Code fills `kind` / `msg` when blocked is still open on the platform side. Fakes do.
- The popup takes the keyboard when it opens, as the picker does. Opening it while typing sends `r` / `p` / `e` /
  Enter to the selected card.
- `herdr-app check` writes `jsconfig.json` and `gpui-kit.d.ts` into the installed folder. `install.sh` leaves them.
- Older builds left `since` maps in `data/agent-deck/store*.json`. This build never reads or writes them. I did not
  delete them, because they are outside the folders this work may edit.

## Verified (2026-12-06, live app 0.1.20, installed with `scripts/install.sh --no-keys`)

- `node --test 'mods/agent-deck/*.test.js'`: 49 pass.
- The suite was checked against reverted fixes (mutation check). Each fix was undone in turn, and in every case the
  matching test failed:
  - the visibility gate;
  - the token check;
  - the in-flight timeout;
  - the `checking()` guard;
  - the old single cross-lane sort.
- `herdr-app check ~/.config/herdr-app/mods/agent-deck`: passes, with no stranded-task WARN.
- Live scenario in a `DeckTest` tab, with 30 fakes from `scripts/fake-agent.sh` plus a paned sleeper named
  `claude`. Screenshots are in `<scratch>/shots/`; they show the person's
  terminals, so keep them private.
  - `01-tab.png`:
    - Needs you holds 15 cards and overflows. Blocked 1–12 are in start order in Herdr's engine (D1).
    - To review is oldest first. Working is newest first.
  - `02-scrolled.png`: `move:down` ×14 scrolled the Needs you lane to the selected last card (F06, wide). It also
    shows:
    - "Parent with nine workers" with five working rows plus the blocked 9th child, then "3 more" (F05);
    - `zz-orph`, a blocked child of a cleared root, promoted to its own Sign-in card (F07);
    - `zz-silent` as "No status" (D3).
  - `04-expanded.png`: `expand` showed all nine children and "Show fewer". The footer shows `e fewer`.
  - `05-narrow.png` / `06-narrow-scrolled.png`: two extra split copies under 900 px render the stacked list.
    `move:down` ×17 scrolled the flat list down to "Done 1" in To review (F06, narrow).
  - `07-reviewed.png`: `review:t4v` moved Done 1 to Idle. `hc get` showed `deck.reviewed=1` (turn 1). Running it
    again removed the label, leaving only `deck.fake=1`.
  - `08-reopen.png` (D2): with the tab closed, `zz-w1` ran done → working. On reopen it showed `<1m` and "second
    run", sorted first in Working, while the other fakes showed `1m`.
- Cleanup:
  - `fake-agent.sh clean` removed 30 fakes. The paned sleeper was killed and removed with `hc`, and its scratch space
    disappeared.
  - The DeckTest tab and both splits are closed.
  - `herdr-app status` is back to the starting space, tab and focused pane, with `overlays: []` and `errors: []`.
