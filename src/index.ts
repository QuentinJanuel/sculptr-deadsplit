import { createMod } from "@sculptr/sdk";
import { findSaveModel } from "@sculptr/detect";
import { gameKey } from "./fingerprint.ts";
import { LAYOUTS } from "./layouts.ts";
import { emptySaved, Tracker, type Saved } from "./tracker.ts";

/** How I Wanna engines name a player object (the online mod's `player.ts`). */
const PLAYER_NAME = /^(obj_?|o_?)?(player|kid)_?2?$/iu;
/** Panel refresh between events, in game steps. */
const REFRESH = 10;

const clock = (seconds: number): string => {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s < 10 ? "0" : ""}${s.toFixed(1)}`;
};

export default createMod((mod) => {
  const key = gameKey(mod.content);
  const layout = (key && LAYOUTS[key]) || null;

  // The player: whatever the game's save routine stores the position of, plus the usual names. Its
  // last instance vanishing without a room change is a death, whichever way the game kills.
  let players: string[] = [];
  try {
    const saves = findSaveModel(mod.content);
    const named = mod.content.objects.map((object) => object.name).filter((name) => PLAYER_NAME.test(name));
    players = [...new Set([...(saves.ok ? saves.value.players : []), ...named])];
  } catch (error) {
    console.warn("[deadsplit] could not find the player, so deaths are not counted:", error);
  }
  console.info(`[deadsplit] game ${key}, layout ${layout?.boss ?? "none"}, player ${players.join(", ") || "none"}`);

  // Per game, in the mod's one settings bag. shortcut: the host caps the whole bag at 16 KiB, so
  // many games' room tables will not fit; trim or move to storage of its own past a prototype.
  const saved = mod.ui.state<Saved>(emptySaved(), key ? { persist: `stats:${key}` } : {});
  const restartIsDeath = mod.ui.state(false, { persist: "restartIsDeath" });
  const tracker = new Tracker(JSON.parse(JSON.stringify(saved.value)) as Saved, layout);
  const save = () => {
    tracker.commit();
    saved.value = JSON.parse(JSON.stringify(tracker.saved)) as Saved;
  };
  /** Bumped to redraw what moves with time; the panel reads the tracker through it. */
  const view = mod.ui.state(0);
  const current = mod.ui.state(-1);
  const redraw = () => {
    view.value += 1;
    current.value = tracker.bossStart >= 0 ? tracker.current : -1;
  };

  mod.resource.object.create({
    name: "tracker",
    persistent: true,
    vars: ["room", "had", "n"],
    events: {
      create: ({ v, send }) => `${v.room} = -1;
${v.had} = 0;
${send("start")}`,
      // shortcut: a reload that stays in the same room (room_restart) is not seen as a new entry.
      step: ({ v, send }) => `if (room != ${v.room}) {
  ${v.room} = room;
  ${v.had} = 0;
  ${send("room", `string(room) + " " + string(room_speed) + " " + room_get_name(room)`)}
}
${v.n} = 0;
${players.map((p) => `${v.n} += instance_number(${p});`).join("\n")}
if (${v.had} && ${v.n} == 0) ${send("death")}
${v.had} = ${v.n} > 0;
${send("tick", `string(${v.had})`)}`,
    },
  });

  // The game (re)started: `game_restart`, which is how most GameMaker 8 engines reload on R.
  mod.on("start", () => {
    tracker.restart(restartIsDeath.value);
    save();
    redraw();
  });
  mod.on("room", (payload) => {
    const [room, fps, ...name] = payload.split(" ");
    tracker.enter(Number(room), Number(fps), name.join(" "));
    save();
    redraw();
  });
  mod.on("death", () => {
    tracker.death();
    save();
    redraw();
  });
  mod.on("tick", (alive) => {
    if (tracker.tick(alive === "1")) save();
    if (tracker.frame % REFRESH === 0) redraw();
  });

  const roomSaved = () => saved.value.rooms[tracker.room] ?? { deaths: 0, seconds: 0 };

  mod.ui.panel({ title: "DeadSplit" }, (ui) => [
    ui.section({ title: "Room" }, [
      ui.text(() => (view.value, tracker.roomName || "-"), { strong: true }),
      ui.text(() => (view.value, `Time here ${clock(tracker.roomSeconds())}`)),
      ui.text(
        () => (view.value, `Deaths here ${tracker.roomDeaths.get(tracker.room) ?? 0} (all time ${roomSaved().deaths})`),
      ),
    ]),
    ui.section({ title: "Session" }, [
      ui.text(() => (view.value, `Deaths ${tracker.deaths}`)),
      ui.text(() => (view.value, `Time ${clock(tracker.seconds)}`)),
      ui.toggle({ label: "Count a restart as a death", value: restartIsDeath }),
      ...(players.length === 0 ? [ui.text("No player found in this game: deaths are not counted.", { tone: "warning" })] : []),
    ]),
    ...(layout
      ? [ui.section({ title: layout.boss }, [
          ui.dynamic(() =>
            tracker.cleared && current.value < 0
              ? ui.badge("Cleared", { tone: "ok" })
              : current.value < 0
                ? ui.badge("Waiting for the boss", { tone: "muted" })
                : ui.badge(layout.attacks[current.value]?.name ?? "All attacks done", { tone: "warning" }),
          ),
          ui.progress(() => (view.value, tracker.progress()), {
            label: () => (view.value, current.value < 0 ? "" : clock(tracker.bossTime())),
          }),
          ui.each(
            layout.attacks,
            (attack, index) =>
              ui.dynamic(() => {
                const stats = saved.value.attacks[attack.name] ?? { deaths: 0, best: 0, clears: 0 };
                const line = `${stats.deaths} deaths, best ${stats.best.toFixed(1)}/${tracker.duration(index).toFixed(1)} s`;
                return ui.row(
                  [
                    ui.text(attack.name, { strong: index === current.value, tone: index === current.value ? "ok" : "normal" }),
                    ui.text(line, { tone: "muted" }),
                  ],
                  { align: "between" },
                );
              }),
            { key: (attack) => attack.name },
          ),
        ])]
      : []),
  ]);
});
