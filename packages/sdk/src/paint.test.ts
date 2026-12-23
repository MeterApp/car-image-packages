import { describe, expect, it } from "vitest";
import { paintColor } from "./paint.js";
import { isColor } from "./params.js";

describe("paintColor", () => {
  it.each([
    ["Race Red", "red"], ["Satin Silver Metallic", "silver"], ["Pearl White Multi-Coat", "white"], ["Soul Red Crystal", "red"],
    ["Obsidian Black", "black"], ["Digital Teal", "teal"], ["Estoril Blue", "blue"], ["Midnight Silver Metallic", "silver"],
    ["White Silver Metallic", "silver"], ["Magnetic Grey", "gray"], ["Obsidian", "black"], ["Red / Black roof", "red"], ["White with black roof", "white"],
  ])("reads %s as %s", (name, color) => {
    expect(paintColor(name)).toBe(color);
    expect(isColor(color)).toBe(true);
  });

  it("returns a color the API already reads as it is sent", () => {
    expect(paintColor(" Navy ")).toBe("navy");
    expect(paintColor("#1A2B3C")).toBe("1a2b3c");
  });

  it("does not guess when no word names a color", () => {
    for (const name of ["Nardo", "Mythos", "", "constructor", "A7W"]) expect(paintColor(name)).toBeNull();
  });
});
