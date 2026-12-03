import type { Layout } from "./tracker.ts";

/**
 * DeadSplit layouts, by game key (see `fingerprint.ts`).
 *
 * From DeadSplit v1.0's `FangameInfo/Cosmo/layout.xml`, by hand. Its `RoomId` address holds
 * GameMaker's own `room`: 149 is `rBoss` and 168 `rStagety` in the game's room table.
 * shortcut: one layout, transcribed; parse the layout XML at build time once there are more.
 */
export const LAYOUTS: Record<string, Layout> = {
  // I wanna be the C/O/S/M/O v1.1 (Fangame Archive 2652).
  "g-1d0ab63ce8f861ce": {
    boss: "C/O/S/M/O",
    startRoom: 149,
    endRoom: 168,
    attacks: [
      { name: "Intro", end: 20, progressDelay: 2.5 },
      { name: "Yellow Stars", end: 40, progressDelay: 0 },
      { name: "Squares and Circles", end: 58, progressDelay: 0 },
      { name: "Fruit Streams", end: 74, progressDelay: 0 },
      { name: "Spiral", end: 88, progressDelay: 0 },
      { name: "Rainbow Circles", end: 101, progressDelay: 1 },
      { name: "Grey Fruits", end: 118.5, progressDelay: 3 },
      { name: "Orange Square", end: 128.8, progressDelay: 1.5 },
      { name: "White & Purple", end: 143.3, progressDelay: 1.2 },
      { name: "Rainbow Star", end: 157, progressDelay: 0 },
      { name: "Final Rainbow", end: 184, progressDelay: 0 },
    ],
  },
};
