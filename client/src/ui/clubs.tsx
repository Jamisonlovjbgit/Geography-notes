/** The clubs screen: clubs on the far left, channels beside them, then what people say and who is there. */
import type { ComponentChildren } from "preact";
import { Fragment } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Game } from "../core/game.ts";
import * as S from "../core/state.ts";
import * as C from "../core/clubs.ts";
import { rpc } from "../core/api.ts";
import { cardOf, plain, readMentions, writeMentions } from "../../../shared/chat/format.ts";
import type { Speaker as Voice } from "../../../shared/net/protocol.ts";
import { Button, Empty, Face, Field, Icon, Panel, useLoad } from "./kit.tsx";
import { ClubCard, Dialogs, type Dialog, Emoji, iconOf, initials, Invited, Message, nameIn, type Peek, Rich, Cards, clock } from "./clubparts.tsx";

const day = (iso: string) => new Date(iso).toDateString(), GAP = 420_000;
const dayName = (iso: string) => { const d = new Date(iso), n = Math.round((new Date(new Date().toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 864e5); return n === 0 ? "Today" : n === 1 ? "Yesterday" : d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) }); };
const Badge = ({ n }: { n: number }) => (n > 0 ? <i class="badge">{n > 99 ? "99+" : n}</i> : null);
type Pane = "rooms" | "talk" | "who";
type Pick = (f: () => void, p?: Pane) => () => void;

export function Clubs({ g, close }: { g: Game; close(): void }) {
  const [dialog, ask] = useState<Dialog>(null), [pane, show] = useState<Pane>("talk"), [who, setWho] = useState(true), c = C.club.value, h = C.channel.value, at = C.at.value, root = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!root.current?.contains(document.activeElement)) root.current?.focus({ preventScroll: true }); if (C.invited.value) C.goDirect(null); else if (!C.club.value && !C.at.value.direct && !C.at.value.find) show("rooms"); void C.loadClubs().catch(S.say); void C.loadDirects().catch(() => {}); }, []);
  // A button that disappears when pressed leaves nothing focused. Esc should still close only the front layer.
  const front = useRef(close); front.current = dialog ? () => ask(null) : close;
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === "Escape" && document.activeElement === document.body) { e.stopImmediatePropagation(); front.current(); } }; window.addEventListener("keydown", f, true); return () => window.removeEventListener("keydown", f, true); }, []);
  useEffect(() => { if (!dialog && document.activeElement === document.body) root.current?.focus({ preventScroll: true }); }, [dialog]);
  useEffect(() => { if (c) void C.loadPeople(c.id).catch(S.say); }, [c?.id]);
  if (!S.profile.value) return <Panel title="Clubs" close={close} foot={<Button kind="main" onClick={() => g.show("account")}>Sign in</Button>}><p>Clubs are places to talk with friends, by text or voice, whichever island you are on. Sign in to join or start one.</p></Panel>;
  const pick: Pick = (f, p = "talk") => () => { f(); show(p); }, back = () => show("rooms");
  // On a wide screen the button hides the list; on a narrow one it slides it over the messages.
  const toggle = () => { if (matchMedia("(max-width: 1080px)").matches) { setWho(true); show(pane === "who" ? "talk" : "who"); } else setWho(!who); };
  return <div class={`clubs at-${pane} ${who && c ? "" : "alone"}`} role="dialog" aria-label="Clubs" ref={root} tabIndex={-1} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.stopPropagation(); close(); } }}>
    <nav class="rail" aria-label="Your clubs">
      <button class={!c && !at.find ? "on" : ""} title="Direct messages" aria-label="Direct messages" onClick={pick(() => C.goDirect(at.direct), "rooms")}><Icon n="chat" size={22} /><Badge n={C.directs.value.reduce((n, d) => n + d.unread, 0)} /></button><hr />
      <div class="scroll">{C.clubs.value.map((x) => { const pings = x.channels.reduce((n, y) => n + y.pings, 0), fresh = x.channels.some((y) => y.unread); return <button key={x.id} class={`${c?.id === x.id ? "on" : ""} ${fresh ? "fresh" : ""}`} title={x.name} aria-label={`${x.name}${pings ? `, ${pings} mentions` : fresh ? ", unread" : ""}`} aria-current={c?.id === x.id} style={{ "--c": x.colour }} onClick={pick(() => C.go(x.id), "rooms")}><b>{initials(x.name)}</b><Badge n={pings} /></button>; })}</div>
      <button title="Start a club" aria-label="Start a club" onClick={() => ask({ d: "create" })}><Icon n="plus" size={22} /></button><button class={at.find ? "on" : ""} title="Find clubs" aria-label="Find clubs" onClick={pick(() => C.goFind())}><Icon n="compass" size={22} /></button>
    </nav>
    <div class="rooms">{c ? <Rooms c={c} here={h} ask={ask} pick={pick} /> : <Directs pick={pick} />}<Bar /></div>
    <main class="talkroom">{c && h ? <Room key={h.id} g={g} c={c} h={h} ask={ask} back={back} close={close} toggle={toggle} who={who} /> : at.find ? <Find back={back} close={close} /> : at.direct ? <Talk key={at.direct.id} g={g} p={at.direct} back={back} close={close} /> : <Front ask={ask} close={close} back={back} />}</main>
    {c && who && <Who c={c} ask={ask} />}
    {dialog && <Dialogs g={g} c={c} h={h} dialog={dialog} ask={ask} leave={close} />}
  </div>;
}
const Top = ({ back, close, children }: { back(): void; close(): void; children: ComponentChildren }) => <header class="top"><span class="narrow"><Button icon="back" kind="quiet" title="Channels" onClick={back} /></span>{children}<Button icon="x" kind="quiet" title="Back to the island (Esc)" onClick={close} /></header>;

// ---- Left side ----------------------------------------------------------------------------------

function Rooms({ c, here, ask, pick }: { c: C.Club; here: C.Channel | null; ask(d: Dialog): void; pick: Pick }) {
  const [open, menu] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) return; const f = (e: Event) => { if (!box.current?.contains(e.target as Node)) menu(false); }; document.addEventListener("pointerdown", f); return () => document.removeEventListener("pointerdown", f); }, [open]);
  const item = (n: string, label: string, d: Dialog, kind = "") => <button role="menuitem" class={kind} onClick={() => { menu(false); ask(d); }}><Icon n={n} size={16} />{label}</button>;
  const head = (label: string) => <h3>{label}{c.rank >= 3 && <button title="New channel" aria-label={`New channel under ${label}`} onClick={() => ask({ d: "channel", channel: null })}><Icon n="plus" size={15} /></button>}</h3>;
  const channel = (h: C.Channel) => {
    const inside = C.speakers.value.filter((s) => s.channel === h.id), voice = h.kind === "voice", me = C.voiceAt.value?.channel === h.id;
    return <div key={h.id} class="channel"><button class={`${here?.id === h.id || me ? "on" : ""} ${h.unread ? "fresh" : ""}`} aria-current={here?.id === h.id} disabled={C.joining.value === h.id} title={voice ? (me ? "You are here" : `Join ${h.name}`) : h.topic || h.name} onClick={voice ? () => void C.joinVoice(c.id, h.id) : pick(() => C.go(c.id, h.id))}><Icon n={iconOf(h)} size={17} /><span>{h.name}</span><Badge n={h.pings} /></button>
      {c.rank >= 3 && <button class="cog" title={`Change ${h.name}`} aria-label={`Change ${h.name}`} onClick={() => ask({ d: "channel", channel: h })}><Icon n="settings" size={14} /></button>}{voice && inside.length > 0 && <ul>{inside.map((s) => <Speaker key={s.id} s={s} ask={ask} />)}</ul>}</div>;
  };
  const voice = c.channels.filter((h) => h.kind === "voice");
  return <><div class="clubname" ref={box}><button aria-haspopup="menu" aria-expanded={open} onClick={() => menu(!open)} style={{ "--c": c.colour }}><b>{c.name}</b><Icon n="down" size={17} /></button>{open && <div class="drop" role="menu" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); menu(false); } }}>{item("share", "Invite people", { d: "invite" })}{c.rank >= 2 && item("settings", "Club settings", { d: "settings" })}{c.rank >= 3 && item("plus", "New channel", { d: "channel", channel: null })}{c.rank < 4 && item("exit", "Leave club", { d: "leave" }, "danger")}</div>}</div>
    <div class="scroll">{head("Text")}{c.channels.filter((h) => h.kind !== "voice").map(channel)}{(voice.length > 0 || c.rank >= 3) && head("Voice")}{voice.map(channel)}</div></>;
}
function Speaker({ s, ask }: { s: Voice; ask(d: Dialog): void }) {
  const [loud, set] = useState(false), me = s.id === C.hub.id; useEffect(() => { if (!C.voiceAt.value) return set(false); const t = setInterval(() => set(!s.muted && C.voice.loud(me ? undefined : s.id)), 160); return () => clearInterval(t); }, [s.id, s.muted, C.voiceAt.value]);
  return <li class={loud ? "loud" : ""}><button onClick={() => ask({ d: "person", id: s.user, name: s.name })}><Face name={s.name} small /><span>{s.name}</span></button>{C.quietFor.value.has(s.user) && <small>silenced</small>}{s.deaf ? <Icon n="deaf" size={14} /> : s.muted && <Icon n="micOff" size={14} />}</li>;
}
/** You, and the voice channel you are in. */
function Bar() {
  const v = C.voiceAt.value, c = v && C.clubs.value.find((x) => x.id === v.club), h = c?.channels.find((x) => x.id === v!.channel), me = S.profile.value!, off = C.muted.value || C.deaf.value;
  return <footer class="bar-me">{v && <div class="row"><div class="grow"><b>In voice</b><small>{h?.name ?? "Voice"}, {c?.name}</small></div><Button icon="exit" kind="danger" title="Leave voice" onClick={C.leaveVoice} /></div>}
    <div class="row"><Face name={me.name} look={me.look} /><div class="grow"><b>{me.name}</b><small>{C.live.value ? "Online" : "Reconnecting"}</small></div>{v && <><Button icon={off ? "micOff" : "mic"} kind="quiet" on={off} title={off ? "Turn your microphone on" : "Mute your microphone"} onClick={() => C.setMuted(!off)} /><Button icon={C.deaf.value ? "deaf" : "ears"} kind="quiet" on={C.deaf.value} title={C.deaf.value ? "Hear the others again" : "Stop hearing and being heard"} onClick={() => C.setDeaf(!C.deaf.value)} /></>}</div></footer>;
}
interface Friends { friends: { id: string; name: string; look: C.Direct["look"]; state: string }[] }
function Directs({ pick }: { pick: Pick }) {
  const f = useLoad(() => rpc<Friends>("gn_my_people")), d = C.directs.value, rest = (f.data?.friends ?? []).filter((p) => p.state === "friends" && !d.some((x) => x.id === p.id));
  const row = (p: { id: string; name: string; look: C.Direct["look"] }, sub: string, unread = 0) => <div class="channel" key={p.id}><button class={`person ${C.at.value.direct?.id === p.id ? "on" : ""} ${unread ? "fresh" : ""}`} onClick={pick(() => C.goDirect({ id: p.id, name: p.name }))}><Face name={p.name} look={p.look} on={C.online.value.has(p.id)} /><span>{p.name}<small>{sub}</small></span><Badge n={unread} /></button></div>;
  return <><div class="clubname"><b>Direct messages</b></div><div class="scroll">{d.length > 0 && <h3>Recent</h3>}{d.map((p) => row(p, `${p.mine ? "You: " : ""}${plain(p.last, () => "someone")}`, p.unread))}{rest.length > 0 && <h3>Friends</h3>}{rest.map((p) => row(p, C.online.value.has(p.id) ? "Online" : "Offline"))}{!d.length && f.data && !rest.length && <Empty>Friends you add and people you write to are listed here.</Empty>}{f.error && <p class="error">{f.error}</p>}</div></>;
}

// ---- Front page and finding clubs ---------------------------------------------------------------

function Front({ ask, close, back }: { ask(d: Dialog): void; close(): void; back(): void }) {
  const [link, put] = useState(""), t = link.trim(), card = cardOf(t, location.origin), code = card?.kind === "club" ? card.code : /^[a-z2-9]{10}$/i.test(t) ? t.toLowerCase() : null;
  return <><Top back={back} close={close}><h2 class="grow">Clubs</h2></Top><div class="front">{C.invited.value ? <Invited key={C.invited.value} code={C.invited.value} /> : <><p class="lead">{C.clubs.value.length ? "Choose a club on the left, or somebody to write to." : "A club is a place to talk with friends, by text or voice, whichever island each of you is on."}</p><div class="row wrap"><Button kind="main" icon="plus" onClick={() => ask({ d: "create" })}>Start a club</Button><Button icon="compass" onClick={C.goFind}>Find open clubs</Button></div>
    <form onSubmit={(e) => { e.preventDefault(); if (code) C.invited.value = code; else S.toast("That is not an invite link.", "bad"); }}><Field label="Have an invite?"><div class="row"><input value={link} placeholder="Paste the link here" onInput={(e) => put(e.currentTarget.value)} /><Button type="submit" disabled={!t}>Open</Button></div></Field></form></>}</div></>;
}
function Find({ back, close }: { back(): void; close(): void }) {
  const [q, put] = useState(""), [asked, go] = useState(""); useEffect(() => { const t = setTimeout(() => go(q), 300); return () => clearTimeout(t); }, [q]); const l = useLoad(() => rpc<Peek[]>("gn_find_clubs", { p_search: asked }), [asked]);
  return <><Top back={back} close={close}><h2 class="grow">Find clubs</h2></Top><div class="front"><Field label="Search"><input value={q} placeholder="Name or subject" onInput={(e) => put(e.currentTarget.value)} /></Field>{l.error && <p class="error">{l.error}</p>}{l.data && !l.data.length && <Empty>{asked ? "No open club matches that." : "No club is open to everyone yet. Start one and turn on “Anyone can join”."}</Empty>}{l.data?.map((x) => <ClubCard key={x.id} x={x} join={{ club: x.id }} />)}</div></>;
}

// ---- Messages -----------------------------------------------------------------------------------

/** Stays at the newest message until the reader scrolls up, and keeps their place when older ones are added above. */
function useLog(first: unknown, last: unknown, bottom: () => void) {
  const box = useRef<HTMLDivElement>(null), stuck = useRef(true), was = useRef({ first, height: 0 }), down = () => { if (box.current) box.current.scrollTop = box.current.scrollHeight; };
  useLayoutEffect(() => { const b = box.current; if (!b) return; if (stuck.current) { down(); bottom(); } else if (was.current.first !== first) b.scrollTop += b.scrollHeight - was.current.height; was.current = { first, height: b.scrollHeight }; }, [first, last]);
  useEffect(() => { const b = box.current; if (!b) return; const r = new ResizeObserver(() => { if (stuck.current) down(); }); r.observe(b); if (b.firstElementChild) r.observe(b.firstElementChild); return () => r.disconnect(); }, []);
  return { box, stick: () => { stuck.current = true; down(); }, scrolled: () => { const b = box.current!; stuck.current = b.scrollHeight - b.scrollTop - b.clientHeight < 60; if (stuck.current) bottom(); return b.scrollTop < 200; } };
}
/** Unfinished messages, kept while you look at another channel. */
const drafts = new Map<string, string>();

function Room({ g, c, h, ask, back, close, toggle, who }: { g: Game; c: C.Club; h: C.Channel; ask(d: Dialog): void; back(): void; close(): void; toggle(): void; who: boolean }) {
  const f = C.feeds.value[h.id], [reply, setReply] = useState<C.Line | null>(null), [editing, edit] = useState<C.Line | null>(null), [older, wait] = useState(false), lines = f?.lines ?? [], last = lines.at(-1), me = S.user.value?.id, may = h.kind === "text" || c.rank >= 2, people = C.people.value[c.id]?.members ?? [];
  const typists = Object.keys(C.typists.value[h.id] ?? {}).map((id) => nameIn(c.id, id)), name = (id: string) => nameIn(c.id, id), log = useLog(lines[0]?.id, `${last?.id}:${lines.length}:${f?.pending.length}`, () => C.markSeen(h.id));
  useEffect(() => { void C.openChannel(h); const see = () => { if (document.visibilityState === "visible") C.markSeen(h.id); }; document.addEventListener("visibilitychange", see); return () => document.removeEventListener("visibilitychange", see); }, []);
  const more = async () => { if (older || !f?.more || !lines.length) return; wait(true); await C.older(h.id).catch(S.say); wait(false); }, fresh = f?.from ? lines.findIndex((l) => l.id > f.from && l.author !== me) : -1, stop = () => { edit(null); setReply(null); };
  const send = async (t: string) => { const body = writeMentions(t, people, c.rank >= 2); if (editing) { const l = editing; edit(null); await C.edit(l, body); } else { setReply(null); log.stick(); void C.send(h.id, body, reply); } };
  return <><Top back={back} close={close}><Icon n={iconOf(h)} /><h2>{h.name}</h2><small class="grow topic" title={h.topic}>{h.topic}</small><Button icon="pin" kind="quiet" title="Pinned messages" onClick={() => ask({ d: "pins" })} /><Button icon="people" kind="quiet" on={who} title="Who is here" onClick={toggle} /></Top>
    <div class="log" ref={log.box} tabIndex={0} role="log" aria-label={`Messages in ${h.name}`} onScroll={() => { if (log.scrolled()) void more(); }}><div>
      {f?.error && <p class="error begin">{f.error} <button class="link" onClick={() => void C.refresh(h.id)}>Try again</button></p>}
      {f && !f.error && !f.more && !lines.length && !f.pending.length && <div class="begin"><h3>{h.name}</h3><p>{h.topic || (may ? "Nobody has said anything yet. Go first." : "Nothing has been announced yet.")}</p></div>}
      {f?.more && lines.length > 0 && <Button kind="quiet" disabled={older} onClick={() => void more()}>{older ? "Loading" : "Earlier messages"}</Button>}
      {lines.map((l, i) => { const p = lines[i - 1], newDay = !p || day(p.at) !== day(l.at), first = newDay || i === fresh || !!l.reply || p!.author !== l.author || p!.hidden || Date.parse(l.at) - Date.parse(p!.at) > GAP; return <Fragment key={l.id}>{newDay && <div class="split"><span>{dayName(l.at)}</span></div>}{i === fresh && <div class="split new"><span>New</span></div>}<Message g={g} l={l} c={c} first={first} ask={ask} reply={(x) => { edit(null); setReply(x); }} edit={(x) => { setReply(null); edit(x); }} close={close} /></Fragment>; })}
      {f?.pending.map((p) => <div class="line pending" key={p.key}><div class={p.failed ? "said failed" : "said"}><Rich text={p.body} name={name} />{p.failed && <p class="error">Not sent. {p.failed} <button class="link" onClick={() => void C.send(h.id, p.body, p.reply, p.key)}>Try again</button> <button class="link" onClick={() => C.discard(h.id, p.key)}>Discard</button></p>}</div></div>)}
    </div></div>
    {may ? <Write key={editing ? `e${editing.id}` : "new"} id={h.id} start={editing ? readMentions(editing.body, (id) => nameIn(c.id, id, editing.mentions)) : undefined} people={people} everyone={c.rank >= 2} label={`Write in ${h.name}`} max={2000} onType={() => C.typing(h.id)} up={() => { const l = lines.findLast((x) => x.author === me); if (l) { setReply(null); edit(l); } }} cancel={editing || reply ? stop : undefined} note={editing ? <>Editing your message</> : reply ? <>Replying to <b>{reply.name}</b></> : null} send={send} /> : <p class="closed">Only moderators and above write here.</p>}
    <div class="typing" aria-live="polite">{!C.live.value ? "The live connection is down. New messages may take a little longer." : typists.length > 3 ? "Several people are typing" : typists.length > 0 && `${typists.join(", ")} ${typists.length > 1 ? "are" : "is"} typing`}</div></>;
}

interface WriteProps { id: string; start?: string | undefined; people: C.ClubPerson[]; everyone: boolean; label: string; max: number; onType?(): void; up?(): void; cancel?: (() => void) | undefined; note?: ComponentChildren; send(t: string): Promise<void> }
function Write({ id, start, people, everyone, label, max, onType, up, cancel, note, send }: WriteProps) {
  const [text, put] = useState(start ?? drafts.get(id) ?? ""), [faces, show] = useState(false), [pick, setPick] = useState(0), [caret, setCaret] = useState(0), box = useRef<HTMLTextAreaElement>(null), here = S.here.value;
  useLayoutEffect(() => { const b = box.current!; b.style.height = "0"; b.style.height = `${Math.min(b.scrollHeight + 2, 220)}px`; }, [text]);
  useEffect(() => { if (S.touch.value) return; const b = box.current!; b.focus({ preventScroll: true }); b.setSelectionRange(b.value.length, b.value.length); }, [cancel === undefined]);
  const set = (t: string) => { put(t); if (start === undefined) { if (t) drafts.set(id, t); else drafts.delete(id); } };
  // "@" and the letters after it offer matching names.
  const q = /(?:^|\s)@([^\n@]{0,24})$/.exec(text.slice(0, caret))?.[1]?.toLowerCase(), found = q === undefined ? [] : [...(everyone ? [{ id: "everyone", name: "everyone" }] : []), ...people].filter((p) => p.name.toLowerCase().startsWith(q) && p.name.toLowerCase() !== q.trimEnd() && p.id !== S.user.value?.id).slice(0, 6), chosen = found.length ? pick % found.length : 0;
  const /** Written straight into the box, so the caret is right before the next key arrives. */ insert = (s: string, from = box.current!.selectionStart) => { const b = box.current!, end = Math.min(max, from + s.length), next = `${b.value.slice(0, from)}${s}${b.value.slice(b.selectionEnd)}`.slice(0, max); b.value = next; b.focus(); b.setSelectionRange(end, end); set(next); setCaret(end); }, mention = (p: { name: string }) => insert(`@${p.name} `, caret - q!.length - 1);
  const go = () => { const t = text.trim(); if (!t) return; set(""); setCaret(0); void send(t); }, key = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (found.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); setPick((chosen + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length); } else if (found.length && (e.key === "Enter" || e.key === "Tab")) { e.preventDefault(); mention(found[chosen]!); }
    else if (e.key === "Escape" && (found.length || cancel)) { e.preventDefault(); if (found.length) setCaret(0); else cancel!(); } else if (e.key === "ArrowUp" && !text) { e.preventDefault(); up?.(); } else if (e.key === "Enter" && !e.shiftKey && !S.touch.value) { e.preventDefault(); go(); }
  };
  return <form class="write" onSubmit={(e) => { e.preventDefault(); go(); }}>{note && <div class="note"><span class="grow">{note}</span><button type="button" class="link" onClick={cancel}>Cancel</button></div>}
    {found.length > 0 && <ul class="found" role="listbox" aria-label="People">{found.map((p, i) => <li key={p.id} role="option" aria-selected={i === chosen} class={i === chosen ? "on" : ""} onPointerDown={(e) => { e.preventDefault(); mention(p); }}>@{p.name}</li>)}</ul>}
    <div class="box"><textarea ref={box} rows={1} aria-label={label} placeholder={label} maxLength={max} value={text} onInput={(e) => { set(e.currentTarget.value); setCaret(e.currentTarget.selectionStart); setPick(0); if (e.currentTarget.value.trim()) onType?.(); }} onKeyUp={(e) => { if (e.key.startsWith("Arrow") || e.key === "Home" || e.key === "End") setCaret(e.currentTarget.selectionStart); }} onClick={(e) => setCaret(e.currentTarget.selectionStart)} onKeyDown={key} />
      {here && <Button icon="map" kind="quiet" title={`Share ${here.name}`} onClick={() => insert(`${text && !/\s$/.test(text.slice(0, box.current!.selectionStart)) ? " " : ""}${location.origin}/?island=${here.id} `)} />}<Button icon="smile" kind="quiet" title="Emoji" onClick={() => show(!faces)} /><Button type="submit" icon="share" kind="quiet" title="Send" disabled={!text.trim()} />{faces && <Emoji pick={(e) => insert(e)} close={() => show(false)} />}</div>
    {max - text.length < 200 && <small>{max - text.length} characters left</small>}</form>;
}

function Talk({ g, p, back, close }: { g: Game; p: { id: string; name: string }; back(): void; close(): void }) {
  const list = C.talks.value[p.id] ?? [], me = S.profile.value!, [error, fail] = useState<string | null>(null), look = C.directs.value.find((d) => d.id === p.id)?.look ?? null, log = useLog(list[0]?.id, list.at(-1)?.id, () => {});
  useEffect(() => { void C.loadTalk(p.id).then(() => fail(null), (e) => fail((e as Error).message)); const t = setInterval(() => { if (!C.live.value) void C.loadTalk(p.id).catch(() => {}); }, 6000); return () => clearInterval(t); }, []);
  useEffect(() => { if (C.directs.value.some((d) => d.id === p.id && d.unread)) void C.loadTalk(p.id).catch(() => {}); }, [C.directs.value]);
  return <><Top back={back} close={close}><Face name={p.name} look={look} on={C.online.value.has(p.id)} /><h2 class="grow">{p.name}</h2></Top>
    <div class="log" ref={log.box} tabIndex={0} role="log" aria-label={`Messages with ${p.name}`} onScroll={() => void log.scrolled()}><div>{error && <p class="error begin">{error}</p>}{C.talks.value[p.id] && !list.length && <div class="begin"><h3>{p.name}</h3><p>This is the start of your conversation.</p></div>}
      {list.map((m, i) => { const b = list[i - 1], newDay = !b || day(b.created_at) !== day(m.created_at), first = newDay || b!.sender !== m.sender || Date.parse(m.created_at) - Date.parse(b!.created_at) > GAP, mine = m.sender === me.id, name = mine ? me.name : p.name; return <Fragment key={m.id}>{newDay && <div class="split"><span>{dayName(m.created_at)}</span></div>}<div class={`line ${first ? "first" : ""}`}>{first ? <span class="who"><Face name={name} look={mine ? me.look : look} /></span> : <time>{clock(m.created_at)}</time>}<div class="said">{first && <div class="by"><b>{name}</b><time>{clock(m.created_at)}</time></div>}<Rich text={m.body} name={() => "someone"} /><Cards g={g} text={m.body} leave={close} /></div></div></Fragment>; })}</div></div>
    <Write id={p.id} people={[]} everyone={false} label={`Write to ${p.name}`} max={600} send={async (t) => { log.stick(); try { await C.tell(p.id, t); } catch (e) { S.say(e); } }} /><div class="typing" /></>;
}

// ---- Right side ---------------------------------------------------------------------------------

function Who({ c, ask }: { c: C.Club; ask(d: Dialog): void }) {
  const all = C.people.value[c.id]?.members ?? [], on = (p: C.ClubPerson) => p.id === S.user.value?.id || C.online.value.has(p.id), groups: [string, C.ClubPerson[]][] = [["Runs the club", all.filter((p) => on(p) && p.rank >= 3)], ["Moderators", all.filter((p) => on(p) && p.rank === 2)], ["Online", all.filter((p) => on(p) && p.rank === 1)], ["Offline", all.filter((p) => !on(p))]];
  return <aside class="whos" aria-label="Members">{groups.map(([label, list]) => list.length > 0 && <section key={label}><h3>{label}, {list.length}</h3>{list.map((p) => <button key={p.id} class={on(p) ? "" : "off"} onClick={() => ask({ d: "person", id: p.id, name: p.name })}><Face name={p.name} look={p.look} on={on(p)} /><span>{p.name}</span></button>)}</section>)}</aside>;
}
