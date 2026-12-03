import assert from "node:assert/strict";
import { test } from "node:test";
import { LAYOUTS } from "./layouts.ts";
import { emptySaved, Tracker } from "./tracker.ts";

const cosmo = LAYOUTS["g-1d0ab63ce8f861ce"]!;
const steps = (tracker: Tracker, seconds: number) => {
  for (let i = 0; i < Math.round(seconds * tracker.fps); i += 1) tracker.tick(true);
};

test("room time and deaths, with no layout", () => {
  const t = new Tracker(emptySaved(), null);
  t.enter(3, 50, "rStage01");
  steps(t, 2);
  assert.equal(t.roomSeconds(), 2);
  t.death();
  t.death();
  t.enter(4, 25, "rStage02");
  steps(t, 1);
  t.death();
  t.commit();
  assert.equal(t.deaths, 3);
  assert.equal(t.roomDeaths.get(3), 2);
  assert.deepEqual(t.saved.rooms, { 3: { deaths: 2, seconds: 2 }, 4: { deaths: 1, seconds: 1 } });
  assert.deepEqual(t.saved.attacks, {});
});

test("commit counts each step once", () => {
  const t = new Tracker(emptySaved(), null);
  t.enter(3, 50, "r");
  steps(t, 1);
  t.commit();
  steps(t, 1);
  t.enter(5, 50, "s");
  assert.equal(t.saved.rooms[3]!.seconds, 2);
  assert.equal(t.roomSeconds(), 0);
});

test("a boss attempt: start on the room, attacks by time, death blamed on the running attack", () => {
  const t = new Tracker(emptySaved(), cosmo);
  t.enter(2, 50, "rInit");
  t.enter(149, 50, "rBoss");
  assert.equal(t.current, 0);
  steps(t, 1);
  assert.equal(t.progress(), 0, "Intro's bar waits 2.5 s");
  steps(t, 44); // 45 s: Intro and Yellow Stars over, 5 s into Squares and Circles
  assert.equal(t.current, 2);
  assert.ok(Math.abs(t.progress() - 5 / 18) < 1e-9);
  t.death();
  assert.equal(t.bossStart, -1);
  assert.deepEqual(t.saved.attacks["Intro"], { deaths: 0, best: 20, clears: 1 });
  assert.deepEqual(t.saved.attacks["Squares and Circles"], { deaths: 1, best: 5, clears: 0 });
  steps(t, 10);
  assert.equal(t.current, 2, "nothing runs after a death");

  // R restarts the game, which goes through rInit back to the boss: a new attempt.
  t.restart(false);
  t.enter(2, 50, "rInit");
  t.enter(149, 50, "rBoss");
  steps(t, 3);
  t.death();
  assert.deepEqual(t.saved.attacks["Intro"], { deaths: 1, best: 20, clears: 1 });
  assert.equal(t.roomDeaths.get(149), 2);
});

test("clearing the boss", () => {
  const t = new Tracker(emptySaved(), cosmo);
  t.enter(149, 50, "rBoss");
  steps(t, 190);
  assert.equal(t.current, cosmo.attacks.length);
  assert.equal(t.saved.attacks["Final Rainbow"]!.clears, 1);
  t.enter(168, 50, "rStagety");
  assert.equal(t.cleared, true);
  assert.equal(t.bossStart, -1);
});

test("leaving the boss room alive stops the run without a death", () => {
  const t = new Tracker(emptySaved(), cosmo);
  t.enter(149, 50, "rBoss");
  steps(t, 5);
  t.restart(false);
  t.enter(2, 50, "rInit");
  assert.equal(t.bossStart, -1);
  assert.equal(t.deaths, 0);
});

test("TreatRestartAsDeath counts a restart while alive, not one after dying", () => {
  const t = new Tracker(emptySaved(), cosmo);
  t.enter(149, 50, "rBoss");
  steps(t, 5);
  t.restart(true);
  assert.equal(t.deaths, 1);
  assert.equal(t.saved.attacks["Intro"]!.deaths, 1);
  t.enter(149, 50, "rBoss");
  steps(t, 1);
  t.death();
  t.restart(true);
  assert.equal(t.deaths, 2);
});

test("the end room only clears a running boss", () => {
  const t = new Tracker(emptySaved(), cosmo);
  t.enter(168, 50, "rStagety");
  assert.equal(t.cleared, false);
  t.enter(149, 50, "rBoss");
  t.enter(168, 50, "rStagety");
  assert.equal(t.cleared, true);
});
