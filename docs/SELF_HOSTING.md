# Self-host Geography Notes

This runs the existing Geography Notes Node server and the built website in one container. It serves the web client and the multiplayer WebSocket endpoints (`/play` and `/hub`). Supabase remains the account and persistent island-data backend; this container does not replace it.

## What you need

- A Linux server or computer with Docker Engine and the Docker Compose plugin.
- A public domain name and HTTPS reverse proxy for friends to connect over the internet.
- A Supabase project with the Geography Notes migrations and account function configured (see [Setup](SETUP.md#with-supabase)).

## Configure

1. Clone the repository and enter its folder.
2. Create the private environment file:
   ```sh
   cp .env.example .env
   ```
3. Edit `.env` and set:
   - `GN_ENV=production`
   - `PORT=3000`
   - `VITE_SUPABASE_URL` to your Supabase project URL.
   - `VITE_SUPABASE_KEY` to its public `sb_publishable_` key (or legacy anon key), never a secret/service-role key.
   - `GN_TICKET_SECRET` to the private value read from `gn_private.settings` in that same Supabase project.
   - `GN_ORIGINS` to comma-separated exact HTTPS origins, for example `https://play.example.com,https://localhost`. Include the website origin and `https://localhost` for Android. Do not add a trailing slash.
4. Keep `.env` private. It is ignored by Git and excluded from the Docker build context.

## Start and update

Build and start:

```sh
docker compose up -d --build
```

Check the process:

```sh
docker compose ps
curl http://localhost:3000/healthz
docker compose logs -f geography-notes
```

The health endpoint should return JSON with `ok: true`. Stop it with `docker compose down`. To update after pulling new code, run `git pull` and then `docker compose up -d --build` again.

## HTTPS and public access

Do not expose the container directly as the public HTTPS endpoint. Put a reverse proxy such as Caddy or Nginx in front of port 3000 and configure it to forward normal HTTP requests and WebSocket upgrades. Your public site and WebSocket connections must use HTTPS/WSS. Open TCP 80 and 443 on the host firewall; keep the application port private to the proxy where possible.

The same server serves the website and multiplayer endpoints, so a public URL such as `https://play.example.com` can serve the game and its `/play` and `/hub` sockets. If the web client is hosted on a different origin, add that exact origin to `GN_ORIGINS`.

## Android APK

Set the GitHub Actions repository variable `VITE_GAME_SERVER_URL` to this server's public HTTPS origin (for example, `https://play.example.com`) before building the APK. The server's `GN_ORIGINS` must include `https://localhost` for the Android WebView. Rebuild the APK after changing the public server URL.

## Important limitations

- This is self-hosting the existing central Node server, not the planned peer-to-peer/device-hosting feature. It does not yet let players host islands directly from their phones.
- One running instance is required for the current in-memory multiplayer rooms and clubs hub. Do not run multiple replicas behind a load balancer without adding shared routing/state first.
- Back up and secure the Supabase project separately. The container itself does not provide a local durable database.
- A home-hosted server needs a stable internet connection, router/firewall configuration and a public address or tunnel. Your ISP may block inbound connections or use carrier-grade NAT.
- Docker does not make hosting free: the machine, electricity, internet and domain may have costs.
