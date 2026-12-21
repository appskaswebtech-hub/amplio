import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

/**
 * Iconoir icons (MIT, the `iconoir` package) for content blocks: the names the
 * icon picker offers and the SVG drawn in a colour. Solid icons are named
 * "<name>--solid". Served by app/routes/icons.iconoir.$name[.svg].tsx.
 */

let folders: { regular: string; solid: string } | null = null;
function iconFolders() {
  if (!folders) {
    const star = createRequire(import.meta.url).resolve("iconoir/icons/regular/star.svg");
    const regular = path.dirname(star);
    folders = { regular, solid: path.join(path.dirname(regular), "solid") };
  }
  return folders;
}

let names: string[] | null = null;
let known: Set<string> | null = null;

/** Every icon name, regular first, then the solid ones ("star--solid"). */
export function iconoirNames(): string[] {
  if (!names) {
    const list = (dir: string) =>
      readdirSync(dir)
        .filter((f) => f.endsWith(".svg"))
        .map((f) => f.slice(0, -4))
        .sort();
    const { regular, solid } = iconFolders();
    names = [...list(regular), ...list(solid).map((n) => `${n}--solid`)];
    known = new Set(names);
  }
  return names;
}

const files = new Map<string, string>();

/** The icon's SVG drawn in `color` (#RRGGBB), or null for an unknown name. */
export function iconoirSvg(name: string, color: string): string | null {
  iconoirNames();
  if (!known!.has(name) || !/^#[0-9A-Fa-f]{6}$/.test(color)) return null;
  let svg = files.get(name);
  if (svg === undefined) {
    const solid = name.endsWith("--solid");
    const { regular, solid: solidDir } = iconFolders();
    svg = readFileSync(path.join(solid ? solidDir : regular, `${solid ? name.slice(0, -7) : name}.svg`), "utf8");
    files.set(name, svg);
  }
  return svg.replace(/currentColor/g, color);
}
