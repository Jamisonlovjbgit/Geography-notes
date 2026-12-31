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

## Island hosting and offline visits (planned)

The goal is for players to visit islands whether or not the owner is currently online, without requiring every device to be capable of hosting.

### Hosting modes

1. **Owner-device hosting (preferred when supported):** while the owner is online, their device can host the island's live session. Friends join the live session and collaborate according to the island's permissions.
2. **Cloud fallback:** if the owner's device cannot host reliably (for example, mobile browser restrictions, background suspension, restrictive NAT or unavailable peer-to-peer connectivity), the island can use a shared, always-available game-server host instead. The client should choose the available mode automatically; players should not need to understand networking.
3. **Offline snapshot:** when no live host is available, visitors can open the most recently saved island snapshot in read-only mode. They can explore but cannot change the owner's island.

### Save and resume behavior

- Keep the existing browser save journal and Supabase persistence as the durable source of island data.
- Save versioned snapshots so an offline visit has a consistent, recoverable copy.
- Keep a local IndexedDB copy on the owner's device for resilience and syncing after reconnecting.
- When the owner returns, reconnect to the live island and reconcile pending owner changes against the latest saved version. Never silently overwrite newer data.
- Enforce ownership and edit permissions on the server/database; read-only offline snapshots must not become an edit path around island permissions.

### Networking and constraints

- Investigate WebRTC data channels for direct device-hosted sessions, with a TURN relay where direct connectivity fails. Do not assume browser-to-browser connections work on every network.
- Device hosting is best-effort: phones and tablets may suspend browser tabs, close sockets, or restrict background work. Detect host loss and fall back to the cloud host or saved snapshot.
- Keep island discovery, host availability, session tickets and snapshot access available through the existing backend.
- Preserve the same web and Android APK experience; both clients should use the same island identity, permissions and saved data.

### Delivery order

1. Define and test a host-capability/availability check and explicit live, cloud-hosted and snapshot states.
2. Implement versioned read-only snapshots and offline island viewing first.
3. Add device-hosted sessions behind a feature flag, including reconnect and host-loss handling.
4. Add cloud fallback and automatic host selection.
5. Test on Android/iOS browsers, desktop browsers, restrictive networks and with the owner closing or backgrounding the app.

**Status:** design agreed; not implemented or tested yet. The existing single Node game-server deployment remains required until the hosting alternatives are built and proven.
