/**
 * DeadSplit's layout.xml to the JSON `src/tracker.ts` reads.
 *
 * Follows BossEditIntsructions.txt (DeadSplit v1.0), defaults included, so the tracker never has to
 * know a default: a boss starts on GameRestart and ends on AllAttacksClear, the first attack starts
 * on BossStart (ParentStart for a subsplit), the others on PrevAttackEnd, and an attack ends on
 * GameSave. `<Time>` is its three triggers' worth; `<BossArea>` is its GameSave show trigger.
 *
 * What a mod cannot do becomes an `Unsupported` trigger, which never fires, and a note saying what
 * it was: addresses other than a fixed RoomId (they read the game's memory), Both and Conditional
 * (they combine those), PauseTrigger and CounterInitialize. Hp bars and `<Action>` are left out.
 */
import type { Attack, Boss, Layout, Trigger } from "../src/tracker.ts";

/** A layout file's text: UTF-16 with a BOM, as DeadSplit writes them, or UTF-8. */
export const decode = (bytes: Uint8Array): string => {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  if (bytes[1] === 0 && bytes[0] !== 0) return new TextDecoder("utf-16le").decode(bytes);
  return new TextDecoder("utf-8").decode(bytes).replace(/^﻿/u, "");
};

export interface El {
  tag: string;
  attrs: Record<string, string>;
  children: El[];
  text: string;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescape = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/giu, (m, e: string) =>
    e[0] === "#" ? String.fromCodePoint(Number(e[1] === "x" || e[1] === "X" ? `0${e.slice(1)}` : e.slice(1))) : (ENTITIES[e] ?? m),
  );

/** Just enough XML for these files: elements, attributes, text, comments. Throws on a mismatch. */
export const parseXml = (text: string): El => {
  const root: El = { tag: "", attrs: {}, children: [], text: "" };
  const stack = [root];
  const token = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([\w.:-]+)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/gu;
  for (const m of text.matchAll(token)) {
    const [, cdata, close, tag, attrs, self, chars] = m;
    const top = stack.at(-1)!;
    if (chars !== undefined || cdata !== undefined) top.text += cdata ?? unescape(chars!);
    if (!tag) {
      if (m[0][0] === "<" && !/^<(!--|\?|!\[CDATA\[)/u.test(m[0])) throw new Error(`bad markup: ${m[0].slice(0, 40)}`);
      continue;
    }
    if (close) {
      if (top.tag !== tag) throw new Error(`</${tag}> closes <${top.tag || "nothing"}>`);
      stack.pop();
      continue;
    }
    const el: El = { tag, attrs: {}, children: [], text: "" };
    for (const [, k, v1, v2] of attrs!.matchAll(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu)) el.attrs[k!] = unescape(v1 ?? v2 ?? "");
    top.children.push(el);
    if (!self) stack.push(el);
  }
  if (stack.length !== 1) throw new Error(`<${stack.at(-1)!.tag}> is never closed`);
  const fangame = root.children.find((el) => el.tag === "Fangame");
  if (!fangame) throw new Error("no <Fangame>");
  return fangame;
};

const num = (s: string | undefined): number | undefined => {
  if (s === undefined || s.trim() === "") return undefined;
  const n = Number(s.trim());
  return Number.isFinite(n) ? n : undefined;
};

/** Drops the undefined fields, so the JSON stays small. */
const clean = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== false)) as T;

export interface Converted {
  layout: Layout;
  /** What could not be kept, per place: { where: "Boss/Attack", what: "AddressChange FlandreHP" }. */
  notes: { where: string; what: string }[];
}

export const convert = (fangame: El): Converted => {
  const notes: Converted["notes"] = [];
  const space = fangame.children.find((el) => el.tag === "AddressSpace");
  const roomId = space?.children.find((el) => el.tag === "RoomId");
  // Only a fixed address holds GameMaker's `room`; a file one is a number the game wrote itself.
  const roomIsRoom = roomId?.attrs.type === "fixed";

  const trigger = (el: El, role: "start" | "end" | "show" | "abort", where: string): Trigger => {
    const a = el.attrs;
    const delay = num(a.delay);
    const unsupported = (what: string): Trigger => {
      notes.push({ where, what });
      return clean({ type: "Unsupported", what, delay });
    };
    switch (a.type) {
      case "GameRestart":
      case "PrevAttackEnd":
      case "PrevAttackStart":
      case "BossStart":
      case "ParentStart":
      case "PrevBossClear":
      case "AllAttacksClear":
      case "BossShow":
      case "Death":
      case "Null":
        return clean({ type: a.type, delay });
      case "AttackStart":
      case "AttackEnd":
        return clean({ type: a.type, attack: a.attackName, delay });
      case "TimePassed": {
        const fromBoss = num(a.end) ?? num(a.start);
        if (fromBoss !== undefined) return clean({ type: "TimePassed", seconds: fromBoss, from: "boss", delay });
        return clean({ type: "TimePassed", seconds: num(a.duration) ?? 0, from: role === "end" || role === "abort" ? "self" : "parent", delay });
      }
      case "GameSave":
        return clean({ type: "GameSave", room: num(a.roomId), left: num(a.left), top: num(a.top), right: num(a.right), bottom: num(a.bottom), delay });
      case "AddressChange":
        if (a.addressName !== "RoomId" || !roomIsRoom) {
          return unsupported(`AddressChange ${a.addressName}${a.addressName === "RoomId" ? ` (${roomId?.attrs.type ?? "undeclared"})` : ""}`);
        }
        return clean({ type: "Room", value: num(a.targetValue), exclude: num(a.excludeValue), min: num(a.minValue), max: num(a.maxValue), delay });
      default:
        return unsupported(a.type ?? "untyped trigger");
    }
  };

  const triggers = (el: El, tag: string, role: "start" | "end" | "show" | "abort", where: string) =>
    el.children.filter((c) => c.tag === tag).map((c) => trigger(c, role, where));

  const attack = (el: El, first: boolean, sub: boolean, where: string): Attack => {
    const name = el.attrs.name ?? "";
    const here = `${where}/${name}`;
    const start = triggers(el, "StartTrigger", "start", here);
    const end = triggers(el, "EndTrigger", "end", here);
    let bar: Attack["bar"];
    for (const c of el.children) {
      if (c.tag === "Time") {
        const endAt = num(c.attrs.end);
        const seconds = num(c.attrs.duration);
        const startAt = num(c.attrs.start);
        if (startAt !== undefined) start.push({ type: "TimePassed", seconds: startAt, from: "boss" });
        end.push(endAt !== undefined ? { type: "TimePassed", seconds: endAt, from: "boss" } : { type: "TimePassed", seconds: seconds ?? 0, from: "self" });
        bar = clean({ end: endAt, seconds: endAt === undefined ? (seconds ?? 0) : undefined, delay: num(c.attrs.progressDelay) });
      } else if (c.tag === "Progress" && c.attrs.type === "time") {
        const endAt = num(c.attrs.end);
        bar = clean({ end: endAt, seconds: endAt === undefined ? (num(c.attrs.duration) ?? 0) : undefined, delay: num(c.attrs.progressDelay) });
      } else if (c.tag === "Progress") {
        notes.push({ where: here, what: `hp bar ${c.attrs.addressName ?? ""}` });
      } else if (c.tag === "PauseTrigger") {
        notes.push({ where: here, what: "PauseTrigger" });
      } else if (c.tag === "Action") {
        notes.push({ where: here, what: `Action ${c.attrs.type ?? ""}` });
      }
    }
    if (start.length === 0) start.push({ type: first ? (sub ? "ParentStart" : "BossStart") : "PrevAttackEnd" });
    if (end.length === 0) end.push({ type: "GameSave" });
    const children = el.children.filter((c) => c.tag === "Attack");
    return clean({
      name,
      display: el.attrs.displayName && el.attrs.displayName !== name ? el.attrs.displayName : undefined,
      icon: el.attrs.icon,
      start,
      end,
      bar,
      hidden: el.attrs.currentStatus === "hidden",
      looping: el.attrs.isLooping === "true",
      attacks: children.length > 0 ? children.map((c, i) => attack(c, i === 0, true, here)) : undefined,
    });
  };

  const bosses = fangame.children
    .filter((el) => el.tag === "Boss")
    .map((el): Boss => {
      const name = el.attrs.name ?? "";
      const show = triggers(el, "ShowTrigger", "show", name);
      for (const area of el.children.filter((c) => c.tag === "BossArea")) {
        const a = area.attrs;
        show.push(clean({ type: "GameSave", room: num(a.roomId), left: num(a.left), top: num(a.top), right: num(a.right), bottom: num(a.bottom) }));
      }
      const start = triggers(el, "StartTrigger", "start", name);
      const end = triggers(el, "EndTrigger", "end", name);
      for (const c of el.children) if (c.tag === "PauseTrigger") notes.push({ where: name, what: "PauseTrigger" });
      const attacks = el.children.filter((c) => c.tag === "Attack");
      return clean({
        name,
        show,
        start: start.length > 0 ? start : [{ type: "GameRestart" }],
        end: end.length > 0 ? end : [{ type: "AllAttacksClear" }],
        abort: triggers(el, "AbortTrigger", "abort", name),
        freeze: num(el.attrs.resetFreezeTime),
        attacks: attacks.map((c, i) => attack(c, i === 0, false, name)),
      });
    });
  return { layout: { title: fangame.attrs.title ?? "", bosses }, notes };
};

/** A layout.xml file's bytes to JSON. */
export const convertFile = (bytes: Uint8Array): Converted => convert(parseXml(decode(bytes)));
