# Architecture

```
client/src/engine   drawing: shapes, land, sky, avatars, one island (World)
client/src/core     a visit: input, saving, undo, connection, sound, state
client/src/editor   3D editor and the tool registry
client/src/text     documents    client/src/code  script thread, blocks, Python editor
client/src/ui       panels
shared/world        generation, land, catalog, collisions, walking, transforms, meshes
shared/script       Python interpreter, runtime, node graphs, templates
shared/net          every message between client and server
shared/chat         message text to a tree, mentions, link cards
server              HTTP, WebSocket rooms, the clubs hub, tickets; server/local is the test database
supabase            migrations and the account function
```

`World` draws and knows nothing of saving or permissions. `Game` is the only place that joins the two. Panels call `Game` and never touch the scene or the connection.

## Who may do what

The database decides. Clients cannot write any table; they call `gn_*` functions that check the role, limits and rate. Reads go through row level security. The interface hides what is not allowed, but nothing depends on that.

The game server trusts only **tickets**: statements signed by the database saying who someone is and their role on one island. They last three minutes and are renewed. A role change asks the server to recheck within twelve seconds. The server never holds the service key.

## A change, step by step

`Game.commit` checks, `History` remembers, then `apply` updates the picture, the scripts, the other players (`edit`) and the `Saver`. The saver keeps a journal in the browser until the database has the change, retries after network trouble, and offers the journal back after a crash. Before a session's first change a version of the island is kept.

Undo compares before it acts: whatever someone else changed since is left alone.

## Multiplayer

Movement is 15 small messages a second, only when something changed, and less often for people far away. It never touches the database. Newcomers get the last three minutes of changes on top of what they loaded, which covers anything not saved yet. After losing the connection, changes made meanwhile are sent on return.

Documents are Yjs documents, merged on the server while open and stored with their merge state.

## Clubs

Clubs are not tied to an island. `core/clubs.ts` holds all state and actions, `ui/clubs.tsx` and `ui/clubparts.tsx` draw them. Messages are saved and read only through the `gn_club_*` functions, which check membership and role every time and leave out the words of people the reader has blocked.

`/hub` is a second WebSocket, one per window, for what is not worth saving: who is online, who is typing, who is in a voice channel, voice signalling, and "something is new here" nudges. It never carries message text, so a forged nudge shows nothing the database would not. Its ticket (`gn_hub_ticket`) lists the clubs somebody is in and is renewed every few minutes and after joining or leaving. Without the hub, messages are still sent and are fetched every 45 seconds.

Voice is peer to peer, as on islands, but equally loud for everyone. One microphone is used at a time: joining a club's voice channel turns island voice off, and the other way round.

Message text becomes a small tree in `shared/chat/format.ts` and is drawn from that. It is never inserted as HTML.

## Scripts

Player scripts are a subset of Python run by an interpreter written for this (`shared/script`). They never become JavaScript, so there is nothing to escape to: no page, network, files or credentials. Steps, memory, call depth and effects are counted, and they run in their own thread, which is replaced if it stops answering. Blocks and nodes both produce this Python.

On private islands one player's browser runs them (highest role first, then who came first) and the server relays only the effects. On the public island each visitor runs them for themselves and a script can only change its author's objects. Effects are never saved.

The functions and events are listed in `API` and `EVENTS` in `shared/script/runtime.ts`, which also feed the help and autocomplete.

## Adding things

- An object: one `kind(...)` line in `shared/world/catalog.ts`. Drawing, collisions, thumbnail and shelf follow.
- A tool: one line in `client/src/editor/tools.ts`.
- A script function: `runtime.ts`, plus its `API` line. A test checks that they match.
- A database change: a new migration. Never edit one that has been applied.
