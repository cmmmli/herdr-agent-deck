# Agent Deck

A dashboard mod for the Herdr app: every agent session as a card in one of four lanes
(Needs you, To review, Working, Idle), with its task, repo, branch, agent kind, what it is doing
or waiting for, how long, and its sub-agents. Review state is explicit and separate from run
state: glancing at a finished agent does not clear it; pressing Review does, and a new turn
brings it back.

Design: `DESIGN.md`. Project status, decisions and open items: `STATUS.md`.
Platform facts and prior art: `docs/research/`. Review records: `docs/review/`.

## Use

- `cmd-shift-a`: open or close the deck as a popup.
- Arrows or `h j k l`: move. Enter: jump to the session. `r`: review / unreview. `p`: peek.
  `e`: expand hidden sub-agents. Esc: close.
- As a tab that stays: `herdr-app do tab.new --name Deck --mod agent-deck`.
- Agents can describe themselves: `hc label $HC_TERMINAL_ID deck.task="short name"`,
  `hc label $HC_TERMINAL_ID deck.wait="PR review by sam"` (clear with `deck.wait=`).

## Install, update, remove

```sh
scripts/install.sh            # copy the mod, bind cmd-shift-a if free, check
scripts/install.sh --no-keys  # copy and check only
scripts/uninstall.sh          # remove mod, its data, its key binding
scripts/uninstall.sh --labels # also strip deck.* labels from live terminals
```

The source of truth is `mods/agent-deck/` in this repo. The installed copy under
`~/.config/herdr-app/mods/agent-deck/` is overwritten by `install.sh`; never edit it. The mod
changes no layout and no shipped mod. `install.sh` backs up `keys.json` before adding the key.

## Develop

```sh
node --test 'mods/agent-deck/*.test.js'
scripts/install.sh --no-keys   # the running app hot-reloads the copy
herdr-app shot /path/to/shot.png               # look at the result
scripts/fake-agent.sh          # usage: stage blocked/working/done agents; `clean` removes them
```

Rules live in `model.js` (pure, tested); `main.js` only draws and runs actions. Read
`mods/agent-deck/NOTES.md` for deviations from the design, known gaps, and what was verified how.

## License

Apache-2.0. The title filter and the sub-agent status mapping follow the `agents` mod shipped
with the Herdr app (Apache-2.0). Ideas taken from other people's mods are credited in
`docs/research/prior-art.md`.
