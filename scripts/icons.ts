/**
 * Copies the icons the layouts name into `public/icons`, so the dev server and the CDN serve them
 * next to the layouts:
 *
 *   node scripts/icons.ts <DeadSplit's Icons dir>
 *
 * A layout names an icon the Windows way (`Sunspike\FruitGreen.png`, any case). Each is rewritten to
 * the file's own spelling with forward slashes, and one that is not in the Icons dir is dropped from
 * the layout, so the panel shows no icon rather than a broken one.
 */
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Attack, Layout } from "../src/tracker.ts";

/** Points every attack's icon at a file in `files` (lower-cased path -> real path), or drops it.
 *  Only names found in `files` survive, so nothing can point outside the Icons dir. */
export function bindIcons(layout: Layout, files: ReadonlyMap<string, string>): { used: Set<string>; dropped: number } {
  const used = new Set<string>();
  let dropped = 0;
  const walk = (attacks: Attack[] | undefined) => {
    for (const attack of attacks ?? []) {
      if (attack.icon !== undefined) {
        const found = files.get(attack.icon.replaceAll("\\", "/").toLowerCase());
        if (found) used.add((attack.icon = found));
        else {
          delete attack.icon;
          dropped += 1;
        }
      }
      walk(attack.attacks);
    }
  };
  for (const boss of layout.bosses) walk(boss.attacks);
  return { used, dropped };
}

if (import.meta.filename === process.argv[1]) {
  const [iconsDir] = process.argv.slice(2);
  if (!iconsDir) throw new Error("usage: node scripts/icons.ts <DeadSplit's Icons dir>");
  const repo = path.resolve(import.meta.dirname, "..");
  const files = new Map<string, string>();
  for (const entry of readdirSync(iconsDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.png$/iu.test(entry.name)) continue;
    const rel = path.relative(iconsDir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/");
    files.set(rel.toLowerCase(), rel);
  }
  const layoutsDir = path.join(repo, "public/layouts");
  const used = new Set<string>();
  let dropped = 0;
  for (const name of readdirSync(layoutsDir).filter((n) => n.endsWith(".json"))) {
    const file = path.join(layoutsDir, name);
    const layout = JSON.parse(readFileSync(file, "utf8")) as Layout;
    const bound = bindIcons(layout, files);
    for (const rel of bound.used) used.add(rel);
    dropped += bound.dropped;
    writeFileSync(file, JSON.stringify(layout));
  }
  for (const rel of used) {
    const target = path.join(repo, "public/icons", rel);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(path.join(iconsDir, rel), target);
  }
  console.log(`${used.size} icons copied to public/icons, ${dropped} references to missing icons dropped`);
}
