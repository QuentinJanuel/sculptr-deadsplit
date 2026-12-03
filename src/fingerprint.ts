import type { GameContent } from "@sculptr/sdk";

/**
 * Which game this is, from its contents: the sorted names of its objects and scripts, hashed. The
 * host gives a mod no title, and DeadSplit's window-title match has nothing to match here. The same
 * key as the online mod's lobby (`sculptr-online/src/fingerprint.ts`), so one game is one key for
 * both. Null when the code could not be read.
 */
export const gameKey = function (content: GameContent): string | null {
  if (content.objects.length === 0) return null;
  const text = [
    ...content.objects.map((object) => `o:${object.name}`),
    ...content.scripts.map((script) => `s:${script.name}`),
  ]
    .sort()
    .join("\n");
  return `g-${fnv(text, 0x811c9dc5)}${fnv(text, 0x050c5d1f)}`;
};

const fnv = function (text: string, seed: number): string {
  let hash = seed;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
};
