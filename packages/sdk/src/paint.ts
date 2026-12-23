import { isColor, isPresetColor, colorParam } from "./params.js";
import type { Color } from "./types.js";

/**
 * Words manufacturers use in paint names, and the color each stands for. Words
 * with no color of their own (`Mythos`, `Nardo`) are deliberately absent.
 */
const PAINT_WORDS: Readonly<Record<string, Color>> = {
  // Read as their own CSS color, which is closer than a preset.
  navy: "navy", teal: "teal", turquoise: "turquoise", indigo: "indigo", olive: "olive", maroon: "maroon",
  midnight: "blue", azure: "blue", cyan: "blue",
  charcoal: "gray", graphite: "gray", grey: "gray", gunmetal: "gray", slate: "gray", anthracite: "gray", pewter: "gray", steel: "gray",
  crimson: "red", scarlet: "red", cherry: "red", ruby: "red",
  wine: "burgundy", bordeaux: "burgundy", claret: "burgundy", merlot: "burgundy",
  cream: "beige", ivory: "beige", champagne: "beige", sand: "beige",
  bronze: "gold", brass: "gold",
  chrome: "silver", platinum: "silver", titanium: "silver",
  pearl: "white", snow: "white",
  jet: "black", onyx: "black", ebony: "black", obsidian: "black", carbon: "black",
  lime: "green", emerald: "green", forest: "green", mint: "green", sage: "green", jade: "green",
  violet: "purple", lavender: "purple", plum: "purple", magenta: "purple", lilac: "purple", amethyst: "purple",
  chocolate: "brown", coffee: "brown", mocha: "brown", espresso: "brown", walnut: "brown", copper: "brown",
  khaki: "tan", camel: "tan", caramel: "tan", desert: "tan",
  amber: "orange", tangerine: "orange", coral: "orange",
  lemon: "yellow", mustard: "yellow", canary: "yellow",
};

/**
 * The color to request for a manufacturer's paint name, as stock lists spell
 * it: `Race Red` is `red`, `Midnight Silver Metallic` is `silver`, `Digital
 * Teal` is `teal`. A color the API reads already (a preset, a CSS name, a hex)
 * comes back as it is sent. Of several color words the last one names the paint
 * (`White Silver`), and in a two-tone name (`Red / Black roof`) the first tone does.
 *
 * It is the nearest plain color, not the exact paint: send the paint's own hex
 * when you have it. Null when no word names a color (`Nardo`, `Mythos`), so the
 * caller decides what to show.
 */
export function paintColor(name: string): Color | null {
  const value = name.trim();
  const readable: boolean = isColor(value);
  if (readable) return colorParam(value);
  const body = value.toLowerCase().split(/\s*(?:[/,+&(]|\b(?:with|over|and)\b|\bw\/)\s*/).find(Boolean) ?? "";
  const words = body.split(/[^a-z]+/).filter(Boolean).reverse();
  const preset = words.find((word) => word === "grey" || isPresetColor(word));
  if (preset) return preset === "grey" ? "gray" : preset;
  const word = words.find((entry) => Object.hasOwn(PAINT_WORDS, entry));
  return word ? PAINT_WORDS[word] ?? null : null;
}
