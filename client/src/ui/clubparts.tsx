/** The pieces of the clubs screen: one message, cards for links, and every dialog. */
import type { ComponentChildren, JSX } from "preact";
import { Fragment } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Game } from "../core/game.ts";
import * as S from "../core/state.ts";
import * as C from "../core/clubs.ts";
import { rpc } from "../core/api.ts";
import { cards, format, plain, type Block, type Card, type Inline } from "../../../shared/chat/format.ts";
import { ago, Button, Choice, Empty, Face, Field, Icon, Panel, Toggle, useLoad } from "./kit.tsx";

export type Dialog = null | { d: "create" | "invite" | "settings" | "leave" | "pins" } | { d: "person"; id: string; name: string } | { d: "channel"; channel: C.Channel | null } | { d: "report"; line: C.Line } | { d: "erase"; line: C.Line };
type Ask = (d: Dialog) => void;
const EMOJI = "👍 👎 ❤️ 😂 😊 😍 🤔 😮 😢 😡 🥳 😴 👋 👏 🙏 💪 🙌 👀 🤝 ✌️ 🎉 ✨ 🔥 💯 ✅ ❌ ❓ ❗ 💡 📌 🏝️ 🏔️ 🌋 🗺️ 🧭 ⛺ 🌲 🌊 🌧️ ☀️ 🌙 ⭐ 🌱 🐚 🐟 🏠 🔨 🎨".split(" "), QUICK = ["👍", "❤️", "😂"];
const COLOURS = ["#2c6a66", "#3d6b8e", "#5f8f4d", "#b98525", "#c8553d", "#a5563f", "#8a5a83", "#5c6470"];
const REASONS: [string, string][] = [["harassment", "Harassment"], ["hate", "Hate"], ["sexual", "Sexual content"], ["spam", "Spam"], ["other", "Something else"]];

export const initials = (n: string) => n.split(/\s+/).slice(0, 2).map((w) => [...w][0]?.toUpperCase()).join("");
export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export const iconOf = (h: C.Channel) => (h.kind === "voice" ? "volume" : h.kind === "news" ? "megaphone" : "hash");
export const nameIn = (club: string, id: string, extra?: Record<string, string>) => extra?.[id] ?? C.people.value[club]?.members.find((m) => m.id === id)?.name ?? "someone";
const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => S.toast("Link copied.", "good"), () => S.toast("Copying was not allowed. Select the link and copy it.", "bad"));

// ---- Cards --------------------------------------------------------------------------------------

export interface Peek { id: string; name: string; about: string; colour: string; members: number; joined: boolean }
export function ClubCard({ x, join, opened }: { x: Peek; join: { code: string } | { club: string }; opened?: () => void }) {
  const [busy, wait] = useState(false), n = `${x.members} member${x.members === 1 ? "" : "s"}`, inside = x.joined || C.clubs.value.some((c) => c.id === x.id);
  return <div class="clubcard" style={{ "--c": x.colour }}><b class="mark">{initials(x.name)}</b><div class="grow"><b>{x.name}</b><small>{x.about ? `${x.about.replace(/[.\s]+$/, "")}. ${n}` : n}</small></div>{inside ? <Button onClick={() => { C.go(x.id); opened?.(); }}>Open</Button> : <Button kind="main" disabled={busy} onClick={() => { wait(true); void C.arrive(join).then(opened, (e) => { S.say(e); wait(false); }); }}>Join</Button>}</div>;
}
export function Invited({ code }: { code: string }) {
  const l = useLoad(async () => ({ club: await rpc<Peek | null>("gn_peek_club", { p_code: code }) })), done = () => { C.invited.value = null; };
  return <section class="invited"><h2>You have been invited</h2>{l.error ? <p class="error">{l.error}</p> : l.data && (l.data.club ? <ClubCard x={l.data.club} join={{ code }} opened={done} /> : <p>That invite has run out. Ask for a new one.</p>)}<Button kind="quiet" onClick={done}>Not now</Button></section>;
}
function CardView({ g, card, leave }: { g: Game; card: Card; leave(): void }) {
  const l = useLoad(async () => (card.kind === "club" ? { club: await rpc<Peek | null>("gn_peek_club", { p_code: card.code }) } : { island: await rpc<{ role: string; island?: { name: string }; owner_name?: string | null }>("gn_island_access", { p_island: card.id }) })); if (!l.data) return null;
  if (card.kind === "club") { const x = (l.data as { club: Peek | null }).club; return x ? <ClubCard x={x} join={{ code: card.code }} /> : <div class="clubcard"><div class="grow"><b>Club invite</b><small>This invite has run out.</small></div></div>; }
  const i = (l.data as { island: { island?: { name: string }; owner_name?: string | null } }).island;
  return <div class="clubcard"><b class="mark"><Icon n="map" /></b><div class="grow"><b>{i.island?.name ?? "A private island"}</b><small>{!i.island ? "You have not been invited to it." : i.owner_name ? `By ${i.owner_name}` : "The island everyone shares"}</small></div>{i.island && <Button kind="main" onClick={() => { leave(); void g.enter(card.id); }}>Travel there</Button>}</div>;
}
export const Cards = ({ g, text, leave }: { g: Game; text: string; leave(): void }) => <>{cards(text, location.origin).map((x) => <CardView key={JSON.stringify(x)} g={g} card={x} leave={leave} />)}</>;

// ---- One message --------------------------------------------------------------------------------

function Hidden({ children }: { children: ComponentChildren }) { const [open, show] = useState(false); return <button type="button" class={`hide ${open ? "open" : ""}`} aria-label={open ? undefined : "Hidden text. Show it"} onClick={() => show(!open)}><span>{children}</span></button>; }
export function Rich({ text, name }: { text: string; name(id: string): string }) {
  const me = S.user.value?.id, blocks = useMemo(() => format(text), [text]);
  const node = (n: Inline, i: number): JSX.Element => {
    switch (n.t) {
      case "text": return <Fragment key={i}>{n.s}</Fragment>; case "bold": return <b key={i}>{n.c.map(node)}</b>; case "italic": return <em key={i}>{n.c.map(node)}</em>; case "strike": return <s key={i}>{n.c.map(node)}</s>; case "hidden": return <Hidden key={i}>{n.c.map(node)}</Hidden>; case "code": return <code key={i}>{n.s}</code>;
      case "link": return <a key={i} href={n.url} target="_blank" rel="noopener noreferrer nofollow">{n.url}</a>; case "who": return <span key={i} class={`at ${n.id === me ? "me" : ""}`}>@{name(n.id)}</span>; case "everyone": return <span key={i} class="at me">@everyone</span>;
    }
  };
  const block = (b: Block, i: number) => (b.t === "code" ? <pre key={i}>{b.s}</pre> : b.t === "list" ? <ul key={i}>{b.items.map((x, k) => <li key={k}>{x.map(node)}</li>)}</ul> : b.t === "quote" ? <blockquote key={i}>{b.c.map(node)}</blockquote> : <p key={i}>{b.c.map(node)}</p>);
  return <div class="words">{blocks.map(block)}</div>;
}
export function Emoji({ pick, close }: { pick(e: string): void; close(): void }) {
  const box = useRef<HTMLDivElement>(null); useEffect(() => { const f = (e: Event) => { if (!box.current?.contains(e.target as Node)) close(); }; document.addEventListener("pointerdown", f); return () => document.removeEventListener("pointerdown", f); }, []);
  return <div class="emoji" ref={box} role="menu" aria-label="Emoji" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); close(); } }}>{EMOJI.map((e) => <button type="button" role="menuitem" key={e} aria-label={e} onClick={() => { pick(e); close(); }}>{e}</button>)}</div>;
}
export function Message({ g, l, c, first, ask, reply, edit, close }: { g: Game; l: C.Line; c: C.Club; first: boolean; ask: Ask; reply(l: C.Line): void; edit(l: C.Line): void; close(): void }) {
  const [on, tap] = useState(false), [faces, open] = useState(false), me = S.user.value!.id, own = l.author === me, author = l.name ?? "Deleted account", person = () => { if (l.author) ask({ d: "person", id: l.author, name: author }); }, theirs = C.people.value[c.id]?.members.find((m) => m.id === l.author)?.rank ?? 0;
  const tool = (n: string, title: string, run: () => void, kind = "") => <button class={kind} title={title} aria-label={title} onClick={() => { tap(false); run(); }}><Icon n={n} size={16} /></button>, stamp = <time title={new Date(l.at).toLocaleString()}>{clock(l.at)}</time>;
  if (l.hidden) return <div class="line blocked"><small>Message from somebody you blocked.</small></div>;
  return <article class={`line ${first ? "first" : ""} ${l.me && !own ? "called" : ""} ${on || faces ? "on" : ""}`} id={`m${l.id}`} aria-label={`${author}, ${clock(l.at)}`} onClick={(e) => { if (S.touch.value && !(e.target as HTMLElement).closest("button, a")) tap(!on); }}>
    {l.reply && <button class="answer" onClick={() => document.getElementById(`m${l.reply!.id}`)?.scrollIntoView({ block: "center" })}><Icon n="reply" size={14} /><b>{l.reply.name ?? "Deleted account"}</b> {plain(l.reply.body, (id) => nameIn(c.id, id)) || "Hidden"}</button>}
    {first ? <button class="who" onClick={person} aria-label={`About ${author}`}><Face name={author} look={l.look} /></button> : stamp}
    <div class="said">{first && <div class="by"><button onClick={person}>{author}</button>{stamp}</div>}<Rich text={l.body} name={(id) => nameIn(c.id, id, l.mentions)} />{(l.edited || l.pinned) && <small class="edited">{[l.edited && "edited", l.pinned && "pinned"].filter(Boolean).join(", ")}</small>}<Cards g={g} text={l.body} leave={close} />
      {l.reactions.length > 0 && <div class="reactions">{l.reactions.map((r) => <button key={r.emoji} class={r.mine ? "on" : ""} aria-pressed={r.mine} aria-label={`${r.emoji}, ${r.n}`} onClick={() => void C.react(l, r.emoji, !r.mine)}>{r.emoji} <span>{r.n}</span></button>)}</div>}</div>
    <div class="acts">{QUICK.map((e) => <button key={e} aria-label={`React with ${e}`} onClick={() => { tap(false); void C.react(l, e, !l.reactions.some((r) => r.emoji === e && r.mine)); }}>{e}</button>)}{tool("smile", "Another reaction", () => open(!faces))}{tool("reply", "Reply", () => reply(l))}{own && tool("pencil", "Edit", () => edit(l))}{c.rank >= 2 && tool(l.pinned ? "pinOff" : "pin", l.pinned ? "Unpin" : "Pin", () => void C.pin(l, !l.pinned))}{l.author && !own && tool("flag", "Report", () => ask({ d: "report", line: l }))}{(own || (c.rank >= 2 && c.rank >= theirs)) && tool("trash", "Delete", () => ask({ d: "erase", line: l }), "danger")}{faces && <Emoji pick={(e) => void C.react(l, e, true)} close={() => open(false)} />}</div>
  </article>;
}

// ---- Dialogs ------------------------------------------------------------------------------------

export function Dialogs({ g, c, h, dialog: d, ask, leave }: { g: Game; c: C.Club | null; h: C.Channel | null; dialog: NonNullable<Dialog>; ask: Ask; leave(): void }) {
  const close = () => ask(null); if (d.d === "create") return <Create close={close} />; if (d.d === "person") return <Person key={d.id} id={d.id} name={d.name} c={c} close={close} />; if (!c) return null;
  switch (d.d) {
    case "invite": return <Invite c={c} close={close} />; case "settings": return <Settings c={c} close={close} ask={ask} />; case "channel": return <ChannelForm key={d.channel?.id} c={c} h={d.channel} close={close} />;
    case "pins": return h && <Pins g={g} c={c} h={h} close={close} leave={leave} />; case "report": return <Report line={d.line} close={close} />;
    case "leave": return <Panel title={`Leave ${c.name}?`} close={close} foot={<><Button onClick={close}>Stay</Button><Button kind="danger" onClick={() => void C.part(c.id).then(close, S.say)}>Leave club</Button></>}><p>{c.open ? "You can join again whenever you like." : "You will need a new invite to come back."} What you wrote stays.</p></Panel>;
    case "erase": return <Panel title="Delete this message?" close={close} foot={<><Button onClick={close}>Keep it</Button><Button kind="danger" onClick={() => { void C.erase(d.line); close(); }}>Delete</Button></>}><blockquote class="quoted">{plain(d.line.body, (id) => nameIn(c.id, id, d.line.mentions)).slice(0, 300)}</blockquote><p>It cannot be brought back.</p></Panel>;
  }
}
const Swatches = ({ value, set }: { value: string; set(v: string): void }) => <div class="choice" role="radiogroup" aria-label="Colour"><span>Colour</span><div>{COLOURS.map((x) => <button type="button" role="radio" key={x} aria-checked={x === value} aria-label={x} class={`dot ${x === value ? "picked" : ""}`} style={{ background: x }} onClick={() => set(x)} />)}</div></div>;

function Create({ close }: { close(): void }) {
  const [name, setName] = useState(""), [about, setAbout] = useState(""), [colour, paint] = useState(() => COLOURS[Math.floor(Math.random() * COLOURS.length)]!), [open, setOpen] = useState(false), [busy, wait] = useState(false), key = useRef(crypto.randomUUID()), ok = name.trim().length >= 2 && !busy;
  const go = async () => { if (!ok) return; wait(true); try { await C.make(key.current, name.trim(), about.trim(), colour, open); S.toast(`${name.trim()} is ready. Its name, top left, opens a menu with invites.`, "good"); close(); } catch (e) { S.say(e); wait(false); } };
  return <Panel title="Start a club" close={close} foot={<Button kind="main" disabled={!ok} onClick={() => void go()}>{busy ? "Making it" : "Create club"}</Button>}><form onSubmit={(e) => { e.preventDefault(); void go(); }}><Field label="Name"><input maxLength={40} value={name} placeholder="Saturday mapmakers" onInput={(e) => setName(e.currentTarget.value)} /></Field><Field label="What it is about"><input maxLength={200} value={about} onInput={(e) => setAbout(e.currentTarget.value)} /></Field><Swatches value={colour} set={paint} /><Toggle label="Anyone can join" hint="Listed under Find clubs. Otherwise people need an invite." value={open} set={setOpen} /><button type="submit" hidden /></form></Panel>;
}
function Invite({ c, close }: { c: C.Club; close(): void }) {
  const [days, setDays] = useState("7"), [uses, setUses] = useState("0"), [link, put] = useState<string | null>(null), [sent, mark] = useState<string[]>([]), f = useLoad(() => rpc<{ friends: { id: string; name: string; look: C.Direct["look"]; state: string }[] }>("gn_my_people")), inside = new Set(C.people.value[c.id]?.members.map((m) => m.id)), friends = f.data?.friends.filter((p) => p.state === "friends" && !inside.has(p.id)) ?? [];
  const get = async () => { const l = link ?? (await C.inviteLink(c.id, Number(days), Number(uses) || null)); put(l); return l; };
  return <Panel title={`Invite to ${c.name}`} close={close}><div data-first tabIndex={-1} />{link ? <Field label="Send this to anyone you want here"><div class="row"><input readOnly value={link} onFocus={(e) => e.currentTarget.select()} /><Button kind="main" icon="copy" onClick={() => copy(link)}>Copy</Button></div></Field> : <><div class="cols"><Field label="Works for"><select value={days} onChange={(e) => setDays(e.currentTarget.value)}><option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option></select></Field><Field label="How many people"><select value={uses} onChange={(e) => setUses(e.currentTarget.value)}><option value="0">Any number</option><option value="1">One</option><option value="10">10</option><option value="50">50</option></select></Field></div><Button kind="main" icon="link" onClick={() => void get().catch(S.say)}>Make an invite link</Button></>}
    {friends.length > 0 && <><h3>Send it to friends</h3><ul class="list">{friends.map((p) => <li key={p.id}><Face name={p.name} look={p.look} on={C.online.value.has(p.id)} /><b class="grow">{p.name}</b><Button disabled={sent.includes(p.id)} onClick={() => void get().then((l) => C.tell(p.id, `Join me in ${c.name}: ${l}`)).then(() => mark((s) => [...s, p.id]), S.say)}>{sent.includes(p.id) ? "Sent" : "Send"}</Button></li>)}</ul></>}</Panel>;
}
function ChannelForm({ c, h, close }: { c: C.Club; h: C.Channel | null; close(): void }) {
  const [name, setName] = useState(h?.name ?? ""), [topic, setTopic] = useState(h?.topic ?? ""), [kind, setKind] = useState<C.Channel["kind"]>(h?.kind ?? "text"), [sure, ask] = useState(false);
  const save = async () => { if (!name.trim()) return; try { const id = await C.change<string>(c.id, "gn_save_channel", { p_club: c.id, p_channel: h?.id ?? null, p_patch: { name: name.trim(), topic: topic.trim(), ...(h ? {} : { kind }) } }); if (!h && kind !== "voice") C.go(c.id, id); close(); } catch (e) { S.say(e); } };
  const move = async (by: number) => { const same = c.channels.filter((x) => (x.kind === "voice") === (h!.kind === "voice")), other = same[same.findIndex((x) => x.id === h!.id) + by]; if (other) try { await C.change(c.id, "gn_order_channels", { p_club: c.id, p_ids: c.channels.map((x) => (x.id === h!.id ? other.id : x.id === other.id ? h!.id : x.id)) }); } catch (e) { S.say(e); } };
  return <Panel title={h ? h.name : "New channel"} close={close} foot={<>{h && <Button kind="danger" onClick={() => (sure ? void C.change(c.id, "gn_delete_channel", { p_channel: h.id }).then(close, S.say) : ask(true))}>{sure ? "Yes, with everything in it" : "Delete channel"}</Button>}<Button kind="main" disabled={!name.trim()} onClick={() => void save()}>{h ? "Save" : "Create channel"}</Button></>}><form onSubmit={(e) => { e.preventDefault(); void save(); }}>{!h && <Choice label="Kind" value={kind} options={[{ id: "text", label: "Text" }, { id: "voice", label: "Voice" }, { id: "news", label: "News", note: "Only moderators and above write" }]} set={setKind} />}<Field label="Name"><input maxLength={32} value={name} onInput={(e) => setName(e.currentTarget.value)} /></Field>{kind !== "voice" && <Field label="Topic" hint="Shown at the top of the channel."><input maxLength={200} value={topic} onInput={(e) => setTopic(e.currentTarget.value)} /></Field>}{h && <div class="row"><Button onClick={() => void move(-1)}>Move up</Button><Button onClick={() => void move(1)}>Move down</Button></div>}<button type="submit" hidden /></form></Panel>;
}
function Settings({ c, close, ask }: { c: C.Club; close(): void; ask: Ask }) {
  const [tab, open] = useState<"about" | "people" | "invites">(c.rank >= 3 ? "about" : "people"), [name, setName] = useState(c.name), [about, setAbout] = useState(c.about), [colour, paint] = useState(c.colour), [free, setFree] = useState(c.open), [typed, type] = useState(""), l = useLoad(() => rpc<{ code: string; maker: string; uses: number; max: number | null; expires: string }[]>("gn_club_invites", { p_club: c.id })), p = C.people.value[c.id];
  const save = () => void C.change(c.id, "gn_update_club", { p_club: c.id, p_patch: { name: name.trim(), about: about.trim(), colour, open: free } }).then(() => { S.toast("Saved.", "good"); close(); }, S.say);
  return <Panel title="Club settings" close={close} foot={tab === "about" ? <Button kind="main" onClick={save}>Save</Button> : undefined}><div data-first tabIndex={-1} /><Choice label="" value={tab} options={[...(c.rank >= 3 ? [{ id: "about" as const, label: "Club" }] : []), { id: "people" as const, label: "People" }, { id: "invites" as const, label: "Invites" }]} set={open} />
    {tab === "about" && <><Field label="Name"><input maxLength={40} value={name} onInput={(e) => setName(e.currentTarget.value)} /></Field><Field label="What it is about"><textarea maxLength={200} value={about} onInput={(e) => setAbout(e.currentTarget.value)} /></Field><Swatches value={colour} set={paint} /><Toggle label="Anyone can join" hint="Listed under Find clubs." value={free} set={setFree} />{c.rank === 4 && <><h3>Delete the club</h3><Field label={`Type ${c.name} to delete it with every message`}><div class="row"><input value={typed} onInput={(e) => type(e.currentTarget.value)} /><Button kind="danger" disabled={typed.trim() !== c.name} onClick={() => void C.end(c.id, typed).then(close, S.say)}>Delete</Button></div></Field></>}</>}
    {tab === "people" && <><ul class="list">{p?.members.map((m) => <li key={m.id}><Face name={m.name} look={m.look} /><div class="grow"><b>{m.name}</b><small>{C.RANKS[m.rank]}</small></div>{m.id !== S.user.value?.id && <Button onClick={() => ask({ d: "person", id: m.id, name: m.name })}>Open</Button>}</li>)}</ul><h3>Banned</h3>{!p?.banned.length && <Empty>Nobody.</Empty>}<ul class="list">{p?.banned.map((b) => <li key={b.id}><b class="grow">{b.name}</b><Button onClick={() => void C.change(c.id, "gn_club_unban", { p_club: c.id, p_user: b.id }, { people: true }).catch(S.say)}>Lift the ban</Button></li>)}</ul></>}
    {tab === "invites" && <>{l.data && !l.data.length && <Empty>No open invites.</Empty>}<ul class="list">{l.data?.map((i) => <li key={i.code}><div class="grow"><b>{i.code}</b><small>By {i.maker}. Used {i.uses}{i.max ? ` of ${i.max}` : ""} times. Until {new Date(i.expires).toLocaleDateString()}.</small></div><Button icon="copy" title="Copy link" onClick={() => copy(`${location.origin}/?club=${i.code}`)} /><Button icon="trash" title="Remove invite" onClick={() => void rpc("gn_drop_club_invite", { p_club: c.id, p_code: i.code }).then(l.again, S.say)} /></li>)}</ul></>}</Panel>;
}
function Person({ id, name, c, close }: { id: string; name: string; c: C.Club | null; close(): void }) {
  const me = id === S.user.value?.id, m = c ? C.people.value[c.id]?.members.find((x) => x.id === id) : undefined, [sure, ask] = useState<string | null>(null), l = useLoad(() => rpc<{ bio?: string; can_message?: boolean; can_ask?: boolean; blocked?: boolean }>("gn_profile", { p_user: id })), p = l.data, below = !!c && !!m && !me && c.rank >= 2 && m.rank < c.rank, quiet = C.quietFor.value.has(id), on = me || C.online.value.has(id);
  /** Things that are hard to take back ask once more. */
  const twice = (key: string, label: string, again: string, f: () => Promise<unknown>, kind: "" | "danger" = "danger") => <Button kind={kind} onClick={() => (sure === key ? void f().then(close, S.say) : ask(key))}>{sure === key ? again : label}</Button>, change = (fn: string, args: Record<string, unknown>) => C.change(c!.id, fn, { p_club: c!.id, p_user: id, ...args }, { user: id });
  const block = () => void rpc("gn_block", { p_user: id, p_block: !p!.blocked }).then(() => { l.again(); void C.loadDirects().catch(() => {}); if (C.channel.value) void C.refresh(C.channel.value.id); }, S.say), silence = () => { const s = new Set(C.quietFor.value); if (quiet) s.delete(id); else s.add(id); C.quietFor.value = s; C.volumes(); };
  return <Panel title={name} close={close}><div data-first tabIndex={-1} /><div class="row"><Face name={name} look={m?.look} on={on} /><div class="grow">{m && <b>{C.RANKS[m.rank]}</b>}<small style={{ display: "block" }}>{on ? "Online" : "Offline"}</small></div></div>{p?.bio && <p style={{ marginTop: ".8rem" }}>{p.bio}</p>}{l.error && <p class="error">{l.error}</p>}
    {!me && p && <div class="row wrap" style={{ marginTop: "1rem" }}>{p.can_message && !p.blocked && <Button kind="main" icon="chat" onClick={() => { C.goDirect({ id, name }); close(); }}>Message</Button>}{p.can_ask && !p.blocked && <Button icon="plus" onClick={() => void rpc("gn_ask_friend", { p_user: id }).then(() => { S.toast(`Asked ${name} to be friends.`, "good"); l.again(); }, S.say)}>Add friend</Button>}<Button icon={quiet ? "ears" : "deaf"} onClick={silence}>{quiet ? "Hear in voice" : "Silence in voice"}</Button><Button kind="danger" onClick={block}>{p.blocked ? "Unblock" : "Block"}</Button></div>}
    {below && c.rank >= 3 && <><h3>In {c.name}</h3><Field label="Role" hint="Moderators remove messages and people, pin, and post news. Admins also manage channels and the club."><select value={C.ROLES[m.rank]} onChange={(e) => { const v = e.currentTarget.value; void change("gn_club_role", { p_role: v }).then(() => S.toast(`${name} is now ${v === "admin" ? "an" : "a"} ${v}.`, "good"), S.say); }}>{C.ROLES.slice(1, c.rank).map((r, i) => <option key={r} value={r}>{C.RANKS[i + 1]}</option>)}</select></Field></>}
    {below && <div class="row wrap" style={{ marginTop: "1rem" }}>{c.rank === 4 && twice("give", "Hand over the club", `Yes, ${name} owns it from now on`, () => change("gn_club_role", { p_role: "owner" }), "")}{twice("kick", "Remove from club", "Yes, remove", () => change("gn_club_remove", {}))}{twice("ban", "Ban", "Yes, ban", () => change("gn_club_remove", { p_ban: true }))}</div>}</Panel>;
}
function Pins({ g, c, h, close, leave }: { g: Game; c: C.Club; h: C.Channel; close(): void; leave(): void }) {
  const l = useLoad(() => rpc<C.Line[]>("gn_club_pins", { p_channel: h.id }));
  return <Panel title={`Pinned in ${h.name}`} close={close}><div data-first tabIndex={-1} />{l.error && <p class="error">{l.error}</p>}{l.data && !l.data.length && <Empty>Nothing is pinned. Moderators pin a message with the buttons beside it.</Empty>}<ul class="list">{l.data?.map((m) => <li key={m.id}><div class="grow"><b>{m.name ?? "Deleted account"}</b><small>{ago(m.at)}</small>{m.hidden ? <small>Message from somebody you blocked.</small> : <><Rich text={m.body} name={(id) => nameIn(c.id, id, m.mentions)} /><Cards g={g} text={m.body} leave={leave} /></>}</div>{c.rank >= 2 && <Button icon="pinOff" title="Unpin" onClick={() => void C.pin(m, false).then(l.again)} />}</li>)}</ul></Panel>;
}
function Report({ line, close }: { line: C.Line; close(): void }) {
  const [why, pick] = useState("harassment"), [text, put] = useState("");
  return <Panel title={`Report ${line.name ?? "this message"}`} close={close}><form onSubmit={(e) => { e.preventDefault(); void rpc("gn_club_report", { p_id: line.id, p_reason: why, p_details: text }).then(() => { S.toast("Thank you. A moderator of the game will look at it.", "good"); close(); }, S.say); }}><Field label="What is wrong"><select value={why} onChange={(e) => pick(e.currentTarget.value)}>{REASONS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Field><Field label="Anything to add" hint="This message and the few they wrote before it are sent along."><textarea maxLength={600} value={text} onInput={(e) => put(e.currentTarget.value)} /></Field><Button type="submit" kind="main">Send report</Button></form></Panel>;
}
