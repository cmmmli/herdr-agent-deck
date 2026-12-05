# Agent Deck: design

A personal agent dashboard for the Herdr app, built as one native mod (`agent-deck`).
Evidence for every platform claim here is in `docs/research/platform.md` (local, verified) and
`docs/research/prior-art.md` (other people's mods). Read those before changing the design.

Built against herdr-app 0.1.12 / hc 0.1.18. An update (0.1.20 / 0.1.23) is pending on this
machine; re-verify the "Platform facts we depend on" list after it lands.

## The problem

With several agents in parallel the person loses track of: which agent waits on them, what each
is doing, and whether finished work has actually been looked at. Herdr's sidebar answers the
first in one 240px line per agent, and its `done` turns `idle` the moment the tab is glanced at,
so "I saw it" and "I checked the result" are the same thing.

## Three separate axes

| Axis | Owner | Source | Values |
|---|---|---|---|
| Run state | the agent | core status (OSC 7501): `terminals()[i].status` + `report.kind/msg` | working, blocked (permission / question / auth), error, at rest (idle or done) |
| Review state | the person | terminal label `deck.reviewed=<turn>` written by this mod | unreviewed (`turn > reviewed`, turn > 0), reviewed |
| Task context | agent / person | `title` (agents set it), tab name if named, launch prompt in `argv` for `hc run` children, optional labels `deck.task`, `deck.wait` | free text |

Herdr's own seen state (`herdr.seen`, `agents().status === "done"`) is read only as a "new" dot.
We never write `herdr.*` labels.

Review state lives in a core label because it is the only store that is per terminal, shared by
every client, survives app and core restarts, and disappears with the terminal (no GC). A new
turn makes `turn > reviewed` true again, so finished work resurfaces by itself.

## Lanes

A card is a **root agent**: a live terminal that reports status and has no live parent.
Its lane, first match wins:

1. **Needs you**: root is `blocked` or `error`, or any live descendant is `blocked` / `error`
   (the card says which child). Also: a paned terminal whose program is a known agent but has
   never reported a status (it may sit at a startup/trust prompt, which reports nothing); shown
   muted as "No status".
2. **To review**: at rest, `turn > 0`, and `turn > deck.reviewed`. With `deck.wait` set, the
   card shows "Waiting on: …" and sorts last in this lane.
3. **Working**: root is `working`, or at rest while a live descendant is `working`.
4. **Idle**: everything else (reviewed, or never worked). Dim; folded when narrow.

Sub-agents (terminals started with `hc run`, `parent` set) are not cards. They are rows inside
their root's card: name, status glyph, current `report.msg`. Their `done` is news for the parent
agent, not the person, so they carry no review state. This keeps the person's unit of
management at "one card per thing I started", however many workers it fans out to.

Order inside a lane is stable: by the time the card entered its current run state, oldest first
in Needs you and To review (longest-waiting on top), newest first in Working and Idle. Looking at
a card never reorders it.

## Card

```
[icon] Title of the task                         12m
       repo · branch · Claude Code (opus)
       ▸ status line (see below)
       ├ dash-web   ◌ Searching for …
       └ dash-api   ! approve Bash: …
                                   [Review ✓] [Peek]   (on hover / selection)
```

- Title: `deck.task` label, else a telling `title` (same filter as the shipped `agents` mod),
  else named tab, else terminal name, else program name.
- Meta: repo (basename of live cwd: `panes().cwd`, else `foreground.cwd`), branch
  (`panes().branch`), program name, `--model` value when present in `foreground.argv`.
- Status line: blocked → `Approval|Question|Sign-in|Failed` + `report.msg`; working →
  `report.msg`; at rest → `deck.wait` if set, else `report.msg` if any.
- Time: how long in the current run state. Seeded from core `status_ms` (`hc get`, because
  `terminals().status_ms` is null in mods) and tracked on word changes; persisted in
  `localStorage` keyed `address@created_ms`. done and idle count as one state.
- Never shown: anything we would have to guess. No progress percentages, no screen scraping in
  the MVP.

## Actions

- Click / Enter: jump. Paned terminal → `pane.focus {pane}`; paneless child → `terminal.peek`.
  In the popup, jumping closes it.
- Review ✓ (`r`): `hc label <t> deck.reviewed=<turn>`. In Idle, the same control un-reviews
  (`deck.reviewed=`). Optimistic: the pending value shows at once and is dropped (with an error
  toast) if the label has not echoed back. "Mark all reviewed" in the To review header.
- Peek (`p`): `terminal.peek`, no context switch.
- Keyboard (popup and focused pane): arrows or `h j k l` move the selection, Enter jumps, `r`
  reviews, `p` peeks, Esc closes the popup.

## Where it lives

One mod, two hosts, chosen by `props().overlay`:

- **Popup** on `cmd-shift-a` (`keys.json`: `"cmd-shift-a": "mod.open:agent-deck"`): the daily
  entry point. Open, see, jump, gone. Nothing in the user's layout changes.
- **Tab / pane**: `herdr-app do tab.new --name Deck --mod agent-deck` for a board that stays.

Width decides the shape: ≥ 900px four columns side by side (Needs you, To review, Working,
Idle); narrower, one column of sections in the same order with Idle folded.

A header line always summarizes: `2 need you · 3 to review · 4 working · 1 idle`.

Attention when the deck is closed is left to Herdr (toast + sound on blocked and on done while
not looking, sidebar "Needs you"). The deck does not post duplicate notifications. An always-on
counter (floating pill in a cloned layout) is a later, opt-in step because it changes the
user's layout.

## Self-report labels (optional, for agents and orchestrators)

Any agent can describe itself with `hc label $HC_TERMINAL_ID …`:

- `deck.task=<short task name>`: overrides the title.
- `deck.wait=<who/what>`: at rest but waiting on something other than the person
  ("PR review by sam", "CI"). Cleared by the agent with `deck.wait=`.

The deck works with neither. No files, no ledger: the Home repo stays the place for tasks and
knowledge; Herdr labels carry only live, per-session facts.

## Platform facts we depend on

- `terminals()` returns full records live: `status`, `report{kind,msg}`, `turn`, `labels`,
  `parent`, `title`, `created_ms`, `foreground{argv,cwd}`, `program`, `state`.
- `agents()` lists paned agents only, with `pane`, `space_name`, `focused`, seen-aware `status`.
- `panes()` gives live `cwd` and `branch`.
- `hc label` from a mod works (~13ms) and echoes into `terminals()` shortly after, not in the
  same render.
- `render()` re-runs on every live change, including `msg` ticks: keep it cheap, no I/O.
- `herdr-app check` runs `init` with real I/O and empty live data: `init` must not write.
- Hot reload does not follow symlinks: install by copying.
- Mods cannot use HTML/CSS/setTimeout; animate with `.spin()` / `.frames()`.

## Not in the MVP

Activity timeline / history (needs an `hc events` recorder), PR/CI badges, grouping by project,
snooze, inline replies to blocked agents, screen-text previews, always-on pill, remote-machine
polish. See `STATUS.md` for the running list.
