# Geography Notes

**Explore. Create. Connect.**

Geography Notes is a first-person multiplayer world in the browser. Every tab is an island: explore it, write on it, build with a 3D editor, program creations, and meet other players.

## Features

- **Explore:** first-person movement across a shared world and private islands.
- **Create:** rich collaborative documents and a 3D editor with transforms, terrain shaping, undo and redo.
- **Program:** build interactive creations with Python, visual blocks and nodes.
- **Play together:** multiplayer presence, friends, island permissions and live document sync.
- **Clubs:** text, news and voice channels, roles, invites, replies, reactions, mentions, pins and direct messages.

See [the project status](docs/STATUS.md) for tested features, limitations and what is still planned.

## Run locally

Requirements: **Node.js 22.18 or newer**.

```sh
npm install
npm run dev:local
```

Then open [http://localhost:3000](http://localhost:3000).

Local mode starts the game with temporary local data and does not require Supabase. For persistent local data or a connected Supabase environment, follow the [setup guide](docs/SETUP.md).

## Checks

```sh
npm run typecheck
npm test
npm run build
npm run test:e2e
```

The browser end-to-end suite uses packaged Chromium and can take around twelve minutes.

## Project documentation

| Guide | Contents |
|---|---|
| [Status](docs/STATUS.md) | What works, test coverage, known limitations and missing features |
| [Setup](docs/SETUP.md) | Local development, Supabase configuration and deployment |
| [Architecture](docs/ARCHITECTURE.md) | Client, server, networking, persistence and scripting design |
| [Plan](docs/PLAN.md) | Roadmap, engine choices, dependencies and risks |
| [Android app](docs/SETUP.md#android-app) | Capacitor setup, public game-server URL and APK downloads |
| [Self-hosting](docs/SELF_HOSTING.md) | Run your own Docker-based game server |

## Deployment

The production app runs as a Node.js server and needs a host that supports persistent WebSocket connections. See [deployment instructions](docs/SETUP.md#deployment) or the [Docker self-hosting guide](docs/SELF_HOSTING.md) to run your own server.

**Security:** never commit your real `.env` file, Supabase secret/service-role keys, or the private `GN_TICKET_SECRET`. Configure private values in your hosting provider's environment settings.
