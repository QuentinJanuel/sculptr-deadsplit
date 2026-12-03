/**
 * Deaths and time per room, and a DeadSplit boss, fed one game step at a time.
 *
 * Pure: the GML only reports what happened (a room was entered, a step passed, the player died), and
 * everything is counted here in game steps, converted to seconds with the room's own `room_speed`.
 *
 * Only the triggers the bundled layout needs: the boss starts when the room index changes to
 * `startRoom` (DeadSplit's `AddressChange` on `RoomId`), each attack ends at `end` seconds after the
 * boss started (`<Time end>`, which also starts the next one: `PrevAttackEnd`), and the boss ends
 * when the room changes to `endRoom`.
 */

export interface Attack {
  name: string;
  /** Seconds from the boss's start to this attack's end. */
  end: number;
  /** Seconds the progress bar waits before it moves. Display only. */
  progressDelay: number;
}

export interface Layout {
  boss: string;
  startRoom: number;
  endRoom: number;
  attacks: readonly Attack[];
}

/** What outlives the session, per game. Times in seconds. */
export interface Saved {
  rooms: Record<string, { deaths: number; seconds: number }>;
  attacks: Record<string, { deaths: number; best: number; clears: number }>;
}

export const emptySaved = (): Saved => ({ rooms: {}, attacks: {} });

export class Tracker {
  /** Game steps this session. */
  frame = 0;
  fps = 50;
  room = -1;
  roomName = "";
  roomStart = 0;
  /** Up to which step this room's time is already in `saved`. */
  counted = 0;
  alive = false;
  deaths = 0;
  /** Seconds played this session. */
  seconds = 0;
  readonly roomDeaths = new Map<number, number>();
  /** The step the boss started on, or -1 when it is not running. */
  bossStart = -1;
  /** The running attack's index; `attacks.length` once all of them ended. */
  current = 0;
  cleared = false;

  readonly saved: Saved;
  readonly layout: Layout | null;

  constructor(saved: Saved, layout: Layout | null) {
    this.saved = saved;
    this.layout = layout;
  }

  /** The game is in a different room. */
  enter(room: number, fps: number, name: string): void {
    this.commit();
    this.room = room;
    this.fps = fps > 0 ? fps : 50;
    this.roomName = name;
    this.roomStart = this.frame;
    const layout = this.layout;
    if (!layout) return;
    if (room === layout.endRoom && this.bossStart >= 0) {
      this.cleared = true;
      this.bossStart = -1;
    } else if (room === layout.startRoom) {
      this.bossStart = this.frame;
      this.current = 0;
      this.cleared = false;
    } else {
      // Left mid-fight without dying: a restart, or the menu. Nothing to blame.
      this.bossStart = -1;
    }
  }

  /** One game step. True when an attack ended, which changes what is saved. */
  tick(alive: boolean): boolean {
    this.frame += 1;
    this.seconds += 1 / this.fps;
    this.alive = alive;
    const attacks = this.layout?.attacks ?? [];
    let ended = false;
    while (this.bossStart >= 0 && this.current < attacks.length && this.bossTime() >= attacks[this.current]!.end) {
      const stats = this.attackStats(this.current);
      stats.clears += 1;
      stats.best = this.duration(this.current);
      this.current += 1;
      ended = true;
    }
    return ended;
  }

  death(): void {
    this.alive = false;
    this.deaths += 1;
    this.roomDeaths.set(this.room, (this.roomDeaths.get(this.room) ?? 0) + 1);
    this.roomStats(this.room).deaths += 1;
    const attacks = this.layout?.attacks ?? [];
    if (this.bossStart >= 0 && this.current < attacks.length) {
      const stats = this.attackStats(this.current);
      stats.deaths += 1;
      stats.best = Math.max(stats.best, this.bossTime() - this.startOf(this.current));
    }
    this.bossStart = -1;
  }

  /** The game restarted (`game_restart`). DeadSplit's TreatRestartAsDeath, when `asDeath`. */
  restart(asDeath: boolean): void {
    if (asDeath && this.alive) this.death();
    this.alive = false;
  }

  /** Adds the time spent in the room since the last commit to `saved`. */
  commit(): void {
    if (this.room >= 0) this.roomStats(this.room).seconds += (this.frame - this.counted) / this.fps;
    this.counted = this.frame;
  }

  roomSeconds(): number {
    return (this.frame - this.roomStart) / this.fps;
  }

  /** Seconds since the boss started; 0 when it is not running. */
  bossTime(): number {
    return this.bossStart < 0 ? 0 : (this.frame - this.bossStart) / this.fps;
  }

  startOf(index: number): number {
    return index === 0 ? 0 : (this.layout?.attacks[index - 1]?.end ?? 0);
  }

  duration(index: number): number {
    return (this.layout?.attacks[index]?.end ?? 0) - this.startOf(index);
  }

  /** How far the running attack is, 0..1, after its progress delay. */
  progress(): number {
    const attack = this.layout?.attacks[this.current];
    if (this.bossStart < 0 || !attack) return 0;
    const into = this.bossTime() - this.startOf(this.current) - attack.progressDelay;
    return Math.min(1, Math.max(0, into / (this.duration(this.current) - attack.progressDelay)));
  }

  attackStats(index: number): Saved["attacks"][string] {
    const name = this.layout!.attacks[index]!.name;
    return (this.saved.attacks[name] ??= { deaths: 0, best: 0, clears: 0 });
  }

  roomStats(room: number): Saved["rooms"][string] {
    return (this.saved.rooms[room] ??= { deaths: 0, seconds: 0 });
  }
}
