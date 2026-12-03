import { createMod, type Ref, type UiBuilder, type UiNodeSpec, type UiTone } from "@sculptr/sdk";
import { findSaveModel } from "@sculptr/detect";
import { gameKey } from "./fingerprint.ts";
import { isLayout, readSaved, support, Tracker, trim, type Layout } from "./tracker.ts";

/** How I Wanna engines name a player object (the online mod's `player.ts`). */
const PLAYER_NAME = /^(obj_?|o_?)?(player|kid)_?2?$/iu;
/** Panel refresh between events, in game steps. */
const REFRESH = 10;
/**
 * Where `<key>.json` layouts are fetched from: the community layouts site
 * (github.com/QuentinJanuel/sculptr-deadsplit-layouts). A mod is evaluated from a blob: URL in the
 * host's iframe, so it cannot find its own origin: this is absolute, overridable at build time
 * (`VITE_LAYOUTS_BASE`; `.env.development` points it at the dev server, which serves `public/`).
 */
const LAYOUTS: string = import.meta.env.VITE_LAYOUTS_BASE ?? "https://sculptr-deadsplit-layouts.pages.dev/layouts";
/** Where the layouts' attack icons are. Same rules as `LAYOUTS` (`VITE_ICONS_BASE`). */
const ICONS: string = import.meta.env.VITE_ICONS_BASE ?? "https://sculptr-deadsplit-layouts.pages.dev/icons";
/** Bytes of stats kept per game. shortcut: the host keeps one 16 KiB settings bag for every game
 *  this mod has seen, so about eight full games fit; past that nothing saves. Needs storage of its
 *  own from the host (or an LRU over games) before release. */
const GAME_BUDGET = 2048;

const clock = (seconds: number): string => {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s < 10 ? "0" : ""}${s.toFixed(1)}`;
};

export default createMod((mod) => {
  const key = gameKey(mod.content);

  // The player: whatever the game's save routine stores the position of, plus the usual names. Its
  // last instance vanishing without a room change is a death, whichever way the game kills.
  let players: string[] = [];
  let saves: ReturnType<typeof findSaveModel> = { ok: false, error: "not looked for" };
  try {
    saves = findSaveModel(mod.content);
    const named = mod.content.objects.map((object) => object.name).filter((name) => PLAYER_NAME.test(name));
    players = [...new Set([...(saves.ok ? saves.value.players : []), ...named])];
  } catch (error) {
    console.warn("[deadsplit] could not find the player, so deaths are not counted:", error);
  }

  // Per game, in the mod's one settings bag (see GAME_BUDGET).
  const saved = mod.ui.state<unknown>(null, key ? { persist: `stats:${key}` } : {});
  const restartIsDeath = mod.ui.state(false, { persist: "restartIsDeath" });
  const tracker = new Tracker(readSaved(saved.value));
  const save = () => {
    tracker.commit();
    saved.value = trim(tracker.saved, GAME_BUDGET);
  };
  /** Bumped to redraw what moves with time; the panel reads the tracker through it. */
  const view = mod.ui.state(0);
  const layout = mod.ui.state<Layout | null>(null);
  /** Whether the boss panel is up: only while a boss is detected, and after its death or clear. */
  const bossShown = mod.ui.state(false);
  /** Each split's tone, by `boss:index`: a ref each, so a split's name redraws only when its own
   *  tone changes, not on every refresh. */
  const tones = new Map<string, Ref<UiTone>>();
  const toneOf = (key: string) => tones.get(key) ?? tones.set(key, mod.ui.state<UiTone>("muted")).get(key)!;
  const redraw = () => {
    view.value += 1;
    const d = tracker.display();
    bossShown.value = d.visible;
    tracker.nodes.forEach((_, i) => {
      toneOf(`${tracker.boss}:${i}`).value = i === d.active ? (d.died ? "danger" : "ok") : d.started[i] ? "normal" : "muted";
    });
  };

  mod.resource.object.create({
    name: "tracker",
    persistent: true,
    vars: ["room", "had", "n", "pid"],
    events: {
      create: ({ v, send }) => `${v.room} = -1;
${v.had} = 0;
${v.pid} = noone;
${send("start")}`,
      // shortcut: a reload that stays in the same room (room_restart) is not seen as a new entry.
      // R is DeadSplit's restart button, whether or not the game restarts on it.
      step: ({ v, send }) => `if (room != ${v.room}) {
  ${v.room} = room;
  ${v.had} = 0;
  ${v.pid} = noone;
  ${send("room", `string(room) + " " + string(room_speed) + " " + room_get_name(room)`)}
}
if (keyboard_check_pressed(ord("R"))) ${send("start")}
${v.n} = 0;
${players.map((p) => `${v.n} += instance_number(${p});`).join("\n")}
${
  // A new player instance in the same room: the game reloaded the room (R) without a room change.
  players.length
    ? `var ds_id;
ds_id = noone;
${players.map((p) => `if (ds_id == noone && instance_exists(${p})) ds_id = ${p}.id;`).join("\n")}
if (ds_id != noone && ${v.pid} != noone && ds_id != ${v.pid}) ${send("reload")}
if (ds_id != noone) ${v.pid} = ds_id;`
    : ""
}
if (${v.had} && ${v.n} == 0) ${send("death")}
${v.had} = ${v.n} > 0;
${send("tick", `string(${v.had})`)}`,
    },
  });

  // The game's save, for GameSave triggers and BossArea: once per line that stores the position,
  // so several times a save; the tracker counts one.
  let saving = false;
  for (const at of saves.ok ? saves.value.positionWrites : []) {
    try {
      mod.resource.script.insert({
        at,
        place: "after",
        body: ({ send }) => `var ds_p;
ds_p = noone;
${players.map((p) => `if (ds_p == noone && instance_exists(${p})) ds_p = ${p}.id;`).join("\n")}
if (ds_p == noone) { ${send("save", `string(room) + " nan nan"`)} }
else { ${send("save", `string(room) + " " + string(ds_p.x) + " " + string(ds_p.y)`)} }`,
      });
      saving = true;
    } catch (error) {
      console.warn("[deadsplit] could not follow one of the game's saves:", error);
    }
  }
  tracker.saves = saving;
  console.info(`[deadsplit] game ${key}, player ${players.join(", ") || "none"}, saves ${saving ? "followed" : "not followed"}`);

  // The layout, if this game has one. Until it arrives, and without one, rooms and the session.
  if (key) {
    fetch(`${LAYOUTS}/${key}.json`, { signal: AbortSignal.timeout(10_000) })
      .then((response) => (response.ok ? response.json() : null))
      .then((json: unknown) => {
        if (!isLayout(json)) return console.info(`[deadsplit] no layout for ${key}`);
        tracker.setLayout(json);
        layout.value = json;
        redraw();
        console.info(`[deadsplit] layout ${json.title}: ${json.bosses.map((b) => b.name).join(", ")}`);
      })
      .catch((error: unknown) => console.info(`[deadsplit] no layout for ${key}:`, error));
  }

  // The game (re)started: `game_restart`, which is how most GameMaker 8 engines reload on R, or R.
  mod.on("start", () => {
    tracker.restart(restartIsDeath.value);
    save();
    redraw();
  });
  mod.on("reload", () => {
    tracker.restart(restartIsDeath.value, true);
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
  mod.on("save", (payload) => {
    const [room, x, y] = payload.split(" ").map(Number);
    tracker.save(room!, x!, y!);
    redraw();
  });
  mod.on("tick", (alive) => {
    if (tracker.tick(alive === "1")) save();
    if (tracker.frame % REFRESH === 0) redraw();
  });

  const SUPPORT = {
    full: null,
    partial: "Partly supported: some of its splits read the game's memory and will not fire.",
    none: "Not supported: it starts on something only the game's memory says.",
  } as const;

  /** The attacks under `parent` (-1: the boss's own), keyed so a row stays the same nodes, and a
   *  group the player folded stays folded, while the numbers in it move. */
  const splits = (ui: UiBuilder, parent: number): UiNodeSpec =>
    ui.each(
      () => {
        view.value;
        // Subsplits show while their parent runs, the way DeadSplit opens one parent at a time.
        if (parent >= 0 && !tracker.display().started[parent]) return [];
        return tracker.nodes.flatMap((node, i) => (node.parent === parent ? [`${tracker.boss}:${i}`] : []));
      },
      (key) => split(ui, key),
      { key: (key) => key },
    );
  /** One attack: its icon, name and numbers, and a group of its subsplits under its name if it has some. */
  const split = (ui: UiBuilder, key: string): UiNodeSpec => {
    const index = Number(key.split(":")[1]);
    const node = tracker.nodes[index]!;
    const name = node.attack.display ?? node.attack.name;
    const tone = toneOf(key);
    const hasSubsplits = tracker.nodes.some((n) => n.parent === index);
    const row = ui.row(
      [
        ui.row(
          [
            // alt "": the name is right beside it.
            ...(node.attack.icon ? [ui.image({ src: `${ICONS}/${encodeURI(node.attack.icon)}`, alt: "" })] : []),
            ...(hasSubsplits
              ? [ui.text("Whole phase", { tone: "muted" })]
              : [ui.dynamic(() => ui.text(name, { strong: tone.value === "ok" || tone.value === "danger", tone: tone.value }))]),
          ],
          { wrap: false, grow: true },
        ),
        ui.text(
          () => {
            view.value;
            const [deaths, best] = tracker.stats(node);
            const total = tracker.duration(index);
            return `${deaths} deaths, best ${best.toFixed(1)}${total > 0 ? `/${total.toFixed(1)}` : ""} s`;
          },
          { tone: "muted" },
        ),
      ],
      // Name and numbers on one line, as a table would: a long name wraps within its own side.
      { align: "between", wrap: false },
    );
    if (!hasSubsplits) return row;
    // "▶" marks the phase the run is in (or died in); the line under it ends the group, so the
    // attacks after it do not read as part of it.
    const title = () => (view.value, `${tracker.display().started[index] ? "▶ " : ""}${name}`);
    return ui.col([ui.section({ title, collapsible: true }, [row, splits(ui, index)]), ui.separator()]);
  };

  mod.ui.panel({ title: "DeadSplit" }, (ui) => [
    ui.section({ title: "Room", collapsible: true }, [
      ui.text(() => (view.value, tracker.roomName || "-"), { strong: true }),
      ui.text(() => (view.value, `Time here ${clock(tracker.roomSeconds())}`)),
      ui.text(() => (view.value, `Deaths here ${tracker.roomDeaths.get(tracker.room) ?? 0} (all time ${tracker.saved.rooms[tracker.room]?.[0] ?? 0})`)),
    ]),
    ui.section({ title: "Session", collapsible: true }, [
      ui.text(() => (view.value, `Deaths ${tracker.deaths}`)),
      ui.text(() => (view.value, `Time ${clock(tracker.now)}`)),
      ui.toggle({ label: "Count a restart as a death", value: restartIsDeath }),
      ...(players.length === 0 ? [ui.text("No player found in this game: deaths are not counted.", { tone: "warning" })] : []),
    ]),
    ui.dynamic(() => {
      if (!bossShown.value || !layout.value) return [];
      return ui.section({ title: () => (view.value, tracker.current?.name ?? ""), collapsible: true }, [
        ui.dynamic(() => {
          view.value;
          const note = tracker.current && SUPPORT[support(tracker.current, tracker.saves)];
          return note ? ui.text(note, { tone: "warning" }) : [];
        }),
        ui.dynamic(() => {
          view.value;
          const d = tracker.display();
          const active = tracker.nodes[d.active];
          const phase = active && active.parent >= 0 ? tracker.nodes[active.parent] : undefined;
          const own = active ? (active.attack.display ?? active.attack.name) : "Running";
          const name = phase ? `${phase.attack.display ?? phase.attack.name} › ${own}` : own;
          if (d.died) return ui.badge(`Died: ${name}`, { tone: "danger" });
          if (d.cleared) return ui.badge("Cleared", { tone: "ok" });
          return ui.badge(name, { tone: "warning" });
        }),
        ui.progress(() => (view.value, tracker.display().progress), {
          label: () => (view.value, clock(tracker.display().time)),
        }),
        splits(ui, -1),
      ]);
    }),
  ]);
});
