| ID | Severity | Finding | Location |
|---|---|---|---|
| F01 | P2 | Reopening the deck preserves the previous turn's elapsed time and ordering | `mods/agent-deck/model.js:126` |
| F02 | P2 | A late failed review request erases a newer request's optimistic state | `mods/agent-deck/main.js:139` |
| F03 | P2 | Address reuse transfers pending review and cached time to a different terminal incarnation | `mods/agent-deck/main.js:201`, `mods/agent-deck/model.js:205` |
| F04 | P2 | Numeric prefixes in invalid review labels silently hide unreviewed work | `mods/agent-deck/model.js:34` |
| F05 | P2 | Children beyond the first six cannot be reached from the deck | `mods/agent-deck/model.js:259`, `mods/agent-deck/main.js:587` |
| F06 | P2 | Keyboard selection moves outside the visible scroll area | `mods/agent-deck/main.js:178` |
| F07 | P2 | A live but undisplayable ancestor suppresses its entire active subtree | `mods/agent-deck/model.js:196` |
| F08 | P2 | Hidden deck copies keep requesting whole-window redraws | `mods/agent-deck/main.js:69` |
| F09 | P2 | Atomic key-file replacement still overwrites concurrent edits | `scripts/keys-json.py:89` |
| F10 | P2 | Fixture cleanup deletes files without checking ownership or validating its directory | `scripts/fake-agent.sh:244` |
| F11 | P2 | Label cleanup reports success when enumeration or removal fails | `scripts/uninstall.sh:58` |
| F12 | P3 | Rendering performs persistent storage writes | `mods/agent-deck/main.js:228` |

Paths above and below are relative to ``. Review date: 2026-12-05. P2 means a functional defect requiring a fix; P3 means a lower-impact defect. Totals: **P0: 0, P1: 0, P2: 11, P3: 1**. No source files were changed.

## Findings

### F01 — Reopening preserves the previous turn's clock

**Location:** `mods/agent-deck/model.js:122–132`, especially the `prev.s` early return at line 127.

**Failure:** Open the deck when `t1` has completed turn 1, seed its `rest` time, and close it. While it is closed, the agent starts and completes turn 2. Reopen after that completion. The persisted entry still has phase `rest` and `s: 1`, so even a fresh `hc get` seed for turn 2 is ignored. A newly completed task can appear hours old and sort before work that actually waited longer. The same issue applies to a new working/attention episode when the intermediate transitions occurred while the copy did not exist.

**Reproduction:** Two `buildDeck` calls using the first call's `times`: turn 1 completed 60 minutes ago; turn 2 completed 1 minute ago; both have status `done`. Supplying the new core seed returned `age: "1h"`, not `"1m"`, with exactly the original `since` value. This contradicts the current-run-state clock in DESIGN.md and is not solved by the declared phase-based timing deviation.

**Fix:** Persist enough episode identity to reconcile a restored entry against live data: terminal incarnation, turn, driver, and authoritative status timestamp/word. Accept a newer seed when it proves a new episode; keep done/idle stable for the same episode. Add a close/reopen test with a full intervening turn, rather than only tests that pass every phase transition through `buildDeck`.

### F02 — An old failure clears a newer pending review

**Location:** `mods/agent-deck/main.js:124–143`; timeout removal is in `mods/agent-deck/model.js:349`.

**Failure:** Request A marks turn 2 reviewed but takes longer than the five-second echo timeout. `tick()` drops A's pending entry, enabling another review. After another turn, request B marks turn 3 reviewed. If A then fails, its callback unconditionally deletes `pending[address]`, which now belongs to B. The card loses its optimistic state and pending guard while B is still running. If B subsequently succeeds but its label never echoes, there is no pending record left to time out or produce the required error toast.

**Reproduction:** Executed the actual `Deck.review()` method with deferred, mocked `hc` promises. After expiring A and starting B, pending was `{t1: {value: "3", ...}}`. Resolving A with `{code: 1}` changed pending to `{}` while B remained unresolved.

**Fix:** Give each request a token and only clear the exact pending operation that the callback owns. Track in-flight operations independently from the echo timeout so timed-out requests cannot overlap unrestricted writes or silently overwrite a newer turn. Test delayed failure, delayed success, retry, and label-echo ordering through the view action, not just `settlePending` in isolation.

### F03 — Incarnation identity is only used for the persisted time map

**Location:** `mods/agent-deck/main.js:91–101`, `:129`, `:201–209`; `mods/agent-deck/model.js:124`, `:205–206`, `:338–340`.

**Failure:** An address disappears and is replaced by a terminal with a different `created_ms`, but the same status word. `words`, `tried`, and `seeds` are keyed only by address; entries are neither removed for vanished terminals nor invalidated for changed creation times. Consequently, the replacement gets the old terminal's elapsed time and is not fetched again. A pending review for the old terminal is likewise applied to the replacement and may temporarily classify its unreviewed work as reviewed. A matching label on the replacement is even accepted as the old request's echo.

**Reproduction:** Seeded `t1` in the view, changed only `created_ms`, then ran actual `render()` and `tick()` with mocked host APIs. The stale seed remained, `wanted` was empty, and no `hc get` was issued. Separately, a new turn-1 terminal plus an old pending value `9` landed in Idle and retained that pending entry. These are supplied-snapshot reproductions, not a claim that ordinary `hc rm` recycles IDs; address reuse/recovery was explicitly in review scope.

**Fix:** Use `address@created_ms` consistently for request/cache identity, including pending operations, and validate responses against the incarnation captured at dispatch. Drop entries when the terminal disappears or its identity changes. If recovery preserves creation time too, identify and use the additional recovery/session identity supported by core rather than assuming this key is sufficient.

### F04 — Invalid labels can count as reviewed turns

**Location:** `mods/agent-deck/model.js:34–36`.

**Failure:** An at-rest terminal has `turn: 2` and `deck.reviewed="2oops"`. `parseInt` accepts the numeric prefix, so the card goes to Idle and offers Unreview, although the label is not a valid turn. `"2e3"` is also interpreted as 2. This hides work because labels are an externally writable, free-form interface.

**Reproduction:** Both strings produced `reviewed: 2` and lane `idle`. A wholly nonnumeric string correctly fell back to 0; the existing suite does not cover partially numeric values.

**Fix:** Validate the entire label as a nonnegative decimal integer and require a safe integer before using it. Treat malformed values as unreviewed. Test missing, empty, alphabetic, numeric-prefix, negative, fractional, and out-of-range values.

### F05 — The child limit hides actionable agents

**Location:** `mods/agent-deck/model.js:259–267`; `mods/agent-deck/main.js:552–587`.

**Failure:** A root has seven children and the seventh is blocked. Rollup correctly moves the root to Needs you and names that worker, but only the first six children receive rows. The `+1 more` footer has no click handler or expansion control. Clicking the root or Peek opens the root, not the blocked child. Nested descendants consume the same six-entry budget, so a small number of first-level workers can also trigger this problem.

**Reproduction:** Seven supplied children returned a Needs you card naming `worker6`, while `children` contained only `c0` through `c5`. The view gives `more` plain text only. DESIGN.md specifies child rows as the way to reach paneless children; this cap is not a declared deviation.

**Fix:** Provide expansion/show-all or an actionable overflow list. At minimum, prioritize and expose every blocked/error descendant with a direct peek action, while keeping all remaining descendants reachable. Test a blocker after six entries and after a deep subtree.

### F06 — Keyboard navigation does not reveal its target

**Location:** `mods/agent-deck/main.js:177–178`, `:356–366`, `:439`.

**Failure:** In a lane taller than the available body, repeatedly press Down/J. `selected` advances beyond the viewport, but neither scroll container follows it. Enter/R/P then acts on an invisible card. The pure `move()` test passing does not verify this user-visible behavior.

**Evidence:** NOTES.md acknowledges the gap and attributes it to missing programmatic scrolling. The current platform now explicitly supplies `ScrollHandle` from `gpui-base`, `.track_scroll(...)`, and `scroll_to_item(index)` (`~/.config/herdr-app/AGENTS.md:1327` onward). The shipped picker also demonstrates keeping its selection visible.

**Fix:** Attach scroll handles to the lane containers and the narrow list and reveal the selected item from navigation callbacks. Account for section headers/wrappers in the narrow layout. Verify the selection remains visible in both layouts with more cards than fit. This is an existing functional gap with a newly available platform remedy, not an absent/renamed API call in the mod.

### F07 — Undisplayable ancestors swallow live descendants

**Location:** `mods/agent-deck/model.js:178–201`.

**Failure:** Terminal A remains live but has cleared its status (`status: null`, `reported: true`), and its live child B is blocked. A is skipped because it cannot produce a card. B is skipped because A exists in `byAddress`. Nothing traverses B, so the header says zero need you and there is no card for the blocked worker. The same loss occurs when an unreported shell is the top ancestor of reporting workers. Excluding a cleared terminal by itself, as NOTES.md declares, does not require hiding its still-active descendants.

**Reproduction:** Supplied A/B snapshots produced all-zero counts. A separate cyclic input, A→B→A with A blocked, also produced all-zero counts: the traversal's `seen` guard is never reached because root selection discards both. Cycles were tested as malformed-input robustness; I did not establish that current core can generate them through normal commands.

**Fix:** Ensure each reporting live terminal belongs to a displayable root. Either retain a container for an ancestor with active descendants, or promote descendants whose ancestor would be omitted. Break cycles deterministically and surface their reporting nodes rather than hiding the component. Test a cleared ancestor, a shell ancestor, self-parenting, and a two-node cycle in addition to finished/missing parents.

### F08 — Hidden copies continue notifying indefinitely

**Location:** `mods/agent-deck/main.js:68–69`.

**Failure:** Open a persistent Deck tab, then switch away, hide/minimize the window, or leave the deck with no cards. Its unconditional 30-second timer keeps calling `cx.notify()`. The one-second timer also stays scheduled. Current platform rules explicitly say hidden copies remain alive, their timers continue, and notifying a mod redraws the whole window. Each copy therefore requests 120 redraws per hour even when it has no visible changing time label.

**Evidence:** The notification callback is unconditional; a mocked timer invocation with no visible-window state still incremented the notify count. The relevant rules are `~/.config/herdr-app/AGENTS.md:1146–1149` and `:1293–1305`; `herdr.window()?.visible` is in the current declarations.

**Fix:** Keep timer handles and pause display-only refresh while the window is not visible, restarting on visibility changes. Avoid notifying when no displayed age text changes and no card needs a clock. Keep pending-write settlement logically separate so hiding a window does not prevent reconciliation. This is periodic unnecessary work, not a claim of a frame-rate render loop.

### F09 — Key-file edits lose concurrent changes

**Location:** `scripts/keys-json.py:89–96`, `:109–113`, `:140–147`.

**Failure:** The helper reads keys.json, then the user/editor or another installer saves a new binding before `os.replace`. `write_checked` validates the generated JSON against its own old expected dictionary, not against the current file. It atomically replaces the newer file with stale content and silently removes the concurrent binding. Installation's separate `holder` check also does not protect the later mutation from a newly claimed chord. The backup can predate the concurrent edit as well.

**Reproduction:** Ran the actual `cmd_add`/`write_checked` with in-memory filesystem mocks. Injected `ctrl-y` into the file after the initial read and before temporary-file creation. The final file contained the added Deck binding but lost `ctrl-y`; validation succeeded.

**Fix:** Carry the original contents into the write operation, detect changes immediately before commit, and abort/retry from a fresh snapshot rather than overwrite them. Coordinate concurrent instances with locking and recheck chord ownership inside that operation; account for editors that do not honor the lock. Keep atomic replacement and output validation, which protect different failure modes. Add a deterministic interleaved-update test.

### F10 — Fixture cleanup is not restricted to owned files

**Location:** `scripts/fake-agent.sh:25–26`, `:229–246`.

**Failure:** `clean` deletes every `*.fifo` and `*.app` in `HERDR_FAKE_DIR`, even when core reports zero fixtures. Pointing the configurable directory at an existing shared directory deletes unrelated matching files. Worse, `HERDR_FAKE_DIR=/` is reduced to an empty string by `${DIR%/}`, and the cleanup expands to root-level `/*.fifo` and `/*.app`. Deletion succeeds for matching regular files/FIFOs the user can remove; `rm -f` does not recursively delete `.app` directories.

**Reproduction:** Ran the actual script under macOS Bash 3.2 with `hc`, `rm`, and `rmdir` replaced by exported harmless functions. With `HERDR_FAKE_DIR=/` and an empty terminal list, the recorded arguments were `rm <-f> </*.fifo> </*.app>` and `rmdir <>`. No real files were deleted.

**Fix:** Canonicalize and reject empty/root directories, require a dedicated directory ownership marker, and remove only recorded control files created by this fixture. Do not glob-delete arbitrary suffixes in a caller-supplied directory. Include root, empty, shared-directory, and symlink cases in script checks.

### F11 — Uninstall exits successfully after cleanup failures

**Location:** `scripts/uninstall.sh:48–68`, particularly process substitution at line 58.

**Failure:** With `--labels`, `hc ls` fails because core is unavailable, or a terminal disappears before the Python loop's checked `hc get`. The producer in `< <(...)` exits unsuccessfully, but its status is not the status of the `while` command. `set -euo pipefail` therefore does not abort the main script. It prints `labels: cleaned 0 terminal(s)` and exits 0 while labels remain. Individual `hc label` failures likewise only print a warning and do not affect the final exit status.

**Reproduction:** Ran the actual uninstall script with a nonexistent app-home path and an exported `hc` function returning 1. No filesystem removal occurred. Python printed a JSON error, followed by the script's success-shaped cleanup summary; the final exit code was 0.

**Fix:** Obtain and validate the full target list in a checked assignment before iterating, so producer failures propagate. Accumulate removal failures and return nonzero with an explicit partial-cleanup result. Test enumeration failure, a disappearing terminal, and a failed label write on Bash 3.2.

### F12 — `render()` writes the persistent time store

**Location:** `mods/agent-deck/main.js:228–230`.

**Failure:** The first render containing an agent, each phase change, and seed reconciliation call `localStorage.setItem` from inside `render()`. This serializes the full retained time map and schedules a persistent write as part of drawing. With multiple copies or many changing agents, render-triggered state changes cause avoidable serialization/storage work. DESIGN.md explicitly requires render to be cheap and perform no I/O.

**Evidence:** Executing the actual render method with stub element builders recorded one storage write on the first live render and none on an unchanged render. The current `gpui-kit.d.ts:20615–20657` documents localStorage as file-backed; writes are handed to a background thread. This is therefore a render-side persistent write, **not** a claim that every message redraw synchronously writes disk.

**Fix:** Let render update the in-memory snapshot/dirty flag only. Flush changed timing state from a coalesced task/timer outside render, guarded for `checking()`, and preserve bounded lifecycle cleanup where needed. Add a host-boundary check that calling render performs no storage writes or subprocess calls.

## Checked and found no additional defect

- Ran exactly `node --test 'mods/agent-deck/*.test.js'`: **30 passed, 0 failed**. Most existing tests assert meaningful lane/action behavior. The missing coverage is chiefly lifecycle sequences, async action races, malformed/identity-changing inputs, native scrolling, and script failures; passing pure-model tests does not establish those behaviors.
- Read DESIGN.md, NOTES.md, all four requested script files, the full model/view/tests, platform.md, current generated Herdr declarations/rules, and relevant portions of the shipped agents/picker implementations and gpui-kit declarations.
- Normal turn-0 handling, absent labels, a new unreviewed turn, error/blocked precedence, blocked grandchildren, finished-terminal exclusion, finished/missing-parent promotion, and review-before-working precedence match the documented model. Matching remote addresses such as `vps/t7` remain opaque strings through grouping, jump targets, and `hc` argument arrays; the current API documents qualified parent addresses. No local/remote address truncation was found in those paths.
- All imported `herdr` functions exist in the current herdr.d.ts. `pane.focus`, `terminal.peek`, `hc(args)`/`ExecResult.code`, notification levels, and the nextCommand loop remain compatible. `globalThis.window.viewport_size()` is a gpui-kit global API, distinct from the imported `herdr.window()` visibility function; it is not an obsolete Herdr API call.
- No captured synchronous event `cx` is retained for later callbacks. Spawn bodies receive their own AsyncContext, which the current declarations permit across awaits. Spinners use native `.spin()`.
- Instrumented `init()` performed no storage writes and no `hc` calls. The live-data-driven seed list starts empty, so the examined initialization path does not launch helpers or write labels during check. No top-level host calls or DOM/Node dependencies exist in the shipped mod code.
- Install/uninstall path variables use `${VAR:-default}` and quoted, fixed mod suffixes; an empty app-home override does not collapse their rm/rsync targets to an arbitrary root. The fixture directory normalization has the separate F10 problem. No shell command interpolation/eval injection was found in the reviewed paths.
- The key helper validates its proposed JSON before an atomic same-directory replacement and preserves unrelated parsed values in uncontended operation; that does not address F09's stale-snapshot race.
- Used the installed `/bin/bash` **3.2.57** for harmless mocked script execution, and checked shell syntax. The fixture's optional-label array expansion explicitly accommodates Bash 3.2's empty-array/nounset behavior. No production script was run against the real app home or real terminals.

## Not checked / limits

- Did not run `herdr-app check`: the documented command writes generated files into the checked mod folder, conflicting with the instruction to modify only this report. Did not install/uninstall the real mod, create terminals/agents, run `herdr-app do`, alter labels, or touch `~/.config/herdr-app`.
- Did not exercise the native rendered UI, actual key delivery, focus timing, popup close/cleanup behavior, or zoom/layout measurement. The scrolling finding follows from the missing scroll operation and the documented existing gap; it was not established with a screenshot in this review.
- Did not contact a remote machine, reproduce core recovery/address reuse live, or construct live parent cycles. Remote/cyclic/reused-address observations are model/API checks on supplied snapshots. Current core guarantees beyond the supplied documentation were not inferred.
- Async race tests used the actual view methods with deterministic host stubs; disk-race and destructive-path tests used in-memory filesystem mocks or harmless shell functions. They demonstrate the application's control flow without measuring real transport timings, disk performance, or native rendering cost.
- The local research was collected against older releases. Current generated declarations were used for API compatibility, but the actual 0.1.20 runtime payloads and the new `agents().since` behavior were not probed. No absent API was invented from the older research.
