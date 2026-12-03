/**
 * Deaths and time per room, and DeadSplit bosses, fed one game step at a time.
 *
 * Pure: the GML only reports what happened (a room was entered, a step passed, the player died or
 * saved, the game restarted), and everything is counted here, in seconds of game time (each step is
 * `1 / room_speed`).
 *
 * The layout is DeadSplit's, converted by `scripts/layouts.ts`. Triggers work the way DeadSplit's
 * BossEditIntsructions.txt describes, minus the ones that read the game's memory (`Unsupported`,
 * never fires). `Room` is DeadSplit's `AddressChange` on a fixed `RoomId` address, which is
 * GameMaker's own `room`.
 */

export type TriggerType =
  | "GameRestart"
  | "PrevAttackEnd"
  | "PrevAttackStart"
  | "AttackStart"
  | "AttackEnd"
  | "BossStart"
  | "ParentStart"
  | "PrevBossClear"
  | "AllAttacksClear"
  | "TimePassed"
  | "BossShow"
  | "Death"
  | "Null"
  | "Room"
  | "GameSave"
  | "Unsupported";

export interface Trigger {
  type: TriggerType;
  /** Seconds between the trigger firing and its effect. */
  delay?: number;
  /** AttackStart, AttackEnd: the attack's `name`. */
  attack?: string;
  /** TimePassed: this many seconds after `from` started. */
  seconds?: number;
  from?: "boss" | "self" | "parent";
  /** Room: entered this room, any room but `exclude`, or one in `min..max`. */
  value?: number;
  exclude?: number;
  min?: number;
  max?: number;
  /** GameSave: saved in this room, inside these bounds. Each one optional. */
  room?: number;
  left?: number;
  top?: number;
  right?: number;
  bottom?: number;
  /** Unsupported: what the original asked for. */
  what?: string;
}

export interface Attack {
  name: string;
  display?: string;
  icon?: string;
  start: Trigger[];
  end: Trigger[];
  /** The time bar: `seconds` long, or up to `end` seconds into the boss, still for `delay`. Absent:
   *  no bar (DeadSplit's hp bars read memory). */
  bar?: { seconds?: number; end?: number; delay?: number };
  hidden?: boolean;
  looping?: boolean;
  attacks?: Attack[];
}

export interface Boss {
  name: string;
  show: Trigger[];
  start: Trigger[];
  end: Trigger[];
  abort: Trigger[];
  /** Seconds after the start during which restarts are ignored (`resetFreezeTime`). */
  freeze?: number;
  attacks: Attack[];
}

export interface Layout {
  title: string;
  bosses: Boss[];
}

/** What outlives the session, per game. Times in seconds. Tuples, because the host's settings bag
 *  is 16 KiB for every game together (see `trim`). */
export interface Saved {
  rooms: Record<string, [deaths: number, seconds: number]>;
  /** By `boss/attack` name. */
  attacks: Record<string, [deaths: number, best: number]>;
}

export const emptySaved = (): Saved => ({ rooms: {}, attacks: {} });

/** A stored value, whatever version wrote it: the prototype stored objects rather than tuples. */
export const readSaved = (value: unknown): Saved => {
  const saved = emptySaved();
  const v = (value ?? {}) as { rooms?: Record<string, unknown>; attacks?: Record<string, unknown> };
  const pair = (x: unknown, b: string): [number, number] => {
    const o = (x ?? {}) as Record<string, number>;
    return Array.isArray(x) ? [Number(x[0]) || 0, Number(x[1]) || 0] : [Number(o.deaths) || 0, Number(o[b]) || 0];
  };
  for (const [k, x] of Object.entries(v.rooms ?? {})) saved.rooms[k] = pair(x, "seconds");
  for (const [k, x] of Object.entries(v.attacks ?? {})) saved.attacks[k] = pair(x, "best");
  return saved;
};

/**
 * `saved` rounded and, past `budget` bytes of JSON, without its least telling entries: fewest
 * deaths first, rooms before attacks, then the least time. A dropped entry starts again from zero.
 */
export const trim = (saved: Saved, budget: number): Saved => {
  const round = (x: number) => Math.round(x * 10) / 10;
  const out: Saved = { rooms: {}, attacks: {} };
  for (const [k, [d, s]] of Object.entries(saved.rooms)) out.rooms[k] = [d, round(s)];
  for (const [k, [d, b]] of Object.entries(saved.attacks)) out.attacks[k] = [d, round(b)];
  let size = JSON.stringify(out).length;
  if (size <= budget) return out;
  const entries = [
    ...Object.entries(out.rooms).map(([k, v]) => ({ table: out.rooms, k, v, rank: 0 })),
    ...Object.entries(out.attacks).map(([k, v]) => ({ table: out.attacks, k, v, rank: 1 })),
  ].sort((a, b) => a.v[0] - b.v[0] || a.rank - b.rank || a.v[1] - b.v[1]);
  for (const { table, k, v } of entries) {
    if (size <= budget) break;
    delete table[k];
    size -= JSON.stringify(k).length + JSON.stringify(v).length + 2;
  }
  return out;
};

const supported = (t: Trigger, save: boolean) => t.type !== "Unsupported" && (t.type !== "GameSave" || save);

const triggersOf = (attacks: readonly Attack[]): Trigger[] =>
  attacks.flatMap((a) => [...a.start, ...a.end, ...triggersOf(a.attacks ?? [])]);

/** Whether a boss can run here: "none" when nothing can start it, "partial" when some trigger
 *  needs what a mod cannot read, so some splits will not fire. */
export const support = (boss: Boss, save: boolean): "full" | "partial" | "none" => {
  if (!boss.start.some((t) => supported(t, save) && t.type !== "Null")) return "none";
  const all = [...boss.show, ...boss.start, ...boss.end, ...boss.abort, ...triggersOf(boss.attacks)];
  return all.every((t) => supported(t, save)) ? "full" : "partial";
};

/** One attack of the shown boss, flattened. */
export interface Node {
  attack: Attack;
  /** `boss/attack`, the key of its stats. */
  key: string;
  /** Index of the parent attack, -1 for the boss. */
  parent: number;
  /** Index of the previous sibling, -1 for the first. */
  prev: number;
  depth: number;
  /** When it started, in `now` seconds; -1 when it is not running. */
  start: number;
  /** Ended at least once this run. */
  done: boolean;
}

/** What the boss panel shows: the live run, or the run as it was when the player died. */
export interface Display {
  /** The boss panel is shown at all: a run is going, was cleared, or ended in a death. */
  visible: boolean;
  cleared: boolean;
  died: boolean;
  active: number;
  progress: number;
  time: number;
  /** Per node: running (or was, at the death). */
  started: boolean[];
}

type Event =
  | { k: "restart" | "death" | "time" | "bossStart" | "bossShow" | "allClear" }
  | { k: "room"; room: number }
  | { k: "save"; room: number; x: number; y: number }
  | { k: "attackStart" | "attackEnd"; node: number }
  | { k: "prevBossClear"; boss: number };

type Role = "show" | "start" | "end" | "abort";

/** What a boss that is not shown listens to: where the player is, not what the shown boss does. */
const ANYWHERE = new Set<TriggerType>(["Room", "GameSave", "PrevBossClear"]);
const EPS = 1e-6;

export class Tracker {
  /** Game steps this session. */
  frame = 0;
  fps = 50;
  /** Seconds played this session: the clock everything is timed with. */
  now = 0;
  room = -1;
  roomName = "";
  roomStart = 0;
  /** Up to which second this room's time is already in `saved`. */
  counted = 0;
  alive = false;
  deaths = 0;
  readonly roomDeaths = new Map<number, number>();

  layout: Layout | null = null;
  /** The shown boss's index, -1 with no layout. */
  boss = -1;
  nodes: Node[] = [];
  /** When the shown boss started, -1 when it is not running. */
  bossStart = -1;
  cleared = false;
  /** The run as it was at the last death, kept for the panel until the next restart or run. */
  frozen: Display | null = null;
  /** Whether the game's saves reach `save`. GameSave triggers never fire without. */
  saves = false;

  #allClear = false;
  #lastRestart = -Infinity;
  #dt = 0.02;
  /** Bumped whenever a run stops, so what a delayed trigger had queued for it is dropped. */
  #epoch = 0;
  #pending: { at: number; epoch: number; run: () => void }[] = [];
  #queue: Event[] = [];
  #draining = false;
  #dirty = false;

  readonly saved: Saved;

  constructor(saved: Saved, layout: Layout | null = null) {
    this.saved = saved;
    if (layout) this.setLayout(layout);
  }

  /** The layout arrived. The first boss is shown, the way DeadSplit opens a game. */
  setLayout(layout: Layout): void {
    this.layout = layout;
    this.boss = -1;
    if (layout.bosses.length > 0) this.show(0);
  }

  get current(): Boss | null {
    return this.layout?.bosses[this.boss] ?? null;
  }

  running(): boolean {
    return this.bossStart >= 0;
  }

  display(): Display {
    return (
      this.frozen ?? {
        visible: this.running() || this.cleared,
        cleared: this.cleared,
        died: false,
        active: this.active(),
        progress: this.progress(),
        time: this.bossTime(),
        started: this.nodes.map((n) => n.start >= 0),
      }
    );
  }

  /** Shows a boss. `auto` is DeadSplit's own switch, which BossShow triggers follow; the player's
   *  choice is not. */
  show(index: number, auto = false): void {
    const boss = this.layout?.bosses[index];
    if (!boss || index === this.boss) return;
    this.#stop();
    this.boss = index;
    this.cleared = false;
    this.frozen = null;
    this.nodes = [];
    const add = (attacks: readonly Attack[], parent: number, depth: number) => {
      let prev = -1;
      for (const attack of attacks) {
        const i = this.nodes.length;
        this.nodes.push({ attack, key: `${boss.name}/${attack.name}`, parent, prev, depth, start: -1, done: false });
        add(attack.attacks ?? [], i, depth + 1);
        prev = i;
      }
    };
    add(boss.attacks, -1, 0);
    if (auto) this.#emit({ k: "bossShow" });
  }

  /** The game is in a different room. */
  enter(room: number, fps: number, name: string): void {
    this.commit();
    this.room = room;
    this.fps = fps > 0 ? fps : 50;
    this.roomName = name;
    this.roomStart = this.now;
    this.#emit({ k: "room", room });
  }

  /** One game step. True when what is saved changed. */
  tick(alive: boolean): boolean {
    this.frame += 1;
    this.#dt = 1 / this.fps;
    this.now += this.#dt;
    this.alive = alive;
    const due = this.#pending.filter((p) => p.at <= this.now + EPS);
    this.#pending = this.#pending.filter((p) => p.at > this.now + EPS);
    for (const p of due) if (p.epoch === this.#epoch) p.run();
    this.#emit({ k: "time" });
    const dirty = this.#dirty;
    this.#dirty = false;
    return dirty;
  }

  death(): void {
    this.alive = false;
    this.deaths += 1;
    this.roomDeaths.set(this.room, (this.roomDeaths.get(this.room) ?? 0) + 1);
    this.#roomStats(this.room)[0] += 1;
    for (const node of this.nodes) {
      if (node.start < 0) continue;
      const stats = this.#stats(node);
      stats[0] += 1;
      stats[1] = Math.max(stats[1], this.now - node.start);
    }
    if (this.running()) this.frozen = { ...this.display(), visible: true, died: true };
    this.#stop();
    this.#emit({ k: "death" });
  }

  /** The game restarted (`game_restart`, or R). DeadSplit's TreatRestartAsDeath, when `asDeath`.
   *  `reenter`: the game reloaded the room it was in (no room change to see), so the boss whose
   *  room this is starts again, as if the player had walked in. */
  restart(asDeath: boolean, reenter = false): void {
    if (this.running() && this.now - this.bossStart < (this.current?.freeze ?? 0)) return;
    // R and the game_restart it causes are one restart.
    if (this.now - this.#lastRestart >= 0.5) {
      this.#lastRestart = this.now;
      if (asDeath && this.alive) this.death();
      this.alive = false;
      this.#stop();
      this.frozen = null;
      this.cleared = false;
      // The game's first start is not a restart.
      if (this.frame > 0) this.#emit({ k: "restart" });
    }
    if (reenter && this.room >= 0) this.#emit({ k: "room", room: this.room });
  }

  /** The game saved, the player at `x`, `y` (NaN when there is none). Several lines of one save
   *  each report it; the first counts. */
  save(room: number, x: number, y: number): void {
    if (this.frame === this.#lastSave) return;
    this.#lastSave = this.frame;
    this.#emit({ k: "save", room, x, y });
  }
  #lastSave = -1;

  /** Adds the time spent in the room since the last commit to `saved`. */
  commit(): void {
    if (this.room >= 0) this.#roomStats(this.room)[1] += this.now - this.counted;
    this.counted = this.now;
  }

  roomSeconds(): number {
    return this.now - this.roomStart;
  }

  /** Seconds since the shown boss started; 0 when it is not running. */
  bossTime(): number {
    return this.running() ? this.now - this.bossStart : 0;
  }

  /** The attack the bar follows: the deepest running one with a bar, else the deepest running. */
  active(): number {
    let best = -1;
    this.nodes.forEach((n, i) => {
      if (n.start < 0 || n.attack.hidden) return;
      const b = this.nodes[best];
      if (!b || (n.attack.bar && !b.attack.bar) || (!!n.attack.bar === !!b.attack.bar && n.depth >= b.depth)) best = i;
    });
    return best;
  }

  /** How long an attack lasts by its bar, in seconds; NaN without one. */
  duration(index: number): number {
    const node = this.nodes[index];
    const bar = node?.attack.bar;
    if (!node || !bar) return NaN;
    if (bar.seconds !== undefined) return bar.seconds;
    const started = node.start >= 0 ? node.start - this.bossStart : this.#plannedStart(index);
    return (bar.end ?? 0) - started;
  }

  /** How far the active attack is, 0..1, after its bar's delay. */
  progress(): number {
    const i = this.active();
    const node = this.nodes[i];
    const total = this.duration(i);
    if (!node || !(total > 0)) return 0;
    const delay = node.attack.bar?.delay ?? 0;
    return Math.min(1, Math.max(0, (this.now - node.start - delay) / (total - delay)));
  }

  stats(node: Node): [number, number] {
    return this.saved.attacks[node.key] ?? [0, 0];
  }

  /** When a time-split attack starts on a plain run: where the previous sibling's bar ends. */
  #plannedStart(index: number): number {
    const node = this.nodes[index]!;
    const prev = this.nodes[node.prev];
    if (!prev) return node.parent >= 0 ? this.#plannedStart(node.parent) : 0;
    return prev.attack.bar?.end ?? this.#plannedStart(node.prev) + (prev.attack.bar?.seconds ?? 0);
  }

  #stats(node: Node): [number, number] {
    this.#dirty = true;
    return (this.saved.attacks[node.key] ??= [0, 0]);
  }

  #roomStats(room: number): [number, number] {
    return (this.saved.rooms[room] ??= [0, 0]);
  }

  #emit(event: Event): void {
    this.#queue.push(event);
    if (this.#draining) return;
    this.#draining = true;
    try {
      for (let e = this.#queue.shift(); e; e = this.#queue.shift()) this.#handle(e);
    } finally {
      this.#draining = false;
    }
  }

  #handle(e: Event): void {
    const bosses = this.layout?.bosses ?? [];
    bosses.forEach((boss, b) => {
      const shown = b === this.boss;
      for (const role of ["show", "start", "end", "abort"] as const) {
        if (!shown && (role === "end" || role === "abort")) continue;
        for (const t of boss[role]) {
          if ((shown || ANYWHERE.has(t.type)) && this.#fires(t, e, b, -1, role)) this.#act(t, b, -1, role);
        }
      }
    });
    const nodes = this.nodes;
    nodes.forEach((node, i) => {
      for (const role of ["start", "end"] as const) {
        for (const t of node.attack[role]) {
          if (nodes === this.nodes && this.#fires(t, e, this.boss, i, role)) this.#act(t, this.boss, i, role);
        }
      }
    });
  }

  #fires(t: Trigger, e: Event, b: number, i: number, role: Role): boolean {
    const node = this.nodes[i];
    switch (t.type) {
      case "GameRestart": {
        // Beside a room start, R only restarts the boss from where it is fought (a reload there may
        // not change room); anywhere else in the game it is not this boss.
        const rooms = i < 0 && role === "start" ? this.layout!.bosses[b]!.start.filter((s) => s.type === "Room") : [];
        return e.k === "restart" && (rooms.length === 0 || rooms.some((s) => this.#fires(s, { k: "room", room: this.room }, b, i, role)));
      }
      case "Death":
        return e.k === "death";
      case "BossStart":
        return e.k === "bossStart";
      case "BossShow":
        return e.k === "bossShow";
      case "AllAttacksClear":
        return e.k === "allClear";
      case "PrevBossClear":
        return e.k === "prevBossClear" && e.boss === b - 1;
      case "ParentStart":
        return !!node && (node.parent < 0 ? e.k === "bossStart" : e.k === "attackStart" && e.node === node.parent);
      case "PrevAttackStart":
        return !!node && e.k === "attackStart" && e.node === node.prev && node.prev >= 0;
      case "PrevAttackEnd":
        return !!node && e.k === "attackEnd" && e.node === node.prev && node.prev >= 0;
      case "AttackStart":
        return e.k === "attackStart" && this.nodes[e.node]?.attack.name === t.attack;
      case "AttackEnd":
        return e.k === "attackEnd" && this.nodes[e.node]?.attack.name === t.attack;
      case "Room":
        return (
          e.k === "room" &&
          (t.value === undefined || e.room === t.value) &&
          (t.exclude === undefined || e.room !== t.exclude) &&
          (t.min === undefined || e.room >= t.min) &&
          (t.max === undefined || e.room <= t.max)
        );
      case "GameSave":
        return (
          e.k === "save" &&
          (t.room === undefined || e.room === t.room) &&
          (t.left === undefined || e.x >= t.left) &&
          (t.right === undefined || e.x <= t.right) &&
          (t.top === undefined || e.y >= t.top) &&
          (t.bottom === undefined || e.y <= t.bottom)
        );
      case "TimePassed": {
        if (e.k !== "time" || !this.running()) return false;
        const parent = node && node.parent >= 0 ? this.nodes[node.parent]!.start : this.bossStart;
        const ref = !node || t.from === "boss" ? this.bossStart : t.from === "self" ? node.start : parent;
        if (ref < 0) return false;
        const elapsed = this.now - ref;
        // An end fires while its condition holds; a start or a show only as the time goes by.
        const at = Math.max(t.seconds ?? 0, this.#dt / 2) - EPS;
        return elapsed >= at && (role === "end" || role === "abort" || elapsed - this.#dt < at);
      }
      default:
        return false;
    }
  }

  #act(t: Trigger, b: number, i: number, role: Role): void {
    const run = () => (i < 0 ? this.#bossAct(b, role) : role === "start" ? this.#startAttack(i) : this.#endAttack(i));
    if (t.delay) this.#pending.push({ at: this.now + t.delay, epoch: this.#epoch, run });
    else run();
  }

  #bossAct(b: number, role: Role): void {
    if (role === "show") return this.show(b, true);
    if (role === "start") {
      // A boss that is not shown only starts where the player is: show it, then start it.
      this.show(b);
      return this.#startRun();
    }
    if (b !== this.boss || !this.running()) return;
    if (role === "abort") return this.#stop();
    // Cleared: whatever is still running made it to the end.
    this.nodes.forEach((n, i) => n.parent < 0 && this.#endAttack(i));
    this.#stop();
    this.cleared = true;
    this.#emit({ k: "prevBossClear", boss: b });
  }

  #startRun(): void {
    this.#stop();
    this.bossStart = this.now;
    this.cleared = false;
    this.frozen = null;
    this.#allClear = false;
    for (const n of this.nodes) n.done = false;
    this.#emit({ k: "bossStart" });
  }

  /** Stops the run, if any: nothing more is timed or blamed until the next start. */
  #stop(): void {
    if (this.bossStart < 0) return;
    this.bossStart = -1;
    this.#epoch += 1;
    for (const n of this.nodes) n.start = -1;
  }

  #startAttack(i: number): void {
    const node = this.nodes[i]!;
    const parent = this.nodes[node.parent];
    if (!this.running() || node.start >= 0 || (node.done && !node.attack.looping) || (parent && parent.start < 0)) return;
    node.start = this.now;
    this.#emit({ k: "attackStart", node: i });
  }

  #endAttack(i: number): void {
    const node = this.nodes[i]!;
    if (node.start < 0) return;
    this.nodes.forEach((n, j) => n.parent === i && this.#endAttack(j));
    const stats = this.#stats(node);
    stats[1] = Math.max(stats[1], this.now - node.start);
    node.start = -1;
    node.done = true;
    this.#emit({ k: "attackEnd", node: i });
    if (!this.#allClear && this.nodes.every((n) => n.done)) {
      this.#allClear = true;
      this.#emit({ k: "allClear" });
    }
  }
}

const lists = (o: unknown, keys: readonly string[]) =>
  typeof o === "object" && o !== null && keys.every((k) => Array.isArray((o as Record<string, unknown>)[k]));
const isAttacks = (a: unknown): boolean =>
  Array.isArray(a) &&
  a.every(
    (x: Attack) =>
      lists(x, ["start", "end"]) && typeof x.name === "string" && isTriggers(x.start, x.end) && (x.attacks === undefined || isAttacks(x.attacks)),
  );
const isTriggers = (...lists: Trigger[][]) => lists.every((l) => l.every((t) => typeof t?.type === "string"));

/** A fetched layout's shape, before the tracker walks it. */
export const isLayout = (l: unknown): l is Layout =>
  lists(l, ["bosses"]) &&
  (l as Layout).bosses.every(
    (b) => lists(b, ["show", "start", "end", "abort"]) && typeof b.name === "string" && isTriggers(b.show, b.start, b.end, b.abort) && isAttacks(b.attacks),
  );
