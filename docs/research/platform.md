# Herdr platform investigation for the agent dashboard

Scope: the locally installed herdr-app 0.1.12 and herdr-core (`hc`) 0.1.18, macOS, investigated 2026-12-05.
Sources: `~/.config/herdr-app/AGENTS.md` (shortened to AGENTS below), `~/.config/herdr-app/herdr.d.ts` (d.ts), `hc --skill`, `herdr-app --skill`, `herdr-app commands`, `hc schema` (OpenRPC), the shipped mods, the state files, and a throwaway probe mod (section E).

> **Version warning:** the running window shows "Herdr 0.1.20 and herdr-core 0.1.23 are ready — Restart". When the app restarts, AGENTS.md, d.ts and the shipped mods are rewritten. Re-check sections A–C after that restart (see F1).

---

## A. Data inventory

### A1. Sources and their fields

**`agents()`** (d.ts:156-180). Probe output, trimmed:
```json
{"address":"t11","pane":"p556a…","space":"sp6b18…","space_name":"photo-site","tab":"tb959f…","tab_index":1,"tab_name":"1",
 "status":"idle","app":"claude-code","program":{"key":"claude","name":"Claude Code","icon":"icons/claude.svg","tint":false,"tile":"#1c1d21","color":"#ffffff","shell":false,"agent":true},
 "title":"写真サイトのトップページ改修","seq":167,"pinned":false,"focused":false}
```
- `agents()` lists **only agents that have a pane**. At probe time it returned 3 entries, while `terminals()` returned 6. The sub-agents t1j and t1k (parent t1h, no pane) were missing. The shipped agents mod says so too: `mods/agents/main.js:43` "A sub-agent without a pane isn't in agents()".
- `status` is adjusted by seen state: it is `done` only while the done is unseen. t11 is `done` in core but `idle` here (section B).
- `seq` is a recency counter ("Higher = changed more recently"), not a time.
- `agents()` has no message, turn, cwd or time fields.

**`terminals()`** (d.ts:213-216: "as `hc ls --json` describes it … with `status` as a plain word, the agent's report in `report`, and `program`"). It actually returns the full `hc get` shape, not the `hc ls` summary. Probe output, trimmed:
```json
{"address":"t1h","argv":["/bin/zsh","-l"],"cols":303,"rows":66,"created_ms":1796426521702,
 "cwd":"/Users/me/dev/src/github.com/me/agent-home/notes",
 "foreground":{"argv":["claude"],"cwd":"/Users/me/dev/src/github.com/me/agent-home","name":"2.1.336","pid":1884},
 "labels":{"herdr.seen":"1","herdr.space":"sp42b9…","herdr.tab":"tb4d1e…","where":"agent-home / 1"},
 "name":null,"parent":null,"template":null,"die_with_parent":false,"keep":true,"notify":true,"rm":false,
 "state":"live","exit_code":null,"signal":null,"finished_ms":null,"reason":null,"pid":47859,"identity":"ghostty",
 "reported":true,"screen":"exact","records":{},"turn":1,"title":"Herdr Agentダッシュボード",
 "status":"working","status_ms":null,
 "report":{"app":"claude-code","msg":"調査ワーカーのどちらかが報告するまで待機","state":"working"},
 "program":{"key":"claude",…}}
```
Sub-agent example (t1j): `"name":"dash-web","parent":"t1h","die_with_parent":true,"keep":false,"labels":{"where":"agent-home / 1"}`. It has no `herdr.*` labels. `argv` is `["claude","--model","opus","--effort","high","--permission-mode","auto","<full task prompt>"]`, so **the launch task text of an `hc run` sub-agent sits in `argv`**.

- **Trap: `status_ms` is always `null` in `terminals()`**, even though `hc get --json` returns a real value for the same terminal. Probe: `terminals()` gave t1h `status_ms: null`; `hc get t1k --json` gave `status_ms: 1796480558224`. A mod that needs "working since" must call `hc(["get",addr,"--json"])` or track the time itself.
- `status` is core's raw word: `idle|working|done|blocked|error`. `error` and raw `done` appear here, not in `agents()`.
- `report` is the OSC 7501 root record: `app`, `state`, `msg`, `kind` (`permission|question|auth`, blocked only), `progress` (0-100), `title` (schema `Status`).

**`panes()`** (d.ts:182-206). Probe output:
```json
{"pane":"p9e9c…","terminal":"t1g","tab":"tb09b…","title":"デプロイ環境の選定と設計判断",
 "cwd":"/Users/me/dev/src/github.com/acme/billing-service","branch":"feat/hosting",
 "status":"idle","app":"claude-code","program":{…},"focused":false,"zoomed":false,"movable":false}
```
`cwd` and `branch` are live. A mod pane gives `terminal: null` plus `mod`.

**`spaces()`** (d.ts:82-129). Probe output:
```json
{"id":"sp6b18…","index":1,"name":"photo-site","named":false,
 "folder":"/Users/me/dev/src/github.com/me/slideshow-app","machine":null,"branch":"main","active":false,"status":"idle",
 "tabs":[{"id":"tb959f…","index":1,"name":"1","named":false,"active":true,"status":"idle","panes":2,"zoomed":false,
          "settled":false,"settled_at":null,"changed_at":1794755880843,"working_since":null}]}
```
- `tab.working_since` and `tab.changed_at` are the only time fields in the app API. They are per tab, not per agent, and null when "nothing since the app started" (d.ts:104-107), so they live only for the app session.
- Trap: `space.folder` is where new terminals start and can be stale. Here the space is named `photo-site` (from the live cwd) while `folder` is `…/slideshow-app`.

**`focused()`** (d.ts:218-226). Probe output: `{"space":"sp42…","tab":"tb4d…","terminal":"t1h","shown":null,"pane":"pa81…","agent":"t1h","cwd":"/Users/me/dev/src/github.com/me/agent-home"}`.

**`hc ls --json`** is a summary only:
```json
{"hidden_finished":4,"terminals":[{"address":"t1j","agent":"claude-code","cwd":"/…/agent-home","name":"dash-web","parent":"t1h","state":"live","status":"working","turn":0,"where":"agent-home / 1"}, …]}
```
`cwd` here is the **launch** folder. Example: t1h shows `…/agent-home/notes`, while its foreground is in `…/agent-home`.

**`hc get <t> --json`**: the full `Terminal` schema, the same as `terminals()` plus a real `status_ms` and the full `status` object (with `msg`). It also has `first_message` (schema `FirstMessage {sent, reason, started, turn}`), which is kept **only for template launches whose first message was not sent** ("retained for later inspection"). It is null or absent for normal agents.

**`hc events --json`** (schema `events.subscribe`): a snapshot `{channel, seq, terminals:[full Terminal…]}`, then JSON-RPC `event` notifications of type `created|lost|restarted|keep|finished|removed|status|turn|title|labels|size|doc`, a heartbeat every 15 s, and `missed` plus a fresh snapshot when a reader falls behind. Filters: `--terminal`, `--children-of`, `--label K=V`. Real sample (12 s capture):
```json
{"jsonrpc":"2.0","method":"event","params":{"seq":2381,"terminal":"t1j","type":"status",
 "data":{"records":{},"reported":true,"status":{"app":"claude-code","msg":"Searching for … herdr \"mod\" kanban …","state":"working"}}}}
```
Every change to `msg` emits a status event. `status_ms` changes only when the word (`state`) changes: t1k's `status_ms` stayed at its first report while `msg` kept updating. A mod does not need `hc events`, because `terminals()` is live and re-renders the mod. A mod cannot hold an open stream anyway: `exec` has a 30 s limit (d.ts:10).

**State files** (read-only for us):
- `~/.local/state/herdr-core/default/terminals.json`: the core's persisted records. They include fields the API does not expose: `last_cwd`, `program_started_ms`, `full_screen`, `news`/`seen`/`noted`/`seen_ms` (bookkeeping for parent-agent notifications, not human seen state), `printed`, and `scope`. Finished terminals (t16, t17, t18, t1c) keep their labels until `hc rm`.
- `…/docs.json`: core documents. `herdr-app` holds the spaces/tabs/panes tree (`{"herdr-app":{"value":{"spaces":[…]},"version":46}}`). The RPC is `doc.get`/`doc.set`, but the CLI has no `doc` subcommand (`hc doc` → "unrecognized subcommand").
- `~/.config/herdr-app/view.json`: this screen's selection, `tabs[*].focused/before/zoomed/settled`, and `attention: {"t11":{"word":"done","seen":true}, …}`. That attention is per screen and per terminal, and probably drives toasts and sounds. No API exposes it; a mod could only read the file with `readTextFile`.
- `shared.json`: global `shared()` keys such as `layout`, `space.colors`, `agents.sort` and `new-menu.agents`.
- `data/<mod>/store.json` or `data/<mod>/store-<hash>.json`: each mod's `localStorage`. For example, `data/agents/store.json` holds `{"changed":"{\"t11\":{\"s\":\"idle\",\"at\":…},…}"}`, the agents mod's own state-change timestamps.
- `seen.json` lists mod folders already docked once. `installed.json` holds hashes of shipped files, used to detect edits. `programs.json` is absent (built-in table only).

### A2. Dashboard needs → fields

| Need | Best source | Notes / traps |
|---|---|---|
| Task description | `terminals().title`: Claude Code sets the session title, e.g. "デプロイ環境の選定と設計判断". Then the tab name if `named`. For `hc run` sub-agents, the last `argv` element (the full prompt). | The `task` from `tab.new {task}` is not stored anywhere readable. `first_message` exists only for unsent template tasks. A shell's title is junk ("clear \| "); the agents mod filters it (`main.js:36-40`). |
| Repo / project | `panes().cwd` + `branch` (live) for paned terminals. `terminals().foreground.cwd` for sub-agents. Then `exec("git",["rev-parse","--show-toplevel"],{cwd})`, as `spaces/main.js:212` and `menu/main.js:18` do. | **Stale:** `terminals().cwd` and `hc ls` `cwd` (launch folder; t1h `…/agent-home/notes` vs live `…/agent-home`), and `space.folder`. `space.name` follows the first terminal's live cwd only while unnamed. The `where` label is written by the app (Herdr binary log strings "where label for", "seen label for"); it was accurate at probe time but is not updated while the app is closed. |
| Agent kind | `agents().app` / `terminals().report.app` ("claude-code"), `program.key/name/icon`. `foreground.argv` gives model and flags (`--model opus --effort high`). | `foreground.name` is the process name ("2.1.336" for Claude), so it is not usable. |
| Status | `agents().status` (seen-aware: blocked/done/working/idle). `terminals().status` (raw, includes `error`; use it for sub-agents). | The agents mod maps sub-agent `error`→blocked and `done`→idle (`main.js:45-48`). |
| Elapsed since work started | `hc get --json` `status_ms` (core, survives app and core restarts, changes only on a word change) while status is working. `created_ms` gives total age. | `terminals().status_ms` is **null** in mods. `tab.working_since` covers the tab and this app session only. The shipped agents mod keeps its own `localStorage` map of state→first-seen time (`main.js:75-98`). |
| What it waits for | `report.kind` (permission/question/auth) and `report.msg`, if the agent sends them. Otherwise screen text from `hc read <t> --lines 0` (section D). | No blocked agent existed during the investigation, so whether Claude Code fills `kind`/`msg` when blocked is unverified (F). |
| Last activity | `report.msg` while working. Claude Code puts the current tool description there live, e.g. "Running cd …", "Editing probe via symlink path…". `agents().seq` gives relative ordering. | No last-activity timestamp exists for a `msg` change. A mod would have to stamp `msg` changes itself; `hc events` status events carry no time field, only `seq`. |
| Parent / child | `terminals().parent` (set once at start), `name`, `template`, `die_with_parent`. `herdr-app ls` nests `sub_agents`. | Sub-agents carry only the `where` label (the parent's space/tab name), no `herdr.space/tab`. |
| Seen / unseen done | `agents().status === "done"` means unseen. Raw: `labels["herdr.seen"]` (turn last seen) vs `turn`. | See B. |
| Turn count | `terminals().turn` ("Goes up each time the status leaves `working`"). | Also present in `hc ls`. |
| first_message | `hc get` `first_message` | Only for template launches that failed to send. Mostly null. |

---

## B. done vs idle vs seen

- **Core:** `status` is the program's own word. Core has no notion of "seen" for humans. Its `news`/`seen` counters (terminals.json; the hc binary says "How many of those its parent has seen (read, get, wait, send, keys, kill)") track the parent **agent**, not the person.
- **App, across clients:** the app writes the label `herdr.seen=<turn>` on the terminal when someone looks at it. Binary strings: `labels herdr.seen`, "seen label for". The data fits: t11 has `turn 5, herdr.seen 5`, core status `done`, `agents()` `idle`; t1g has `turn 10, seen 10`; t1h has `turn 1, seen 1`; t12 (shell) has `0/0`. This matches AGENTS:903 ("done" turns "idle" once someone looks at it on any Herdr client). Inferred rule: `agents().status = "done"` ⇔ core `done` ∧ `herdr.seen < turn`. Not tested by lowering the label (F).
- **App, per screen:** `view.json` `attention[t] = {word, seen}` drives that screen's toasts and sounds and settled-tab revival. No API exposes it.
- **What counts as "looking":** focusing the pane, peeking, or showing it in an agent block. The agents mod keeps a just-viewed done agent in its "Done" section until focus leaves (`hold()`, `main.js:124-136`). This is purely client-side.
- **Can a mod read it?** Yes: `agents().status` and `terminals()[i].labels["herdr.seen"]`.
- **Can a mod set or unset it?** Technically yes, with `hc(["label", t, "herdr.seen=N"])`, because labels are free-form and writable by any client. Verified: a mod `hc label` call on my own terminal returned code 0. But this changes Herdr's own done/idle state on every client, and the app overwrites it on the next look. It is undocumented, so **don't**.
- **Per-terminal human-review state for the dashboard, options:**

| Store | Scope | Survives app restart | Survives core restart | Lifetime | Verified |
|---|---|---|---|---|---|
| Own core label, e.g. `dash.reviewed=<turn>` via `hc(["label",t,"dash.reviewed=7"])`; remove with `key=` | per terminal, every client and machine, visible in `hc ls/get` | yes | yes (`terminals.json` persists labels) | until the terminal is `hc rm`'d (finished terminals keep labels) | set + removed from a mod: code 0, ~13 ms |
| `shared(key)` / `setShared` | global across all mods, this screen | yes (`shared.json`) | n/a | forever, so you must GC dead addresses | documented only (not written, to avoid residue) |
| `localStorage` | per mod **copy** (`data/<mod>/store-<hash>.json` for an overlay copy) | yes, verified across reloads | n/a | forever; another copy (another layout block or props) has another store | yes |
| `writeTextFile` to own JSON | anywhere local (wrote to `/private/tmp/...`) | yes | n/a | manual | yes |

  Recommendation: a label keyed to the turn (`dash.reviewed=<turn>`, unreviewed ⇔ `turn > reviewed`) is the only store that dies with the terminal, works across clients, and needs no GC. `terminals()` is live, so the UI updates when the `labels` event arrives. It is **not** visible in the same `render` tick right after `hc label`: the probe's `labelsAfterSet` still lacked the new label.
  Caveat: addresses are per core (`t7` forever on this core); remote ones look like `vps/t7`.

---

## C. Extension surface

**Hosting options**

| Host | How | Persistence / behavior | Fit |
|---|---|---|---|
| Overlay window | `mod.json` `"overlay":{"kind":"window","width":…,"height":…}` + `mod.open {name}` (toggles). Or `openOverlay({mod,kind:"window",key,keep:true})`. | Does not take the keyboard when opened. Draggable; remembers its spot with `key`; `keep:true` reopens on start; a layout switch closes it (kept ones come back with their layout). Verified: `herdr-app do mod.open --name zz-probe` opened a 420×140 window, a second call closed it. | Good for an "open on hotkey" dashboard without touching the user's layout. |
| Popup / dialog | `"kind":"popup"`/`"dialog"`. Picker uses `{"kind":"popup","at":"top","offset":40,"width":640,"height":0.8}` (`mods/picker/mod.json`). | Esc closes it; a dialog dims the window. | Command-palette-style "go to agent" switcher. |
| Tab with a mod pane | `tab.new {mod, props, name, space}` | Saved with its tab in the core doc and survives restarts; pane mod copies stay alive across layout switches (AGENTS:765). Gets a pane header. | Full-size board without editing a layout. |
| Split pane | `pane.split {direction, mod, props}` | Same as above, beside terminals. | |
| Layout block | Shipped layouts are read-only (AGENTS:183-208), so `layout.clone main as <x>` (this **switches** the layout) and add a block, e.g. replace `agents` in the sidebar. | Copies stay alive while their block is in the layout, even when hidden; timers keep running. | Best always-on view, but it changes the user's layout, so it is their decision. |
| Floating block / drawer | `"floating":[{"id","content":{"mod"},"edge","align","peek":52}]` on a node of a (cloned) layout. `placement()` tells the mod its edge. | Herdr draws the frame. A drawer must not change layout on hover (AGENTS:374-378). | Compact "needs you" badge strip. |
| Toast | `notify({title, body, level, action:{name,args}})`. The toast runs the action on click. | Herdr already posts one on blocked/done when the user isn't looking (AGENTS:619-623). | Optional extra alerts; avoid duplicating Herdr's. |

**Keys** (`keys.json`): `"cmd-p": "mod.open:picker"` is the shipped pattern, so `"<chord>": "mod.open:<dash>"` toggles an overlay mod. `"<chord>": "<mod>.<command>"` reaches `nextCommand()` of **shown copies only** (AGENTS:767). `"focusable": true` in mod.json plus `pane.go` gives keyboard focus to a docked copy.

**Jump to a session**
- Paned agent: `run("pane.focus", {pane: a.pane})`, as agents mod `main.js:301,345` does, or `pane.focus {terminal}`. Both select its space and tab. `agent.focus {terminal}` also works and "Shows an agent (sub-agents too)".
- Sub-agent without a pane: `pane.focus --terminal t1k` → `{"error":"no such pane"}` (verified, exit 1). Use `terminal.peek {terminal}` (the overlay with "↗ keep"/"go to" and ✕, `mods/peek/main.js:69-72`) or `agent.focus`. `terminal.keep {terminal, place}` gives it a real pane (it then becomes a herdr-labelled terminal).
- `tab.select {id}` and `space.select {id}` change only what is shown.
- `setAgentOrder(addresses)` (d.ts:208-211): call it in `render` so `agent.next/prev` (`cmd-]`/`cmd-[`) follow the dashboard's order. It is in memory only and last writer wins; the shipped agents mod also calls it on every render (`main.js:237`), so the two would fight while both are shown.

**Limits**
- No HTML, CSS, DOM, `setTimeout` or top-level `await` (AGENTS:35, 842). Use `cx.timer.every/after` and `cx.spawn`.
- Never keep a `cx` for later use.
- Every redraw of a mod redraws the whole window. Animate natively with `.frames()`, `.spin()`, `.loop()` and `.transition()`, never with timers (AGENTS:860-869).
- `render` re-runs on any live-data change (spaces, agents, terminals, focus, shared). Status `msg` events from busy agents re-render often, so keep `render` cheap.
- Virtual lists: `v_virtual_list(id, count, size|sizes, get_key, render(range))`, `uniform_list`, `list` (variable height, per-item cost), and `VirtualListScrollHandle` + `track_scroll` (gpui-kit.d.ts:20298-20365, 21225-21300). Renderers may not attach handlers or create state; use `on_item_click`.
- Scrolling: `.id(x).overflow_y_scroll()` + `Scrollbar.vertical(x)`, or `.overflow_y_scrollbar()`.
- No text-measurement API: only layout-time `window.rem_size()` / `line_height()` / `viewport_size()` and `.on_size_change`. Use `.truncate()`.
- Drag-to-reorder has to be hand-built with `on_mouse_down` plus state (tabs and spaces mods do this). `.on_drop` handles external files only.
- `exec`: 30 s limit, 8 MiB output, no stdin. `hc()` is the CLI. Mod `exec` env has no `HC_TERMINAL_ID`/`HC_*`, so a mod's `hc read`/`get` is not a "parent looking" and does not consume a parent agent's news (verified via `/usr/bin/env` from the probe).

---

## D. "What is it waiting for"

1. **Cheap, structured:** `terminals()[i].report.kind` (`permission|question|auth`) and `report.msg`. This is free and live, but depends on what the agent reports.
2. **Screen text:** `hc(["read", t, "--lines", "0", "--json"])` → `{text, complete, how, why?}`. Measured costs:
   - CLI: ~3 ms for screen only, ~8–9 ms with 200 lines of history, `hc get` ~5 ms, `hc ls` ~4 ms.
   - From a mod via `hc()`: 13–14 ms per call.
   - Text size: ~5.7 KB for a 303×66 screen.
3. **Safety:**
   - While a terminal is `working`, `blocked` or `error`, a history read returns the screen only (`complete:false, why:"blocked"`) and **sends no scroll input** (hc --skill; verified on working t1j: `{"complete":false,"how":"screen","why":"working"}`). So reading a blocked agent is safe.
   - **Trap:** on an **idle** full-screen TUI (Claude Code), `--lines N>0` is answered by scrolling the app and restoring it (`"how":"stitched"`, verified on t1g). That is real input to the user's terminal. Always use `--lines 0` from a dashboard.
   - `read` never presses keys. `send` refuses blocked programs without `--force`.
   - Poll only on blocked transitions, not per render.

---

## E. Dev workflow (verified by experiment)

Setup: `<scratch>/zz-probe/{main.js,mod.json}`, with `mod.json` set to `{"place":"none","title":"zz-probe","overlay":{"kind":"window","width":420,"height":140}}`, symlinked as `~/.config/herdr-app/mods/zz-probe`.

1. **`herdr-app check ~/.config/herdr-app/mods/zz-probe` passes through the symlink** ("check passed").
   - Check **runs `init` and its `cx.spawn` tasks against real I/O but empty live data**. It wrote a snapshot with `agents:[] terminals:[] panes:[] spaces:[] focused:null machines:[]`, `props:null`, `shared("layout")`="main".
   - So side effects in `init` (exec, hc label, file writes) fire during `check`.
   - `localStorage` in check is ephemeral (no `data/zz-probe` was created).
2. **The running app noticed the new symlinked folder at once:** `seen.json` gained `zz-probe`. Because of `place:"none"` nothing docked, and `status.errors` stayed empty.
3. `herdr-app do mod.open --name zz-probe` opened the window. The screenshot `<scratch>/api/zz-probe-v1.png` shows it rendered with live counts (agents 3, terminals 6, panes 4). `focused_pane` was unchanged: no focus steal.
4. **Hot reload does NOT follow edits inside a symlinked mod folder.**
   - Editing the target `main.js` (v1→v2) left v1 on screen after 3 s and again after 8 s (`zz-probe-v2.png`), and wrote no new snapshot.
   - Editing through the symlink path (`~/.config/herdr-app/mods/zz-probe/main.js`) also did not reload. macOS file events report the real path outside the watched tree.
5. **Workarounds, verified:**
   - (a) Close and reopen the overlay (`mod.open` twice) → v2 loaded (fresh module load).
   - (b) **`touch -h ~/.config/herdr-app/mods/zz-probe`** (touch the symlink itself) → v3 reloaded in place within ~4 s. `localStorage` survived the reload (`prevLocalStorage` = v2's value).
   - Practical loop for a repo-hosted mod: edit in repo → `herdr-app check <link>` → `touch -h <link>` → `herdr-app shot <png>`. A file watcher (e.g. `fswatch -o src | xargs -n1 -I{} touch -h <link>`) could automate it. Alternatively copy with `rsync` instead of a symlink.
6. **Console output:** `console.log("[zz-probe] init …")` appeared nowhere I could find: not in `herdr-app status` (only `errors`), not in `~/Library/Logs`, not under `~/.config/herdr-app`, and not in core's `core.log`/`holder.log` (grep found no match). It probably goes to the app process's stderr or the unified log (not checked). Use `writeTextFile` dumps or render debug text instead.
7. **`writeTextFile(path, text, null)` works for local paths outside `~/.config/herdr-app`** (wrote into `/private/tmp/...`). `expected` must match an existing file, so use new file names. Don't write into the mod folder itself: that triggers a reload, and the reload loops if `init` writes again.
8. **Per-copy `localStorage`:** an overlay copy stored to `data/zz-probe/store-ae474dce71f22696.json`. The layout-block agents mod uses `data/agents/store.json`.
9. Screenshots: `herdr-app shot <file>` works while the window is covered. The PNG is full-window at physical pixels (2560×1409 here), and `sips -c` crops it.

**Cleanup done:**
- Overlay closed (`status.overlays: []`).
- Symlink removed.
- `data/zz-probe/` deleted.
- `zz-probe` removed from `seen.json` (atomic rewrite, same compact format; afterwards `grep -c zz-probe seen.json` = 0, `status.errors: []`).
- Test label `zzprobe.review` removed from my own terminal t1k (labels back to `{"where":…}`).
- `installed.json`, `windows.json` and `layouts/.state` had no probe traces.

**Residue:**
- The probe source and snapshot dumps remain in my scratchpad `<scratch>/{zz-probe,dump}`. The dumps contain full terminal argv/prompts, so treat them as private.
- 4 screenshots in `<scratch>/api/zz-probe-v*.png` contain the user's terminal content.
- The app may still hold `zz-probe` in its in-memory "seen" set and re-add it to `seen.json` on its next write. That is harmless: it only stops a future `zz-probe` mod from auto-docking.
- Two `hc read` history reads on the user's idle t1g scrolled and restored its view ("stitched").

---

## F. Surprises, risks, open questions

1. **A pending update** (app 0.1.20 / core 0.1.23) will rewrite AGENTS.md, d.ts and the shipped mods on restart. The API is young: re-verify `terminals()` fields (`status_ms` null), the `herdr.seen` semantics and the overlay spec after updating.
2. `terminals()` has `status_ms` null while core has it (A1). Either it's a bug or the app's model doesn't carry it. Elapsed time needs `hc get` per agent (~13 ms from a mod) or self-tracking. Self-tracking loses accuracy across app restarts, so use `hc get` once at start to seed it.
3. Sub-agents are absent from `agents()` and lack `herdr.*` labels, so Herdr gives them no seen/done tracking (the agents mod forces done→idle for them). A dashboard wanting "done but unreviewed" for sub-agents must use its own label/turn scheme.
4. Two agent lists fighting over `setAgentOrder` while the shipped agents sidebar is visible.
5. Herdr already toasts and sounds on blocked/done. A dashboard `notify()` would duplicate them.
6. `herdr-app check` runs real side effects. Keep `init` free of writes, or guard on `spaces().length === 0`.
7. Stale fields to avoid: `terminals().cwd`, `hc ls` `cwd`, `space.folder`. `where` is app-maintained (fine while the app runs).
8. **Open:**
   - Does Claude Code report `kind` and `msg` when blocked? No blocked agent was available to observe.
   - The exact OSC 7501 payload format (the binary shows `]7501;` and `?:states=…:kinds=…` queries) — needed only if we want a fake agent for tests.
   - Is the `done`⇔`herdr.seen<turn` rule exact? Not tested by writing the label on a live agent.
   - Where `console.log` goes.
   - Whether `doc.get`/`doc.set` (core JSON docs, 1 MiB, versioned, emits `doc` events) are usable from a mod. The CLI has no `doc` command; `hc connect` over stdin isn't usable with `exec` (no stdin). It would be a clean cross-client store if a later `hc` exposes it.
   - Whether `localStorage` keys for a layout-block copy change when props change (AGENTS says "a block … given another mod or props starts over").

---

## G. OSC 7501 wire format (verified)

Verified on hc 0.1.18 by having throwaway `hc run` terminals print sequences and reading `hc get --json` (2026-12-05). The fixture `scripts/fake-agent.sh` implements this format.

**Sequence:** `ESC ] 7501 ; <payload> BEL`. The payload is `key=value` pairs **separated by `:`**, not `;`.

| Payload | Result in `hc get` `status` |
|---|---|
| `state=working` | `{"state":"working"}` |
| `state=working:app=fake` | `{"app":"fake","state":"working"}` |
| `state=blocked:kind=permission` | `{"kind":"permission","state":"blocked"}` |
| `state=working:msg=aGVsbG8gd29ybGQ=` | `{"msg":"hello world","state":"working"}`: **`msg` is base64 (UTF-8)** |
| `state=blocked:kind=auth:msg=<b64 of "日本語 msg: with colon">` | msg decoded exactly, colons included |
| `state=working:title=TXkgdGFzaw==` | `{"title":"My task",…}`: **`title` is base64** and goes to `status.title`, not the terminal `title` (that comes from OSC 0/2) |
| `state=working:progress=40` | `{"progress":40,…}` |
| `id=sub1:state=working` | root `status` unchanged; `records: {"sub1":{"state":"working"}}` |
| `state=working:app=fake:foo=bar` | unknown key ignored |
| `state=clear` | `status` becomes `null` |

The payload is not plain text: `app`, `kind`, `state` and `progress` are plain, while `msg` and `title` are base64.

**Rejected:** these drop the whole report silently; core keeps the previous status and `reported` stays false if it was the first.
- `;` separators (`state=working;app=fake`)
- a plain-text `msg` or `title` (`msg=hello`, `title=plain`)
- a bare word (`working`)
- a leading `;`
- an empty `state=`
- a base64 `msg` whose decoded text contains a newline

**Semantics**
- **Each report replaces the whole record.** `state=working` after `state=working:app=fake:msg=…` drops `app` and `msg`. So `app` must be repeated in every report, or the program table falls back to the process name.
- **`turn` goes up when the word leaves `working`**, whatever comes next: working→done, idle, blocked, error, and even `clear` each added 1. These transitions did not add to `turn`: idle→blocked, blocked→done, done→idle.
- To get a "finished turn" from rest, report `working` and then `done` (`fake-agent.sh done`).
- **`status_ms` changes only when the word changes.** Re-reporting `working` with a new `msg` updates `msg` (and emits a `status` event) but keeps `status_ms`.
- **Query:** printing `ESC]7501;?BEL` makes the terminal reply on the program's input with `ESC]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth BEL` (verified with `read -d $'\a'`).

**Surprises for tooling**
- **`hc send` cannot drive a fake.** For a terminal that reports status, `hc send` text arrives wrapped as `<hc from="t1k dash-api">…</hc>` (agent-to-agent messaging), with echo. `fake-agent.sh` therefore uses a FIFO per fake (`$HERDR_FAKE_DIR`, default `$TMPDIR/herdr-fake-agents`), opened `<>` on both sides so neither side blocks.
- **Paned fakes are visible.** `--label herdr.space=<unknown id> --label herdr.tab=<unknown id>` makes the app create a new space and tab with a pane at once.
  - The selection and focus did not change (`herdr-app status` before/after), and adoption turned on core `keep`.
  - `hc kill` + `hc rm` removed the pane and the space again (the space was gone from `herdr-app ls`, `view.json` and `docs.json`).
  - A paned fake that is `blocked` or `done` triggers Herdr's real toast and sound.
  - A fake without a pane is invisible to `agents()` and the sidebar, and only shows as a sub-agent row if it has a parent.
- **A fake started directly in `done`/`idle` has `turn` 0.** The deck's "To review" lane requires `turn > 0`, so use `fake-agent.sh done <name>` to produce reviewable work.
- **`herdr-app check <dir>` writes `jsconfig.json` and `gpui-kit.d.ts` into the mod folder.** `install.sh`'s `rsync --delete` excludes them, otherwise every install would delete them and every check would recreate them.
- **macOS environment:**
  - `/bin/bash` is 3.2: `"${arr[@]}"` on an empty array fails under `set -u` (use `${arr[@]+"${arr[@]}"}`).
  - `/usr/bin/rsync` is openrsync (supports `-a --delete --exclude --itemize-changes`).
  - `$TMPDIR` ends in `/`.
- **Open:**
  - Whether fakes started from inside an agent terminal end with that agent's `HC_SCOPE`. `--no-parent` removes the parent link, but the scope token is inherited.
  - Whether an unknown `state` word is accepted verbatim. Not tested; the schema says "Words are the program's own; nothing is translated".

## H. Re-verification on 0.1.20 / 0.1.23

Checked live on 2026-12-05 with Herdr app 0.1.20 and herdr-core 0.1.23. Live data came from a throwaway probe mod (copied into `mods/zz-probe`, dumped `agents()/terminals()/panes()/spaces()/focused()` to the scratchpad, then removed). Deck behaviour came from the live scenario run in `docs/review/live-verification.md`.

### H1. DESIGN.md "Platform facts we depend on"

| Fact | 0.1.20 | Evidence |
|---|---|---|
| `terminals()` returns full records live (`status`, `report{kind,msg}`, `turn`, `labels`, `parent`, `title`, `created_ms`, `foreground`, `program`, `state`) | **Holds**, with one exception: `status_ms` (see H2). `status` is still the bare word (`"blocked"`); `hc get` still gives an object. New keys: `selection`, `records`, `reported`, `notify`, `identity`, `template`, `die_with_parent`. | Probe dump; deck lanes followed every `fake-agent.sh set/done` within about 1s. |
| `agents()` lists paned agents only, with `pane`, `space_name`, `focused`, seen-aware `status` | **Holds.** New fields: `since`, `pane_name`, `seq`, `tab_index`, `tab_name`, `program`, `pinned`. Unpaned fakes never appear; paned fakes (`--pane new`) do. | Probe dump. |
| `panes()` gives live `cwd` and `branch` | **Holds.** New fields: `name`, `scroll`, `program_background`, `movable`, `zoomed`. | Probe dump; the deck meta line showed `main` for the paned fake. |
| `hc label` from a mod works and echoes into `terminals()` shortly after | **Holds.** `agent-deck.review:<addr>` wrote `deck.reviewed=<turn>`; `hc get` showed it, and the deck's pending entry settled with no "Review not saved" toast. The ~13 ms figure was not re-measured. | `live-verification.md` scenario 4. |
| `render()` re-runs on every live change, including `msg` ticks | **Holds.** The lead's sub-agent row showed each new `msg` from dash-api in successive shots, with no polling in the deck. | `verify/01`, `08`, `10` shots. |
| `herdr-app check` runs `init` with real I/O and empty live data | **Holds, now with a guard.** `checking()` (true during a check) is the documented guard. `exec`/`hc`/`writeTextFile` still run during a check but print `check: mod called hc; it runs for real`. agent-deck prints no such warning. | AGENTS.md "Check before you finish". |
| Hot reload does not follow symlinks | **Not re-tested** (the probe was installed by copy and reloaded on every copy). | — |
| No HTML/CSS/setTimeout; animate with `.spin()`/`.frames()` | **Holds** (AGENTS.md rules unchanged: "No `setTimeout`/`setInterval` (use `cx.timer`)"). | AGENTS.md. |

### H2. `terminals().status_ms`

`terminals().status_ms` is **no longer always null, but it is not live**. It holds the value from the app's initial snapshot and never moves; terminals created after that snapshot have `null`. Three dumps two minutes apart:

| Terminal | `terminals().status_ms` (all 3 dumps) | live value |
|---|---|---|
| t11 | 1796482118365 | `agents().since` 1796482240518, then 1796482264306 |
| t1k (this worker, many changes) | 1796481626557 | `hc get` 1796482199673 |
| t2v (started later) | null | — |
| t2w (fake started during the test) | null | `hc get` 1796482280878 |

Do not use it. Live sources: `agents().since` for paned agents (live; it stays the same when someone looks at a `done` agent), or `hc get <t> --json` `status_ms` for everything, which the deck already does.

### H3. Shape changes

- `agents()` keys: `address app focused pane pane_name pinned program seq since space space_name status tab tab_index tab_name title`.
- `terminals()` keys: `address argv cols created_ms cwd die_with_parent exit_code finished_ms foreground identity keep labels name notify parent pid program reason records report reported rm rows screen selection signal state status status_ms template title turn`.
- `panes()` keys: `app branch cwd focused movable name pane program program_background scroll status tab terminal title zoomed`.
- Tab keys: `active changed_at id index name named panes settled settled_at status working_since zoomed`.
- Space keys: `active branch folder id index machine name named status tabs`.
- `focused()` gained `selection`.
- **`program.agent` is not "an agent binary".** A paned process named `claude`, a real compiled binary that never reported, has `program: {key: "claude", name: "Claude Code", agent: false}`, and `reported: false`. Every reporting terminal has `agent: true`. So the deck's "No status" condition (`!reports && reported !== true && pane && program.agent`) could not be produced with a fake. See live-verification scenario 6.

### H4. New in 0.1.13–0.1.20 that a dashboard can use

- `AgentInfo.since`: epoch ms of the last reported state change. It is live, and stays the same when a `done` agent is looked at. For paned agents it can replace the `hc get` seed.
- `checking()`: guard for `init` during `herdr-app check`.
- `setBadge(text)`: macOS Dock badge, for example the "needs you" count.
- `terminalRows(terminal, from, count)`: up to 128 rows of an attached view, null without one. It could feed a screen-text preview, which is listed as not in the MVP.
- `tab.new` / `space.new` `{focus: false}`: open the deck as a background tab without switching the shown tab.
- `agent.select {index}` together with `setAgentOrder(list)`: once the deck publishes its order, `agent.next/prev/select` follow it. The deck does not call it yet (NOTES.md).
- `mod.json` `"palette"` entries put commands in the command palette, for example "Agent Deck: review selected".
- Views with the same mod and props share live `localStorage`. The tab copy and its splits (null props) share `data/agent-deck/store.json`; the popup (overlay props) uses `store-<hash>.json`.
- Module top level runs once per source version and is shared by every copy.
- `exec` takes a timeout (up to 10 min); `watchFolder` returns a cancelable `FolderWatch`.
- No new review, seen or attention API: Herdr's own seen state is still the `herdr.seen` label plus `agents().status` `done`/`idle`.

### H5. The `check` WARN "a reload stranded script tasks that will never settle"

```
$ herdr-app check ~/.config/herdr-app/mods/agent-deck
check passed: …/agent-deck
WARN … a reload stranded script tasks that will never settle (1 a HostModule's async function, 1 cx.timer.after(ms, fn), 2 cx.timer.every(ms, fn)); re-register background work from init()
```

The same WARN appears for shipped mods:

| Mod | WARN content |
|---|---|
| `agents` | `1 cx.timer.every` |
| `spaces` | `1 HostModule async, 2 cx.timer.every` |
| `picker` | `1 HostModule async, 1 cx.timer.after` |
| `tabs` | none |

The WARN is a check artifact, **not a deck defect**. The check tears the view down while `init`'s tasks are still pending: the `nextCommand()` loop, `timer.after(400)` and the two `timer.every` calls. To silence it, set the fields first and then `if (checking()) return;` before starting the timers and the `nextCommand` loop. `render()` needs the fields, so the guard must come after them. This is cosmetic.
