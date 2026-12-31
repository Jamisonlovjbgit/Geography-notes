import { render } from "preact";
import { useEffect } from "preact/hooks";
import { lazy, Suspense } from "preact/compat";
import "./styles.css";
import * as S from "./core/state.ts";
import { connect, db, listen, rpc } from "./core/api.ts";
import { Game, progress } from "./core/game.ts";
import { Editor, placing } from "./editor/editor.ts";
import { MAIN_ISLAND } from "../../shared/world/config.ts";
import { EMPTY, type Progress } from "../../shared/world/journal.ts";
import { AccountPanel, Start, startSession } from "./ui/start.tsx";
import { Hud, loadIslands, Tabs, Toasts } from "./ui/hud.tsx";
import { EditorUI, shelfOpen } from "./ui/editor.tsx";
import * as P from "./ui/panels.tsx";
import * as C from "./core/clubs.ts";
const Clubs = lazy(() => import("./ui/clubs.tsx").then((m) => ({ default: m.Clubs }))), Studio = lazy(() => import("./ui/studio.tsx")), TextPanel = lazy(() => import("./ui/text.tsx")), Dev = lazy(() => import("./ui/dev.tsx").then((m) => ({ default: m.Dev })));
let game: Game, editor: Editor, deaf: (() => void) | null = null, offered = "";
/** Load who this is. False when a name still has to be chosen. */
async function begin(name?: string): Promise<boolean> {
  const { data } = await db.auth.getSession(); if (!data.session) { S.user.value = null; return false; } S.user.value = { id: data.session.user.id, email: data.session.user.email ?? "" }; const b = await startSession(name); if (b.banned_until && Date.parse(b.banned_until) > Date.now()) { await db.auth.signOut(); S.user.value = null; throw new Error(`This account is suspended until ${new Date(b.banned_until).toLocaleString()}.`); } if (!b.profile) return false;
  S.profile.value = b.profile; S.moderator.value = b.moderator; const saved = b.preferences?.journal as Partial<Progress> | undefined, local = progress.value; progress.value = { ...EMPTY, ...saved, found: [...new Set([...(saved?.found ?? []), ...local.found])], specimens: [...new Set([...(saved?.specimens ?? []), ...local.specimens])] }; void rpc<boolean>("gn_am_developer").then((d) => { S.developer.value = d; }).catch(() => {}); await loadIslands();
  const count = () => void rpc<{ read: boolean }[]>("gn_my_notices").then((n) => { const u = n.filter((x) => !x.read).length; if (u > S.unread.value) S.toast("You have a new notice.", "info", { label: "Open", run: () => game.show("people") }); S.unread.value = u; }).catch(() => {}); deaf?.(); deaf = listen(b.profile.id, count, () => void C.loadDirects().catch(() => {})); count(); C.onOpen(() => game.show("clubs")); C.onVoice(() => game.stopVoice()); void C.start(); if (S.here.value) await game.enter(S.here.value.id, { pos: [...game.body.pos], yaw: game.yaw }); return true;
}
function App() {
  const s = S.settings.value, p = S.panel.value, close = () => game.close(), here = S.here.value; useEffect(() => { document.documentElement.style.setProperty("--size", `${15 * s.uiScale}px`); document.documentElement.classList.toggle("contrast", s.contrast); }, [s.uiScale, s.contrast]); if (S.failure.value) return <main class="title"><section class="card"><h1>Geography Notes</h1><p class="error">{S.failure.value}</p><button class="btn main" onClick={() => location.reload()}>Try again</button></section></main>;
  // An invite link is offered once, and once more after signing in.
  useEffect(() => { const code = C.invited.value, key = `${code}:${S.profile.value?.id}`; if (code && S.ready.value && here && !p && offered !== key) { offered = key; game.show(S.profile.value ? "clubs" : "account"); } }, [S.ready.value, !!here, S.profile.value?.id, p]);
  if (!S.ready.value) return S.loading.value && !here ? <div class="loading">{S.loading.value}</div> : <><Start g={game} begin={begin} /><Toasts /></>; const props = { g: game, close };
  return <>{p !== "photo" && p !== "clubs" && <div class="hud"><Tabs g={game} />{here && <Hud g={game} />}{here && <EditorUI e={editor} />}</div>}{S.loading.value && <div class="loading">{S.loading.value}</div>}<Suspense fallback={null}>{!here ? null : p === "menu" ? <P.Menu {...props} /> : p === "settings" ? <P.Settings {...props} /> : p === "create" ? <P.Create {...props} /> : p === "islands" ? <P.Islands {...props} /> : p === "explore" ? <P.Explore {...props} /> : p === "people" ? <P.People {...props} /> : p === "map" ? <P.MapPanel {...props} /> : p === "journal" ? <P.Journal {...props} /> : p === "library" ? <P.Library {...props} /> : p === "share" ? <P.Share {...props} /> : p === "history" ? <P.Versions {...props} /> : p === "profile" ? <P.Profile {...props} /> : p === "emote" ? <P.Emote {...props} /> : p === "clubs" ? <Clubs {...props} /> : p === "photo" ? <P.Photo {...props} /> : p === "help" ? <P.Help {...props} /> : p === "account" ? <AccountPanel close={close} begin={begin} /> : p === "text" ? <TextPanel key={S.target.value} {...props} /> : p === "studio" ? <Studio key={S.target.value} {...props} /> : p === "dev" && S.developer.value ? <Dev {...props} /> : null}</Suspense><Toasts /></>;
}
async function boot(): Promise<void> {
  const code = new URLSearchParams(location.search).get("club"); if (code && /^[a-z2-9]{10}$/.test(code)) { C.invited.value = code; history.replaceState(null, "", location.pathname); }
  try { progress.value = { ...EMPTY, ...(JSON.parse(localStorage.getItem("gn:journal") ?? "{}") as Partial<Progress>) }; } catch { /* start fresh */ }
  try { await connect(); game = new Game(document.getElementById("view") as HTMLCanvasElement); editor = new Editor(game); game.input.on("shelf", () => { if (S.canBuild.value) { shelfOpen.value = !shelfOpen.value; if (shelfOpen.value) game.unlock(); else { placing.value = null; } } else S.toast("You can build on your own islands. Press T to make one."); }); game.input.on("dev", () => { if (S.developer.value) game.show(S.panel.value === "dev" ? null : "dev"); }); } catch (e) { S.failure.value = (e as Error).message; render(<App />, document.getElementById("ui")!); return; }
  if (import.meta.env.DEV) Object.assign(window, { gn: { game, editor, S, C } }); const { data } = await db.auth.getSession().catch(() => ({ data: { session: null } })); let known = false; if (data.session) try { known = await begin(); } catch (e) { S.toast((e as Error).message, "bad"); } S.ready.value = known; render(<App />, document.getElementById("ui")!); game.start();
  const ask = new URLSearchParams(location.search).get("island"); if (!(ask && (await game.enter(ask))) && !(await game.enter(MAIN_ISLAND)) && !S.here.value) S.failure.value = "The main island could not be opened. Check the connection and try again.";
}
void boot();
