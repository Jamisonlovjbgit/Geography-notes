# Setup

## Without Supabase

`npm run dev:local` starts the client, the game server and an in-memory Postgres that runs the real migrations. Set `GN_LOCAL_DATA=/some/folder` to keep the data. It refuses to start in staging or production. It has no file storage, realtime or edge functions: island pictures are drawn as maps, notices are polled, and accounts cannot be deleted.

## With Supabase

1. Make a project for each environment.
2. Apply `supabase/migrations/` in order (`supabase db push`, or paste them into the SQL editor). `20261221223751_island_game_init.sql` belongs to an older game in the same project; a new project does not need it.
3. Deploy `supabase/functions/gn-account` with JWT verification on. It deletes accounts. The existing `island-game` project already has this function deployed; keep its JWT verification enabled.
4. Copy `.env.example` to `.env`. The project URL and public `sb_publishable_` key are prefilled for the connected `island-game` project. Do not replace that key with a `sb_secret_` or `service_role` key. Read the private ticket secret in the SQL editor:
   ```sql
   select value from gn_private.settings where key = 'ticket_secret';
   ```
5. Authentication: set the site URL and redirect list to your address, configure SMTP, and enable leaked-password protection. Consider turning on email confirmation and setting a longer minimum password.
6. `npm run dev`, or `npm run build` then `npm start`. The development command loads `.env` automatically. `npm start` expects the same values to be configured in your host's environment settings.

The live `island-game` database also has the `20261224005547_gn_production_hardening.sql` migration. It is included in this repository so the checked-in migration history matches the live project. Do not rerun it manually; it uses `IF NOT EXISTS` for indexes, but normal deployments should use the migration runner.

Roles that only the project owner can give:

```sql
insert into gn_private.moderators (user_id) select id from public.gn_profiles where name_key = 'their name';
insert into gn_private.developers (user_id) select id from public.gn_profiles where name_key = 'their name';
```

Names are in lower case there. Moderators get a Reports list under People; developers get the F12 tools, and what they do is written to `gn_private.dev_log`.

To replace the ticket secret, update that row, then `GN_TICKET_SECRET`, then restart the server. Connected players rejoin by themselves.

## Deployment

One Node process serves the built client, `/play` and `/hub` (WebSockets) and `/healthz`. Any host that runs Node and keeps WebSockets open will do.

```sh
npm ci && npm run build
GN_ENV=production \
VITE_SUPABASE_URL=https://your-project.supabase.co \
VITE_SUPABASE_KEY=sb_publishable_your_key \
GN_TICKET_SECRET=your_private_ticket_secret \
GN_ORIGINS=https://your.address npm start
```

Set `VITE_SUPABASE_URL`, `VITE_SUPABASE_KEY`, `GN_TICKET_SECRET`, `GN_ENV=production`, and `GN_ORIGINS` in the host dashboard. The ticket secret is private and must never be committed. `GN_ORIGINS` should contain the exact HTTPS origin serving the game. Put HTTPS in front: pointer lock, microphones and installing as an app need it.

## Tests

| Command | Covers |
|---|---|
| `npm run typecheck` | All TypeScript |
| `npm test` | Rules, world generation, walking, scripts, autosave, undo, SQL permissions, game server, clubs |
| `npm run test:e2e` | The real client in a browser with two players. About twelve minutes without a graphics card |

The browser test uses a packaged Chromium for Linux; set `CHROME_PATH` to use your own.
