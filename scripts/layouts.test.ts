import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { convertFile, decode, parseXml } from "./layouts.ts";

// DeadSplit v1.0's own layouts, MIT like the rest of it (see NOTICE).
const fixture = (name: string) => convertFile(readFileSync(new URL(`fixtures/${name}.xml`, import.meta.url)));

test("encodings: UTF-16 with a BOM, either order, and UTF-8", () => {
  const xml = '<?xml version="1.0" encoding="utf-16"?><Fangame title="Ü"/>';
  const le = new Uint8Array([0xff, 0xfe, ...new Uint8Array(new Uint16Array([...xml].map((c) => c.charCodeAt(0))).buffer)]);
  const be = new Uint8Array([0xfe, 0xff, ...[...xml].flatMap((c) => [c.charCodeAt(0) >> 8, c.charCodeAt(0) & 255])]);
  for (const bytes of [le, be, new TextEncoder().encode(`﻿${xml}`)]) assert.equal(parseXml(decode(bytes)).attrs.title, "Ü");
});

test("markup errors are refused, a bare & in an attribute is not", () => {
  assert.throws(() => parseXml("<Fangame><Boss></Fangame>"), /closes <Boss>/u);
  assert.throws(() => parseXml("<Fangame>"), /never closed/u);
  assert.equal(parseXml('<Fangame title="R&Y &amp; B"/>').attrs.title, "R&Y & B");
});

test("C/O/S/M/O: room start and end, time attacks with their bars", () => {
  const { layout, notes } = fixture("cosmo");
  assert.deepEqual(notes, []);
  const [boss] = layout.bosses;
  assert.equal(layout.bosses.length, 1);
  assert.deepEqual(boss!.start, [{ type: "Room", value: 149 }]);
  assert.deepEqual(boss!.end, [{ type: "Room", value: 168 }]);
  assert.deepEqual(boss!.show, []);
  assert.equal(boss!.attacks.length, 11);
  assert.deepEqual(boss!.attacks[0], {
    name: "Intro",
    icon: "COSMO\\Intro.png",
    start: [{ type: "BossStart" }],
    end: [{ type: "TimePassed", seconds: 20, from: "boss" }],
    bar: { end: 20, delay: 2.5 },
  });
  assert.deepEqual(boss!.attacks[1]!.start, [{ type: "PrevAttackEnd" }]);
});

test("perfect bear: subsplits, hidden parents, the AllAttacksClear end by default", () => {
  const { layout } = fixture("perfect-bear");
  const [boss] = layout.bosses;
  assert.deepEqual(boss!.start, [{ type: "Room", value: 1 }]);
  assert.deepEqual(boss!.end, [{ type: "AllAttacksClear" }]);
  assert.equal(boss!.attacks.length, 4);
  const parent = boss!.attacks[1]!;
  assert.equal(parent.hidden, true);
  assert.equal(parent.attacks!.length, 9);
  assert.deepEqual(parent.attacks![0]!.start, [{ type: "ParentStart" }]);
  assert.deepEqual(parent.attacks![1]!.start, [{ type: "PrevAttackEnd" }]);
  assert.deepEqual(parent.attacks![0]!.end, [{ type: "TimePassed", seconds: 36.5, from: "boss" }]);
  assert.equal(boss!.attacks[3]!.attacks![3]!.display, undefined, "a displayName equal to the name is dropped");
  assert.equal(boss!.attacks[2]!.attacks![3]!.display, "Vertical Walls");
});

test("Kamilia 3: 24 bosses, BossArea, GameSave, delays, freeze, loops, and what cannot be read", () => {
  const { layout, notes } = fixture("kamilia3");
  assert.equal(layout.title, "I Wanna Kill The Kamilia 3");
  assert.equal(layout.bosses.length, 24);
  const flandre = layout.bosses[0]!;
  assert.equal(flandre.freeze, 0.8);
  assert.deepEqual(flandre.show, [{ type: "GameSave", room: 559 }]);
  const final = flandre.attacks.find((a) => a.name === "Final")!;
  assert.deepEqual(final.end, [{ type: "Room", value: 561, delay: 1 }]);
  assert.equal(final.bar, undefined, "an hp bar needs memory");
  assert.deepEqual(flandre.attacks.find((a) => a.name === "Punishment")!.end, [{ type: "GameSave" }]);
  const emperor = layout.bosses.find((b) => b.name === "Emperor Miku")!;
  assert.deepEqual(emperor.show[1], { type: "GameSave", room: 633, left: 250, right: 550, bottom: 400 });
  assert.deepEqual(emperor.attacks[0]!.end, [{ type: "Unsupported", what: "AddressChange EmperorHP" }]);
  const kamilia = layout.bosses.find((b) => b.name === "Kamilia")!;
  const bombs = kamilia.attacks[0]!.attacks!.find((a) => a.name === "Bombs")!;
  assert.equal(bombs.looping, true);
  assert.deepEqual(bombs.start, [{ type: "BossStart", delay: 1.7 }, { type: "AttackEnd", attack: "Circles" }]);
  assert.deepEqual(bombs.end, [{ type: "TimePassed", seconds: 2.8, from: "self" }]);
  assert.ok(notes.some((n) => n.what === "Both") && notes.some((n) => n.what === "Conditional"));
  assert.deepEqual(notes.find((n) => n.where === "Emperor Miku/Final"), { where: "Emperor Miku/Final", what: "Action ChangeAttack" });
});
