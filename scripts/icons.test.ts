import assert from "node:assert/strict";
import { test } from "node:test";
import type { Layout } from "../src/tracker.ts";
import { bindIcons } from "./icons.ts";

test("icons: Windows paths matched case-blind to real files, missing ones and escapes dropped", () => {
  const attack = (name: string, icon: string, attacks = [] as Layout["bosses"][0]["attacks"]) => ({ name, icon, start: [], end: [], attacks });
  const layout: Layout = {
    title: "t",
    bosses: [
      {
        name: "b",
        show: [],
        start: [],
        end: [],
        abort: [],
        attacks: [attack("a", "sunspike\\FRUITgreen.png", [attack("b", "Missing.png")]), attack("c", "..\\..\\etc\\passwd")],
      },
    ],
  };
  const { used, dropped } = bindIcons(layout, new Map([["sunspike/fruitgreen.png", "Sunspike/FruitGreen.png"]]));
  assert.deepEqual([...used], ["Sunspike/FruitGreen.png"]);
  assert.equal(dropped, 2);
  const [a, c] = layout.bosses[0]!.attacks;
  assert.equal(a!.icon, "Sunspike/FruitGreen.png");
  assert.equal(a!.attacks![0]!.icon, undefined);
  assert.equal(c!.icon, undefined);
});
