# Plan

## Why the web instead of Unity

1. The Supabase project already held a Geography Notes backend written for a TypeScript client and game server: identical data shapes, ProseMirror documents and Yjs state. That code was not in the repository, but its database was, with data in it. Staying with the same technology keeps that data usable.
2. "Every tab is an island" and sharing by link fit a page that opens without an install.
3. Unity could not be run or tested where this was built. Unity code would have been unverified.

What this costs: no native store builds, lower graphics ceiling than Unity, and no console targets. The rules, world generation and script engine in `shared/` do not depend on the renderer, so another client could reuse them only if it can run TypeScript or they are ported.

## Roadmap

| Phase | State |
|---|---|
| 1 Foundation | Done |
| 2 Main world | Done |
| 3 Editor | Done, except bevel, loop cut and vertex/edge picking |
| 4 Documents | Done, except images and tables |
| 5 Islands and tabs | Done |
| 6 Backend | Done; applied to Supabase |
| 7 Building | Done; roads and paths are painted ground, not splines |
| 8 Coding studio | Done |
| 9 Multiplayer | Done; voice needs testing with real microphones |
| 10 Social and discovery | Partly: clubs are done; no groups or guestbooks |
| 11 Developer toolkit | Mostly |
| 12 Optimisation and polish | Started |

## Dependencies

three (rendering), preact and signals (interface), yjs and ProseMirror (shared writing), Blockly and CodeMirror (coding), supabase-js, ws. For tests: vitest, PGlite (real Postgres in memory), Playwright. Icons: Lucide (ISC). Fonts: Atkinson Hyperlegible, Young Serif (OFL). Blockly's icons in `client/public/blockly` are Apache 2.0. Every model is built from shapes in `shared/world/catalog.ts`, and every sound is synthesised; there are no third-party assets.

## Risks

- **World generation is part of the save format.** Land edits are stored as differences from generated land, so changing the generator reshapes saved islands. A checksum test guards it.
- **One game server process.** Everyone on an island must be on the same process, and everyone in a club must share one hub. More than one needs routing by island id and one hub, or a relay between hubs.
- **Scripts run on one player's computer** and stop briefly when that player leaves.
- **Supabase's built-in email allows 2 messages an hour.** Set up SMTP before inviting people.
