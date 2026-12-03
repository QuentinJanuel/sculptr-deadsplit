import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { convertFile } from "../scripts/layouts.ts";
import { emptySaved, isLayout, readSaved, support, Tracker, trim, type Attack, type Boss, type Layout, type Trigger } from "./tracker.ts";

const fixture = (name: string) =>
  convertFile(readFileSync(new URL(`../scripts/fixtures/${name}.xml`, import.meta.url))).layout;
const cosmo = fixture("cosmo");
const steps = (t: Tracker, seconds: number, alive = true) => {
  for (let i = 0; i < Math.round(seconds * t.fps); i += 1) t.tick(alive);
};
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
const running = (t: Tracker) => t.nodes.flatMap((n) => (n.start >= 0 ? [n.attack.name] : []));
const at = (name: string, start: Trigger[], end: Trigger[], more: Partial<Attack> = {}): Attack => ({ name, start, end, ...more });
const boss = (name: string, more: Partial<Boss>): Boss => ({
  name,
  show: [],
  start: [{ type: "GameRestart" }],
  end: [{ type: "AllAttacksClear" }],
  abort: [],
  attacks: [],
  ...more,
});
const secs = (seconds: number): Trigger => ({ type: "TimePassed", seconds, from: "self" });
const game = (...bosses: Boss[]): Layout => ({ title: "test", bosses });

test("room time and deaths, with no layout", () => {
  const t = new Tracker(emptySaved(), null);
  t.enter(3, 50, "rStage01");
  steps(t, 2);
  near(t.roomSeconds(), 2);
  t.death();
  t.death();
  t.enter(4, 25, "rStage02");
  steps(t, 1);
  t.death();
  t.commit();
  assert.equal(t.deaths, 3);
  assert.equal(t.roomDeaths.get(3), 2);
  assert.deepEqual(trim(t.saved, 1e9), { rooms: { 3: [2, 2], 4: [1, 1] }, attacks: {} });
});

test("commit counts each step once", () => {
  const t = new Tracker(emptySaved(), null);
  t.enter(3, 50, "r");
  steps(t, 1);
  t.commit();
  steps(t, 1);
  t.enter(5, 50, "s");
  near(t.saved.rooms[3]![1], 2);
  assert.equal(t.roomSeconds(), 0);
});

test("C/O/S/M/O: start on the room, attacks by time, death blamed on the running attack", () => {
  const t = new Tracker(emptySaved(), cosmo);
  t.enter(2, 50, "rInit");
  assert.equal(t.running(), false);
  t.enter(149, 50, "rBoss");
  assert.deepEqual(running(t), ["Intro"]);
  steps(t, 1);
  assert.equal(t.progress(), 0, "Intro's bar waits 2.5 s");
  steps(t, 44); // 45 s: Intro and Yellow Stars over, 5 s into Squares and Circles (40..58)
  assert.deepEqual(running(t), ["Squares and Circles"]);
  near(t.progress(), 5 / 18);
  t.death();
  assert.equal(t.running(), false);
  assert.deepEqual(trim(t.saved, 1e9).attacks["C/O/S/M/O/Intro"], [0, 20]);
  near(t.saved.attacks["C/O/S/M/O/Squares and Circles"]![1], 5);
  assert.equal(t.saved.attacks["C/O/S/M/O/Squares and Circles"]![0], 1);
  steps(t, 10);
  assert.deepEqual(running(t), [], "nothing runs after a death");

  // R restarts the game, which goes through rInit back to the boss: a new attempt.
  t.restart(false);
  t.enter(2, 50, "rInit");
  t.enter(149, 50, "rBoss");
  steps(t, 3);
  t.death();
  assert.equal(t.saved.attacks["C/O/S/M/O/Intro"]![0], 1);
  assert.equal(t.roomDeaths.get(149), 2);
});

test("C/O/S/M/O: clearing it, and the end room only clears a running boss", () => {
  const t = new Tracker(emptySaved(), cosmo);
  t.enter(168, 50, "rStagety");
  assert.equal(t.cleared, false);
  t.enter(149, 50, "rBoss");
  steps(t, 190);
  assert.deepEqual(running(t), []);
  assert.equal(t.nodes.every((n) => n.done), true);
  assert.equal(t.running(), true, "its end is the next room, not the last attack");
  t.enter(168, 50, "rStagety");
  assert.equal(t.cleared, true);
  assert.equal(t.running(), false);
  assert.deepEqual(trim(t.saved, 1e9).attacks["C/O/S/M/O/Final Rainbow"], [0, 27]);
});

test("restarts: stop the run without a death, or with one (TreatRestartAsDeath); R and game_restart are one", () => {
  const t = new Tracker(emptySaved(), cosmo);
  t.restart(true);
  assert.equal(t.deaths, 0, "the game's first start");
  t.enter(149, 50, "rBoss");
  steps(t, 5);
  t.restart(false);
  assert.equal(t.running(), false);
  assert.equal(t.deaths, 0);
  t.enter(149, 50, "rBoss");
  steps(t, 5);
  t.restart(true);
  t.restart(true);
  assert.equal(t.deaths, 1);
  assert.equal(t.saved.attacks["C/O/S/M/O/Intro"]![0], 1);
});

test("perfect bear: subsplits start with their parent, end with it, and the bar follows the deepest", () => {
  const t = new Tracker(emptySaved(), fixture("perfect-bear"));
  t.enter(1, 50, "rMiku");
  assert.deepEqual(running(t), ["Colored Attacks and Curving", "Intro"]);
  steps(t, 7);
  assert.deepEqual(running(t), ["Colored Attacks and Curving", "First Tri-Attack"]);
  assert.equal(t.nodes[t.active()]!.attack.name, "First Tri-Attack", "a hidden parent has no bar of its own");
  near(t.duration(t.active()), 10);
  steps(t, 28); // 35 s: the first parent and all its subsplits are over
  assert.deepEqual(running(t), ["Patterns and Fireworks", "Double apple line"]);
  assert.equal(t.saved.attacks["Miku/RNG Star"]![1] > 0, true);
  steps(t, 200);
  assert.equal(t.cleared, true, "the default end: every attack ended once");
});

test("several bosses: a room start shows its boss, PrevBossClear and BossShow chain the next", () => {
  const layout = game(
    boss("A", { start: [{ type: "Room", value: 10 }], end: [{ type: "Room", value: 11 }], attacks: [at("a1", [{ type: "BossStart" }], [secs(5)])] }),
    boss("B", { show: [{ type: "PrevBossClear" }], start: [{ type: "BossShow", delay: 0.5 }], attacks: [at("b1", [{ type: "BossStart" }], [secs(1)])] }),
    boss("C", { start: [{ type: "Room", value: 30 }], attacks: [at("c1", [{ type: "BossStart" }], [secs(1)])] }),
  );
  const t = new Tracker(emptySaved(), layout);
  assert.equal(t.boss, 0);
  t.enter(30, 50, "r30");
  assert.equal(t.boss, 2, "C started where it lives");
  assert.deepEqual(running(t), ["c1"]);
  t.enter(10, 50, "r10");
  assert.equal(t.boss, 0);
  steps(t, 2);
  t.enter(11, 50, "r11");
  assert.equal(t.boss, 1, "A cleared, so B shows");
  assert.equal(t.running(), false, "B starts half a second after showing");
  steps(t, 0.6);
  assert.deepEqual(running(t), ["b1"]);
  assert.deepEqual(trim(t.saved, 1e9).attacks["A/a1"], [0, 2]);
});

test("a manual switch shows a boss without its BossShow start", () => {
  const t = new Tracker(emptySaved(), game(boss("A", {}), boss("B", { start: [{ type: "BossShow" }] })));
  t.show(1);
  assert.equal(t.running(), false);
});

test("GameRestart starts the shown boss, after its delay; resetFreezeTime ignores restarts", () => {
  const t = new Tracker(emptySaved(), game(boss("A", { start: [{ type: "GameRestart", delay: 0.5 }], freeze: 3, attacks: [at("a1", [{ type: "BossStart" }], [secs(10)])] })));
  steps(t, 1);
  t.restart(false);
  assert.equal(t.running(), false);
  steps(t, 0.5);
  assert.equal(t.running(), true);
  steps(t, 1);
  t.restart(false);
  assert.equal(t.running(), true, "frozen");
  steps(t, 3);
  t.restart(false);
  assert.equal(t.running(), false);
});

test("a delayed trigger is dropped when the run stops first", () => {
  const t = new Tracker(emptySaved(), game(boss("A", { start: [{ type: "Room", value: 1 }], attacks: [at("a1", [{ type: "BossStart", delay: 1 }], [secs(10)])] })));
  t.enter(1, 50, "r");
  steps(t, 0.5);
  t.death();
  t.enter(1, 50, "r");
  steps(t, 0.7);
  assert.deepEqual(running(t), [], "the first run's start would have landed here");
  steps(t, 0.5);
  assert.deepEqual(running(t), ["a1"]);
});

test("GameSave: BossArea shows a boss when saving inside its bounds; the default attack end", () => {
  const layout = game(
    boss("Left", { show: [{ type: "GameSave", room: 5, right: 100 }], start: [{ type: "Room", value: 6 }] }),
    boss("Right", {
      show: [{ type: "GameSave", room: 5, left: 100 }],
      start: [{ type: "GameRestart" }],
      attacks: [at("r1", [{ type: "BossStart" }], [{ type: "GameSave" }]), at("r2", [{ type: "PrevAttackEnd" }], [secs(1)])],
    }),
  );
  const t = new Tracker(emptySaved(), layout);
  t.save(5, 150, 0);
  assert.equal(t.boss, 1);
  steps(t, 1);
  t.restart(false);
  assert.deepEqual(running(t), ["r1"]);
  steps(t, 1);
  t.save(5, 150, 0);
  t.save(5, 150, 0);
  assert.deepEqual(running(t), ["r2"]);
  t.tick(true);
  t.save(5, 50, 0);
  assert.equal(t.boss, 0);
});

test("AttackStart/AttackEnd loop, PrevAttackStart runs alongside, TimePassed from the boss starts", () => {
  const layout = game(
    boss("A", {
      end: [{ type: "Room", value: 9 }],
      attacks: [
        at("x", [{ type: "BossStart" }, { type: "AttackEnd", attack: "y" }], [secs(1)], { looping: true }),
        at("y", [{ type: "PrevAttackEnd" }], [secs(1)], { looping: true }),
        at("z", [{ type: "PrevAttackStart" }], [secs(0.5)]),
        at("late", [{ type: "TimePassed", seconds: 3, from: "boss" }], [{ type: "Null" }]),
      ],
    }),
  );
  const t = new Tracker(emptySaved(), layout);
  steps(t, 1);
  t.restart(false);
  assert.deepEqual(running(t), ["x"]);
  steps(t, 1);
  assert.deepEqual(running(t), ["y", "z"]);
  steps(t, 1);
  assert.deepEqual(running(t), ["x"], "y's end loops back to x; z does not loop");
  steps(t, 1);
  assert.deepEqual(running(t), ["y", "late"]);
});

test("Room excludeValue and ranges, AbortTrigger, a Death trigger, and Unsupported never fires", () => {
  const layout = game(
    boss("A", {
      start: [{ type: "Room", min: 10, max: 12, exclude: 11 }],
      abort: [{ type: "Room", value: 20 }],
      attacks: [at("a1", [{ type: "BossStart" }], [{ type: "Unsupported", what: "AddressChange Hp" }])],
    }),
    boss("B", { show: [{ type: "Death" }] }),
  );
  const t = new Tracker(emptySaved(), layout);
  t.enter(12, 50, "r");
  assert.equal(t.running(), true);
  steps(t, 100);
  assert.deepEqual(running(t), ["a1"]);
  const started = t.bossStart;
  t.enter(11, 50, "r");
  assert.equal(t.bossStart, started, "11 is excluded, so the run goes on");
  t.enter(10, 50, "r");
  assert.ok(t.bossStart > started, "a start while running is a new attempt");
  t.enter(20, 50, "r");
  assert.equal(t.running(), false, "aborted");
  t.enter(10, 50, "r");
  t.death();
  assert.equal(t.boss, 0, "a Death show only listens while its boss is shown");
});

test("support: what can start a boss, and what some splits need", () => {
  const room: Trigger = { type: "Room", value: 1 };
  assert.equal(support(boss("A", { start: [room] }), false), "full");
  assert.equal(support(boss("A", { start: [{ type: "Unsupported", what: "x" }] }), false), "none");
  assert.equal(support(boss("A", { start: [room], attacks: [at("a", [room], [{ type: "GameSave" }])] }), false), "partial");
  assert.equal(support(boss("A", { start: [room], attacks: [at("a", [room], [{ type: "GameSave" }])] }), true), "full");
});

test("stored stats: the prototype's objects read back, and trim keeps the bag small", () => {
  const old = { rooms: { 3: { deaths: 2, seconds: 5.25 } }, attacks: { Intro: { deaths: 1, best: 20, clears: 1 } } };
  assert.deepEqual(readSaved(old), { rooms: { 3: [2, 5.25] }, attacks: { Intro: [1, 20] } });
  assert.deepEqual(readSaved(null), emptySaved());
  const saved = emptySaved();
  for (let r = 0; r < 700; r += 1) saved.rooms[r] = [r % 3, r * 1.234];
  for (let a = 0; a < 250; a += 1) saved.attacks[`Some Boss Name/Attack number ${a}`] = [a % 5, a / 7];
  const trimmed = trim(saved, 2048);
  assert.ok(JSON.stringify(trimmed).length <= 2048);
  assert.ok(Object.values(trimmed.attacks).every(([d]) => d >= 3), "the deadliest stay");
  assert.equal(trimmed.rooms[1], undefined);
});

test("isLayout: a fetched layout is walked only with the shape the tracker reads", () => {
  assert.equal(isLayout(cosmo), true);
  assert.equal(isLayout(fixture("kamilia3")), true);
  for (const bad of [null, "x", { bosses: {} }, { bosses: [{ name: "A", show: [], start: [], end: [], attacks: [] }] }, { bosses: [boss("A", { attacks: [{ name: "a" } as Attack] })] }, { bosses: [boss("A", { start: [null as unknown as Trigger] })] }]) {
    assert.equal(isLayout(bad), false);
  }
});

test("GameRestart beside a room start only restarts the boss in its room", () => {
  const t = new Tracker(emptySaved(), game(boss("A", { start: [{ type: "Room", value: 7 }, { type: "GameRestart" }], attacks: [at("a1", [{ type: "BossStart" }], [secs(9)])] })));
  t.enter(3, 50, "stage 1");
  steps(t, 1);
  t.restart(false);
  assert.equal(t.running(), false, "R in stage 1 is not the boss");
  t.enter(7, 50, "boss");
  steps(t, 1);
  t.restart(false);
  assert.equal(t.running(), true, "R in the boss room, which a reload may not leave, is a new attempt");
});

test("a death keeps the run on show until the next restart; R outside the boss hides it", () => {
  const t = new Tracker(emptySaved(), cosmo);
  assert.equal(t.display().visible, false);
  t.enter(149, 50, "rBoss");
  steps(t, 3);
  assert.equal(t.display().visible, true);
  const before = t.display();
  t.death();
  const d = t.display();
  assert.equal(d.died, true);
  assert.equal(d.visible, true);
  assert.equal(d.active, before.active);
  near(d.time, before.time);
  steps(t, 5, false);
  near(t.display().time, before.time);
  t.restart(false);
  assert.equal(t.display().visible, false);
});

test("a reload of the boss's own room (no room change) starts the run again", () => {
  const t = new Tracker(emptySaved(), cosmo);
  t.enter(149, 50, "rBoss");
  steps(t, 25);
  assert.ok(t.bossTime() > 20);
  t.restart(false, true);
  assert.equal(t.running(), true);
  near(t.bossTime(), 0);
  assert.deepEqual(running(t), ["Intro"]);
});

test("a reload anywhere else only stops the run", () => {
  const t = new Tracker(emptySaved(), cosmo);
  t.enter(149, 50, "rBoss");
  steps(t, 2);
  t.enter(2, 50, "rInit");
  t.restart(false, true);
  assert.equal(t.running(), false);
  assert.equal(t.display().visible, false);
});
