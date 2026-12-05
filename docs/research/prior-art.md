# Prior art: agent dashboards for Herdr

Researched 2026-12-05 against herdr-app 0.1.12 / hc 0.1.18 (local). Sources are public repos,
cloned read-only, plus herdr.dev pages and two X posts. Nothing was installed or run.
"RECIPE" = the `RECIPE.md` brief every gallery layout/mod ships.

## 0. Platform facts that decide our design (official)

Sources: `~/.config/herdr-app/AGENTS.md` and `herdr.d.ts` (local, written by the app);
https://github.com/herdrdev/herdr-core (README, `schema/README.md`, `schema/hc.openrpc.json`, Apache-2.0);
https://herdr.dev/core/ ; `hc --skill`.

- **Status comes only from OSC 7501** (Program Status Protocol). Core stores what the program
  reports and never scrapes the screen. Example: `printf '\e]7501;state=blocked:app=my-agent\e\\'`.
  Claude Code supports it natively since 2.1.295, no hooks needed (classmethod article, §4).
- **Status record** (`Status` schema): `state` (`idle|working|done|blocked|error`, "words are the
  program's own"), `app`, `msg`, `kind` (`permission|question|auth`, blocked only), `progress`
  (0..100), `title`. Also `records` (several 7501 records by id) and `reported` (ever reported).
- **Terminal record** (`hc ls --json` / `terminals()`): `address`, `parent` (starter, set once),
  `labels`, `state` (`live|finished`), `status`, `status_ms` (when the word last changed),
  **`turn`** ("goes up each time the status leaves `working`"), `created_ms`, `finished_ms`,
  `exit_code`, `reason`, `cwd`, `name`, `template`, `foreground`, `keep`, `rm`.
  In mods, `terminals()[i].report` holds the 7501 record (`state/kind/msg`) and `status` is the plain word.
- **`agents()`** (mods): only terminals that report status *and have a pane*: `address, space,
  space_name, tab, tab_name, status, app, program, title, seq, pinned, focused`. No `msg`, no
  `parent`, no `turn`: join with `terminals()` by address.
- **App status model**: `working | blocked | idle | done`, where `done` = "finished while you
  weren't looking" and flips to `idle` **as soon as anyone looks on any Herdr client**. Rollup
  for tab/space: blocked > done > working > idle. Core's `error` is not an app status; the shipped
  `agents` mod maps sub-agent `error` → blocked and sub-agent `done` → idle ("the parent's done is
  the news").
- **Sub-agents** = terminals started by an agent with `hc run` (core records `parent`). They have
  no pane, are **not in `agents()`**, die with the parent unless `--outlive-parent`, and the parent
  gets `<hc from=…>` notes. `hc wait --children any` = "parent's unseen news (turn ended, blocked,
  error, exited)". Claude Code's in-process Task subagents are *not* terminals and are invisible.
- **Labels**: `hc label <t> k=v` (`k=` removes), filterable (`hc ls --label`), pushed as `labels`
  events, visible to every client/machine, gone with the terminal. Herdr itself uses
  `herdr.space`/`herdr.tab` (placement) and `herdr.pinned` (pin). Labels are the only
  cross-client, persistent, per-agent store a mod can write.
- **TabInfo** (per tab): `status`, `settled`/`settled_at` (`tab.settle`: put away *on this screen
  only*, auto-returns when shown or when an agent in it needs the person), `changed_at`,
  `working_since`.
- **Events**: `hc events --json` / `events.subscribe`: `created, status{status,records,reported,status_ms},
  turn{turn,state}, title, labels, finished, removed, lost, restarted, foreground`. Mods don't need
  this (render re-runs on live-data change); an external recorder does.
- **Mod API bits we'll use**: `setAgentOrder()` (makes `agent.next/prev` follow our list),
  `run("agent.focus",{terminal})`, `run("terminal.peek",{terminal})`, `terminal.pin`,
  `tab.settle/unsettle`, `notify({…, action})`, `playSound`, `shared/setShared`, `localStorage`,
  `hc([...])`, `exec`, `nextCommand()`, `openOverlay`.

## 1. Herdr Board layout (herdrdev, official example)

- https://herdr.dev/layouts/herdrdev/board/ ; source
  https://github.com/herdrdev/herdr-layout-examples/tree/main/board (Apache-2.0; README says
  "examples, not official layouts … expect rough edges"). `mods/board/main.js` is 80 lines.
- **What**: whole-window layout. 100px header (active space name, "N agents across M spaces", dead
  chips), 355px board of 4 equal columns **Needs you (blocked) / Working / Done / Idle**, then the
  active tab's live terminals below with custom 28px pane headers.
- **Data**: `agents()`, `spaces()`, `panes()` only. No `hc`, no exec, no files.
- **State model**: raw app status → column. "Age" = time *this copy* first observed the current
  status (in-memory `observed[address]`, 30s redraw timer), explicitly "not the agent's actual
  work duration", lost on restart.
- **UI/interaction worth stealing**: one mod, several roles via `props().role` (header / board /
  rail / pane header) so one file draws every region; card = 3px status stripe + program icon +
  address + tab name + space + age; hover tints border with status colour; click =
  `agent.focus` (board stays global, workspace below follows); `setAgentOrder` in column order so
  next/prev-agent keys walk the board; layout block `content: { tab: "active", pane: {…header:{mod}} }`
  to embed live terminals under a dashboard.
- **Avoid**: hardcoded palette (ignores theme); decorative non-working chips/"+"; fixed-height board
  starves terminals; no sub-agents, no `msg`, no review state — Done collapses into Idle the moment
  you glance at the agent.
- **Reuse**: Apache-2.0, trivially small; fine to copy structure with attribution.

### 1b. Threads layout (same repo) — the most relevant official example

- https://github.com/herdrdev/herdr-layout-examples/tree/main/threads (Apache-2.0).
- Tabs as inbox "threads": **Pinned** first, then open work, then folded **Snoozed** and
  **Settled** shelves. Hover → snooze (1h / Tonight 19:00 / Tomorrow 09:00), pin, Settle. A
  blocked/done update wakes a snoozed thread early. "Quiet, unselected rows fade; activity does not
  reshuffle the open list" (stable ordering by tab id).
- State: pins/snoozes in `shared("t4.pins"|"t4.snoozed")`; settle uses native `tab.settle`.
  Uses `TabInfo.working_since/changed_at` for durations.
- Avoid: its details card has a known build error; much hardcoded colour; several panels poll
  every 3–5s even hidden.

## 2. Gallery survey (herdr.dev/mods + herdr.dev/layouts)

Gallery scraped 2026-12-05: 880 entries (565 mods, 315 layouts), from https://herdr.dev/mods
(`data-*` attributes). Relevant ones, read from their RECIPE/code:

| Name (owner) | Kind | What's reusable | License |
|---|---|---|---|
| **T3 Inbox** (JinJieBeWater) [repo](https://github.com/JinJieBeWater/herdr-t3-inbox), spec in [herdr-t3](https://github.com/JinJieBeWater/herdr-t3/blob/main/docs/internals/specs/inbox.md) | sidebar mod | Best state model found; see §2.1 | Apache-2.0 |
| **Needs you** (kcchien) [repo](https://github.com/kcchien/herdr-needs-you) | sidebar block | Blocked-only cards with last 8 screen lines (`hc read` every 2s while blocked), inline reply via `hc send --force`, Go/Peek; block shrinks to 34px when empty (never hide it: hidden mods never start) | none (no license) |
| **Space agents** (adamentwistle) [repo](https://github.com/adamentwistle/herdr-space-agents) | sidebar mod | Spaces with agents folded by status + global "waiting on you, oldest first" list; reason line = report `msg`, else `kind` ("needs permission", "has a question", "needs a sign-in"); agent counts as its most urgent sub-agent; `cmd-shift-u` = oldest blocked; Claude context % from `~/.claude/sessions/<pid>.json` + transcript tail | MIT (derives from Apache-2.0 shipped mods) |
| **Agent Board** (JacobAtchley) [repo](https://github.com/JacobAtchley/herdr-addons/tree/main/agent-board) | dialog + layout | 4 columns; time-in-status persisted in `localStorage`; "last thing it said" via `hc read --lines 40` every 4s, one agent at a time, with heuristics stripping Claude/Codex chrome; blocked → last line ending in `?` | MIT |
| **Herdboard** (TJbarros) [repo](https://github.com/TJbarros/herdboard) | layout | Theme-following board; "stuck?" chip after 30 min working; hover Peek / Pin (`terminal.pin`) / Put away (`tab.settle`); ages from `working_since/changed_at` when the agent is alone in its tab; very defensive screen-reading budget (≤2 reads globally, 5s cooldown, drop stale results by `turn`/`seq`) | Apache-2.0 |
| **Asks** (sachin-philip) [repo](https://github.com/sachin-philip/herdr-agent-ask) | layout | Every question as a card; identity `address:turn:hash(msg)`; parses Claude Code reports: `kind:question, msg:"answer: <q> (<opt> · <opt>)"`, `kind:permission, msg:"approve <Tool>: <target>"`, `kind:auth`; `state:error` → "Continue" card; answers via `hc keys`/`hc send`, delivery confirmed by `turn` advancing; optional `claude -p --model haiku` classifier for idle turns that end in a question | MIT |
| **Attn next** (iml885203) [repo](https://github.com/iml885203/herdr-mods/tree/main/attn-next) | popup | cmd-tab-style "jump to next agent that needs you": blocked > done > working > idle | MIT |
| **Desktop notifications** (benjaminsicard) [repo](https://github.com/benjaminsicard/herdr-mods/tree/main/desktop-notifications) | 0px block | Herdr's attention rule: blocked always alerts; working/blocked→done/idle alerts only if not looking (window active + agent's tab shown); first read only records (no startup storm); sub-agents never notify; `terminal-notifier -group` per agent, removed when it goes back to working | none |
| **Agents with unread marks** (sachin-philip) [repo](https://github.com/sachin-philip/herdr-marks-as-unread) | clone of `agents` | Manual "come back to this" mark stored as label `herdr.mark=unread`; cleared on focus; dedup in-flight label writes | MIT |
| **Agent graph** (armedi) | panel | see §3 | none |
| **Herd** (adamentwistle) [repo](https://github.com/adamentwistle/herdr-herd) | panel | Orbit map of a Claude session's workers (tree from `parent` in `hc ls --all`, Claude Task subagents from `~/.claude/projects/*/<session>/subagents/*.jsonl`), per-agent 30-min activity ribbon, red count on a tab-bar button even when closed | MIT |
| **Agent Flow** (MarcozVD) [repo](https://github.com/MarcozVD/herdr-agent-flow) | panel | Map + sequence-diagram Timeline of agents and `hc send` messages; transcripts via a Node `scan.cjs`; "There are no percentages" (honest progress) | MIT |
| **Over9k** (herunan) [repo](https://github.com/herunan/herdr-over9k) | layout + mods | Per-prompt timeline from Claude `.jsonl` (duration, tokens, files changed, commands) | MIT |
| **Corral** (martinkozle) [repo](https://github.com/martinkozle/herdr-corral) | layout | Task cards that *contain* agents, with PR/Jira links the agents printed and a prompt-cache countdown | MIT |
| **Kanban** (dougcunha), **Agent board** (billkiddo), **Agent Board** (Jameson13B), **Agent Columns** (elied-dev), **Board/Slate** (jkuepker) | layouts | Same status-column idea; dougcunha adds a "Waiting" column and hideable/reorderable columns; elied-dev adds Failed/Archived; jkuepker's Board reads an external orchestrator's `state.json`/`events.jsonl` | various |
| **Shepherdr** (eliasstravik, ★1113) [repo](https://github.com/eliasstravik/shepherdr) | web app + Herdr layout | see §5.3 | MIT |

Not relevant despite matching keywords: git/PR panels (Redline, gitview, PR Flow, GitHub), Mission
Control suite (tracker boards, not agent state), Slack, Vitals, themes.

### 2.1 T3 Inbox — the reference state model for "done but unreviewed"

- Sections: **Pinned** + **Active** cards on top (blocked first, then "when the work returned to
  the person"), then bottom-anchored folded shelves **Working**, **Snoozed**, **Settled**.
- **Settle** = the person's "reviewed, put away". Stored as a **terminal label
  `settled=<ms>:<turn>`** (and `snoozed=<wake ms>`), so it survives restarts, is shared across
  windows/machines, and ends with the terminal. New work (turn advances / status leaves idle)
  brings it back automatically. No auto-settle; settling never touches the process.
- Rules worth copying verbatim: treat `done` and `idle` as one when tracking change times
  ("looking is not news"); a finished run stays in Working for **2s grace** so quick continuations
  don't flicker (Shepherdr uses 20s); "looking at a card never reorders it"; blocked corner says
  Approval / Input / Failed from `report.kind` / error; Undo toast (5s) for Settle; snooze wakes
  early on blocked; `agent.next` walks cards in shown order.
- Pitfalls it documents: `hc label` takes ~0.65s to echo back in `terminals()` → keep an optimistic
  pending value, drop it on failure with an error `notify`; on slow remotes label writes can land
  out of order; `terminals()[].status_ms` is only "as of app start" (fallback only); sub-agents
  without a pane aren't in `agents()`; a moving card gets no pointer-leave → clear hover state on
  Settle; hover style reaches text not `svg`; Herdr can't scroll a plain list from code.
- Storage taxonomy (herdr-t3 `docs/internals/storage.md`): terminal label = facts about one agent,
  all clients; `shared()` = cross-mod on this machine; `localStorage` = one mod copy's UI state
  (folds, filters); memory = this run only. We should adopt the same split.

## 3. Agent graph (armedi)

- https://herdr.dev/mods/armedi/herdr-mods--agent-graph/ ; RECIPE
  https://github.com/armedi/herdr-mods/blob/main/agent-graph/RECIPE.md . **No LICENSE file**
  (GitHub reports none) → all rights reserved; read for ideas, don't copy code.
- **What**: side panel drawing the shown tab's spawn tree left→right (Root, Depth 1, Depth 2…),
  216×76 cards (title, status word, duration · address · program · command), 1.5px links coloured by
  child status, column headers `k/n done · N working · N failed`. Live card click → `terminal.peek`;
  finished card click → resume that exact Claude/Codex/… session in a new tab (`resume.py` matches
  `~/.claude/projects` etc. by folder + start time).
- **Data**: live `terminals()` + `parent`, plus a **background recorder** (`recorder.py`, launchd)
  that follows `hc events --json`, re-reads `hc ls --all --json` every 15s, and writes
  `~/.local/share/herdr-agent-graph/history.json` (14 days, ≤1500 old records, <900 KB so
  `readTextFile`'s 1 MiB limit holds; atomic temp+rename; flock). Mod watches it with `watchFolder`.
- **State model**: live data wins over the record; finished: `stopped` (killed), `done` (exit 0),
  `failed (N)`, else `ended`; records keyed **`<address>@<created_ms>`** because addresses are reused
  after `hc rm`.
- **Steal**: the event-recorder pattern for history beyond the core's lifetime; the key scheme;
  "one coordinator pass at a time over one snapshot, newer pass wins, equal result publishes
  nothing"; card budget (≤28 native cards — the app interrupts frames that build too many
  elements); render = cheap key comparison only, all work in `cx.spawn`.
- **Avoid / pitfalls it found**: `render()` fires on every live change *including title ticks*
  and is the only signal; never `cx.notify`/`set_props` from render; `on_size_change` must ignore
  same-size reports or it loops; zero-height bordered div paints nothing; a fresh mod copy is cold
  and can stall the window for seconds → keep one long-lived copy in the layout (hidden stack
  child) rather than reopening an overlay; `<mod>.<command>` reaches shown copies only, so the
  opener must live in an always-shown mod; recorded runs match tabs *by name* and unnamed tabs are
  "1","2" → misattribution; keys need to be scoped `layout:<name>`.

## 4. Classmethod: self-made Inbox panel

- https://dev.classmethod.jp/articles/reona-herdr-app-herdr-core/ (2026-11-04; Herdr app 0.1.8–0.1.12,
  herdr-core 0.1.14–0.1.16). Article licence not stated; code is ~180 lines, reimplement rather than copy.
- **Inbox mod** (`mods/inbox`, `place: right`, later swapped into a `layout.clone` of `main`
  replacing the `agents` block): **Needs you** (blocked cards, can't be put away) → **Finished**
  (done+idle cards with a "Put away" button) → **Working** (one-line rows with spinner svg) →
  folded **Put away** ("Bring back"). Put-away addresses in `localStorage`; `sweep()` un-puts-away
  any agent that goes working/blocked again and forgets closed ones; `since` map keyed by address
  with done/idle merged; newest-first; `setAgentOrder(needs, finished, working, away)`; remote
  agents get a machine chip (address `machine/tN`).
- **Findings worth keeping**: Claude Code reports status with no hooks; the first-run **folder
  trust prompt reports no status** (stays null, never `blocked` → invisible to every dashboard);
  logged-out remote agent reports `{state:"blocked", kind:"auth", msg:"Login expired · Please run
  /login"}`; **`hc machine rename` made remote statuses disappear** from the app until renamed back;
  `hc read` on a Claude Code pane sometimes **stalls ~2.5s** (unexplained); shipped `main` layout
  can't be edited → `layout.clone`; app telemetry is on by default (`"telemetry": false`).
- **Weakness**: put-away state is per mod copy (`localStorage`) — another layout/window doesn't
  see it, and it is keyed by address (reused after `hc rm`).

## 5. Tatsuhiko Miyagawa: Chief of Staff + Agent Board

### 5.1 What is verified

- X, 2026-10-23 (https://x.com/miyagawa/status/2113515792948158772, text fetched via fxtwitter API):
  for ~a month he keeps **one agent he always talks to ("Chief of Staff")** in the same session
  (occasional `/compact`); needed work is launched as other agents **in herdr**, and the CoS keeps
  track of all of them. Tagged #rebuildfm (has a video attachment, not watched).
- X, 2026-10-29 (https://x.com/miyagawa/status/2115737434868846700, quoting the above): agent
  management is herdr, but as agents grow he loses track of **which needs him and what each is
  waiting on**, so he **built a Kanban-like web UI** himself ("faster to build what you want than
  learn someone's tool"). Screenshot (`pbs.twimg.com/media/HVybnkva4AAIsfI.jpg`) shows
  "Agent Board", dark, list grouped into sections:
  - header summary: `2 need you · 3 waiting · 2 working · 1 idle · chief-of-staff working` and
    `updated 6 seconds ago`;
  - **NEEDS YOU** rows: name (`api-deprecation`), bold ask line prefixed `you:` ("you: pick a
    sunset date (Dec 1 or Jan 15) for the v1 endpoint"), dim task description, PR link + CI/review
    state (`webapp#1291 CI 4/4`, `draft`), ticket id (`WEB-398`), age (`12m`);
  - **WAITING ON OTHERS**: ask line prefixed with *who* ("sam: review webapp#1277",
    "priya: approve infra#88") + PR state (`changes requested`, `approved`);
  - **WORKING**: task title, PR (`CI 1 failed`), "working";
  - **IDLE**: task + ticket + age.
  Names in the shot look like demo data.
- Rebuild.fm: ep. 430 (Aug 2026, https://rebuild.fm/430) has a "Herdr" chapter at 28:24; ep. 435
  (2026-11-05, https://rebuild.fm/435) links herdr.dev under "AI エージェント" (2:01:40). Show notes
  only; audio not reviewed. No blog post on https://miyagawa.co/blog about it.

### 5.2 What could not be found

- **No Herdr app mod port of his board** was found: not in the 880-entry gallery (no owner
  `miyagawa`, no blurb match), no `miyagawa/*` GitHub repo matching herdr/agent/board, GitHub code
  search for "WAITING ON OTHERS"/"Waiting on others" + herdr returned nothing. His board's data
  source is unknown; "waiting on sam/priya" and "you: …" asks are not derivable from OSC 7501, so
  they almost certainly come from the CoS agent (a ledger or self-reports) plus `gh`.

### 5.3 Related public Chief-of-Staff kits (what a CoS-fed board can read)

- **ngratin/herdr-cos** (MIT, hc 0.1.21) https://github.com/ngratin/herdr-cos : prompts only.
  CoS never works itself; starts Staffers with `hc run --bg --outlive-parent --name <topic>
  --label cos.topic=<topic>`; file ledger `workspace/ledger.md` (table: Topic, Summary, Staffer,
  **Status = Preparing / Working / CoS reviewing / Waiting on user / Done / Cancelled**, Latest
  brief, Last updated) + "Waiting on the user" section; briefs/reports as files; reconciles ledger
  vs `hc ls/get` on startup; separate reviewer Staffer; distinguishes "verified / unverified /
  reviewed". → A dashboard can join `cos.topic` labels with the ledger.
- **t2y/chief-of-staff-agent-skill** (MIT) https://github.com/t2y/chief-of-staff-agent-skill :
  targets **herdr TUI 0.9.5** (`herdr workspace/tab create`), not herdr-core. Worker states
  `working | blocked | plan | review | done | evaluated` reported via `csa report`; plan needs human
  approval; an evaluator agent grades work before it reaches the human as `review`.
- **Shepherdr** (MIT, ★1113, herdr-core ≥0.1.17) https://github.com/eliasstravik/shepherdr :
  browser mission control; task sections **Needs you** (with *Ready for review* under it) /
  **Working** / **Up next** / **Done** (= accepted). `core/tasks.js place()` is a dense rule set:
  quiet agents stay Working for `GRACE_MS = 20000`; "said ready but not at rest" (background job,
  helper still working) stays Working; back to work after ready → "Working again", no Accept until
  ready again; trust prompts detected off-screen because they report no status; PR wait reasons
  ("Checks running", "In merge queue") keep it Working; failing checks become Needs you. Glance feed
  sends urgent changes at once, others ≤1/min. Heavy (Bun service, web, plugins) — mine ideas only.

## 6. Official docs on mods, OSC 7501, labels, parent/sub-agents

- Mods/layouts/gallery/RECIPE format: local `~/.config/herdr-app/AGENTS.md` (also
  https://github.com/herdrdev/herdr-app/blob/master/defaults/AGENTS.md). herdr.dev/guide is only a
  prompt list pointing at that file; its first example prompt is literally "a layout where my
  agents are cards in columns: needs you, working, done".
- OSC 7501: no standalone protocol spec page was found. What exists: herdr.dev/core ("open Program
  Status Protocol", `state=…:app=…` example), herdr-core README "Status comes from the program",
  `schema/README.md` § Status/Events, and the `Status` JSON schema (fields in §0). Encoding of `msg`
  (Space agents' RECIPE says it must be base64 or it's dropped) is **third-party, unverified**.
- Labels/parent/sub-agents: herdr-core `docs/commands.md` (`hc label`, `hc run --parent/--no-parent/
  --outlive-parent/--no-notify/--rm`, `hc ls --children-of/--label`, `hc wait --children`),
  `hc --skill`, AGENTS.md "Sub-agents" bullet.

## 7. Recommendations for our dashboard (ranked)

1. **Derive state from `terminals()` joined with `agents()`/`spaces()`, not `agents()` alone.**
   Gives `parent`, `turn`, `report.kind/msg`, `labels`, finished state. Roll sub-agents up into
   their root (most urgent wins; sub-agent `error`→blocked, `done`→idle, as the shipped `agents`
   mod does) and show them nested/collapsible.
2. **Model "reviewed" explicitly as a terminal label keyed to `turn`** (T3 Inbox pattern):
   e.g. `dash.reviewed=<turn>` (or `<ms>:<turn>`). Buckets:
   - Needs you = `blocked` (sub-tag from `report.kind`: Approval / Question / Sign-in; plus `error`
     → Failed);
   - **Unreviewed** = done/idle **and** `turn > reviewed turn` (covers the app's
     done→idle-on-glance problem: glancing ≠ reviewing);
   - Working = `working` (+ grace window ~2–20s before leaving Working);
   - Reviewed/Idle = idle with `reviewed turn == turn`, folded.
   A new turn re-surfaces automatically; no sweeping needed. Use optimistic pending state for the
   ~0.65s label echo, Undo toast. Don't use `tab.settle` as the source of truth (screen-local,
   per tab not per agent) — optionally mirror into it.
3. **Make the "what does it need" line first-class**: `report.msg` for blocked (Claude Code formats:
   `approve <Tool>: <target>`, `answer: <q> (<opts>)`, auth), terminal `title` (Claude sets a task
   title) for working; avoid default screen scraping (cost, 2.5s stalls, fragile). If we read
   screens at all: only for the selected/blocked card, one read at a time, drop results whose
   `turn` changed (Herdboard/Asks discipline).
4. **Add a "Waiting on others" source via self-reported labels** (Miyagawa's best idea, not in any
   Herdr mod): define a tiny convention agents/CoS can write with `hc label $HC_TERMINAL_ID`, e.g.
   `dash.task=…`, `dash.ask=you: …|sam: …`, `dash.pr=owner/repo#123`, `dash.ticket=WEB-398`. Labels
   are pushed live, cross-machine, and need no files. Optionally read a CoS ledger later.
5. **Interaction**: click = `agent.focus`; secondary = `terminal.peek` (works for paneless
   sub-agents); `setAgentOrder()` in displayed order so next/prev-agent keys walk the inbox; a
   "jump to oldest needs-you" key; header summary line like Miyagawa's
   (`2 need you · 3 unreviewed · 2 working · CoS working`); stable ordering — never reorder on look.
6. **Placement**: ship as a mod with role props (Board pattern) used by a cloned layout
   (`layout.clone main`), sidebar-sized first; keep one long-lived copy in the layout (not an
   overlay opened per use). Follow `theme()` colours.
7. **Ages**: prefer core `status_ms` / `TabInfo.working_since|changed_at`; fall back to locally
   observed time persisted in `localStorage`, keyed `address@created_ms`.
8. **Later**: history beyond core lifetime via an `hc events --json` recorder (agent-graph
   pattern); desktop notifications per Herdr's attention rule (blocked always, done only when not
   looking, no alerts on first read); PR/CI badges via `gh` with a cache (Threads: 180s).
9. **Avoid**: hardcoded palettes, dead controls, polling `hc read` for every agent, per-copy-only
   review state, keying by bare address, heavy work in `render()`, >~28 native cards per frame,
   hiding the block when empty (hidden mods never start — shrink instead).

## 8. Could not verify

- Miyagawa's Agent Board source, its data source, and any port to a Herdr app mod (none found).
- Content of the Rebuild.fm audio segments and the 2026-10-23 tweet's video.
- An official OSC 7501 wire-format spec (escaping/base64 of `msg`, `kind`/`progress` key names,
  multi-record ids). Only schema + one example line are public.
- Whether a core/app label such as `herdr.seen` exists (mentioned in passing by herdr-t3's storage
  doc; not in AGENTS.md or `herdr.d.ts`).
- Whether `terminals()[].status_ms` is reliably populated in 0.1.18 (two third-party RECIPEs report
  it null / app-start-only).
- Whether the trust-prompt-no-status and machine-rename issues (classmethod, 0.1.16) still exist in
  0.1.18.
- License of armedi/herdr-mods, kcchien/herdr-needs-you, benjaminsicard/herdr-mods: none declared
  (treat as not reusable code). Classmethod article code licence not stated.
