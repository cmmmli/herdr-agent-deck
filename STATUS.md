# Agent Deck: status

Living record for whoever picks this up next. Design is in `DESIGN.md`; platform facts and prior
art are in `docs/research/`. Update this file when a phase finishes or a decision changes.

## Phases

- [x] 1. Research (2026-12-05): `docs/research/platform.md`, `docs/research/prior-art.md`
- [x] 2. Design (2026-12-05): `DESIGN.md`
- [x] 3. MVP implementation (2026-12-05): `mods/agent-deck/`, `scripts/`
- [x] 4. Independent review (Codex, `docs/review/codex-review.md`: 12 findings, all fixed) and live
  verification with fake agents (`docs/review/live-verification.md`: 5 defects, all fixed)
- [x] 5. Installed for daily use on herdr-app 0.1.20 / hc 0.1.23 (2026-12-06), `cmd-shift-a`;
  this project's own lead and workers were managed on it

## Decisions

- Moved out of the Home repo into its own public repository on 2026-12-06 (the Home repo keeps a
  pointer). Names, paths and session titles in docs and fixtures are made up.
- Target is the **Herdr app** (herdr-app + herdr-core `hc`), not the older `herdr` TUI. The
  `herdr` skill in `~/.agents/skills` is for the TUI and does not apply (`HERDR_ENV` is unset
  inside the app; `HC_TERMINAL_ID` is set).
- One mod, no layout changes, no background service, no data files. Review state is a core
  label (`deck.reviewed=<turn>`).
- Sub-agents are rows inside their root's card, not cards.
- Install by copying into `~/.config/herdr-app/mods/` (hot reload does not follow symlinks).
  Source of truth stays in this repo.

## How this project was run (dogfooding log)

Lead: one Claude Code session in the Herdr app. Workers: separate `hc run --bg` sessions, each
with one output path nobody else writes.

| Worker | Agent | Job |
|---|---|---|
| dash-web | Claude Code (opus) | prior-art research |
| dash-api | Claude Code (opus) | local platform investigation, then install scripts and fake agents |
| deck-impl | Claude Code (opus) | the mod, then the review fixes |
| deck-review | Codex | independent code review |

Pains met while orchestrating, and what the deck does about each:

- `hc get --json` returns the whole launch prompt in `argv`; unreadable for a human. → the card
  shows a title, never raw argv.
- A child's report arrives as text in the lead's input; the human sees nothing unless they open
  the lead. → child rows with live `msg` under the lead's card.
- The sidebar shows `agent-home` for a session whose space folder is `dotfiles`; `where` and
  launch cwd are stale. → repo comes from the live cwd only.
- "Done" disappears on a glance. → explicit review state.
- Hard to tell a finished worker from one waiting to be given more work. → children carry no
  review state; the lead's card is the unit.

## Open

- "No status" (an agent sitting at a startup or trust prompt) is verified with a stand-in process,
  not with a real agent at a real trust prompt.
- Whether Claude Code fills `report.kind` / `msg` when blocked was verified with fake agents
  only; no real blocked agent occurred during the build.
- A lead agent at rest while its workers run sits in To review (it has an unreviewed turn), not
  Working. Decided 2026-12-06: keep it in To review (a lead often stops on a question, which
  Herdr reports as plain idle), but mark the card "N workers still working" in its header line
  and sort such cards last in the lane. Not implemented yet; the user is trying the current
  behaviour for a few days first.
- `install.sh` always re-copies because `herdr-app check` writes two generated files into the
  installed folder; harmless, the app reloads the mod once.
- The Herdr mod API is young: after each app update, rerun the tests, `install.sh`, and skim
  `docs/research/platform.md` section H against the new `~/.config/herdr-app/herdr.d.ts`.

## Next (not started)

Gallery listing at herdr.dev/mods, after a few days of daily use (decided 2026-12-06): write
`RECIPE.md` from the real behaviour, shoot `preview.png` with `scripts/fake-agent.sh` agents only,
reread `docs/research/prior-art.md` for tone toward other authors, then add the repo topic
`herdr-mod`. Before that: press the real keys once, and see one real blocked agent on the deck.

Always-on counter (floating pill in a cloned layout, opt-in), activity timeline via an
`hc events` recorder, PR/CI badges, grouping by project, snooze, inline reply to blocked agents,
a Home repo convention for orchestrators to set `deck.task` / `deck.wait` on their workers.
