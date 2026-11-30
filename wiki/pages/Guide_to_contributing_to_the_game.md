# Guide to contributing to the game

/vm/station is AGPLv3 and lives on GitHub. Fork it, make a branch, open a pull request.

## The stack
* **Server**: TypeScript on Node with Colyseus (`server/`). The engine is in `server/src/engine`, the game in `server/src/game`.
* **Client**: Vite + Phaser 3 (`client/`). It draws what the server says, no prediction.
* **Shared**: the network protocol (`shared/`).

## Getting started
```
build/install.sh
build/dev.sh      # hot reload on localhost:5173 with the testing config
build/test.sh     # server tests
```

## How the code works
See [[Understanding SS13 code]]. The short version: it's DM-style object oriented TypeScript. Every og type path maps to a class (or falls back to the closest parent class), and the og var defaults come from the typetree json.

## What's left to port
`docs/PORT-LEDGER.md` lists every system and what's missing.

[[Category:Meta]]
