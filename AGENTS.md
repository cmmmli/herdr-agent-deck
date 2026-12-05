# herdr-agent-deck

Agent Deck: an agent dashboard mod for the Herdr app. Start with `README.md`, then `STATUS.md` (phases, decisions, open items) and `DESIGN.md` (the spec).

- Rules live in `mods/agent-deck/model.js` (pure, tested); `main.js` only draws and runs actions. Deviations from the design and what was verified how are in `mods/agent-deck/NOTES.md`; keep it current.
- Run `node --test 'mods/agent-deck/*.test.js'` after every change. Then `scripts/install.sh --no-keys` and look at the result with `herdr-app shot <file>`; a passing `herdr-app check` alone is not enough.
- Never edit the installed copy under `~/.config/herdr-app/mods/agent-deck/`, shipped Herdr mods or layouts, or `herdr.*` labels.
- The mod API truth is `~/.config/herdr-app/AGENTS.md` and `herdr.d.ts`, rewritten by the app on every start. After a Herdr update, re-check `docs/research/platform.md` section H against them.
- This repo is public. Screenshots show the person's terminals: keep them out of the repo unless staged with `scripts/fake-agent.sh`. Use made-up names and paths in fixtures and docs.
