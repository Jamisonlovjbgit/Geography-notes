# Setup

## Without Supabase

`npm run dev:local` starts the client, the game server and an in-memory Postgres that runs the real migrations. Set `GN_LOCAL_DATA=/some/folder` to keep the data. It refuses to start in staging or production. It has no file storage, realtime or edge functions: island pictures are drawn as maps, notices are polled, and accounts cannot be deleted.

## With Supabase

1. Make a project for each environment.
2. Apply `supabase/migrations/` in order (`supabase db push`, or paste them into the SQL editor). `20261221223751_island_game_init.sql` belongs to an older game in the same project; a new project does not need it.
3. Deploy `supabase/functions/gn-account` with JWT verification on. It deletes accounts.
4. Copy `.env.example` to `.env` and fill it in. Read the ticket secret in the SQL editor:
   ```sql
   select value from gn_private.settings where key = 'ticket_secret';
   ```
5. Authentication: set the site URL and redirect list to your address, and configure SMTP. Consider turning on email confirmation (it is off now) and a longer minimum password.
6. `npm run dev`, or `npm run build` then `npm start`.

Roles that only the project owner can give:

```sql
insert into gn_private.moderators (user_id) select id from public.gn_profiles where name_key = 'their name';
insert into gn_private.developers (user_id) select id from public.gn_profiles where name_key = 'their name';
```

Names are in lower case there. Moderators get a Reports list under People; developers get the F12 tools, and what they do is written to `gn_private.dev_log`.

To replace the ticket secret, update that row, then `GN_TICKET_SECRET`, then restart the server. Connected players rejoin by themselves.

## Deployment

One Node process serves the built client, `/play` (WebSocket) and `/healthz`. Any host that runs Node and keeps WebSockets open will do.

```sh
npm ci && npm run build
GN_ENV=production GN_ORIGINS=https://your.address npm start
```

Put HTTPS in front: pointer lock, microphones and installing as an app need it.

## Tests

| Command | Covers |
|---|---|
| `npm run typecheck` | All TypeScript |
| `npm test` | Rules, world generation, walking, scripts, autosave, undo, SQL permissions, game server |
| `npm run test:e2e` | The real client in a browser with two players. About ten minutes without a graphics card |

The browser test uses a packaged Chromium for Linux; set `CHROME_PATH` to use your own.
