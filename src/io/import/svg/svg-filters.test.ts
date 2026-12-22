import { describe, expect, it } from "vitest";
import { RGBColor } from "../../../engine/color/rgb-color.ts";
import {
  applyColorMatrix,
  colorMatrix,
  filterEffects,
  type FilterEffect,
  type FilterPrimitive,
} from "./svg-filters.ts";

/** A primitive as an SVG has it; flood-opacity is read from the attributes. */
function fe(
  name: string,
  attributes: Record<string, string | number> = {},
  children: FilterPrimitive[] = [],
): FilterPrimitive {
  return {
    name: "fe" + name,
    children,
    attribute: (key) => String(attributes[key] ?? ""),
    flood: () => [new RGBColor([9, 8, 7]), Number(attributes["flood-opacity"] ?? 1)],
    linear: false,
  };
}

const alphaTo = (color: string, opacity: number) =>
  ["r", "g", "b"].map((c) => `0 0 0 0 ${c === color ? 1 : 0}`).join(" ") + ` 0 0 0 ${opacity} 0`;

function short(effects: FilterEffect[]): unknown[] {
  return effects.map((effect) =>
    "color" in effect
      ? { ...effect, color: effect.color && effect.color.toScreen(false).slice(0, 3) }
      : effect,
  );
}

describe("filterEffects (BUG-196)", () => {
  it("finds Figma's drop shadow, its color in a feColorMatrix", () => {
    const effects = filterEffects([
      fe("Flood", { "flood-opacity": 0, result: "Background" }),
      fe("ColorMatrix", { in: "SourceAlpha", values: alphaTo("", 127), result: "hardAlpha" }),
      fe("Offset", { dy: 4 }),
      fe("GaussianBlur", { stdDeviation: 6 }),
      fe("Composite", { in2: "hardAlpha", operator: "out" }),
      fe("ColorMatrix", { values: alphaTo("r", 0.25) }),
      fe("Blend", { in2: "Background", result: "shadow" }),
      fe("Blend", { in: "SourceGraphic", in2: "shadow" }),
    ]);
    expect(short(effects)).toEqual([
      { kind: "drop", dx: 0, dy: 4, deviation: 6, color: [255, 0, 0], opacity: 0.25 },
    ]);
  });

  it("finds Figma's inner shadow", () => {
    const effects = filterEffects([
      fe("Flood", { "flood-opacity": 0, result: "Background" }),
      fe("Blend", { in: "SourceGraphic", in2: "Background", result: "shape" }),
      fe("ColorMatrix", { in: "SourceAlpha", values: alphaTo("", 127), result: "hardAlpha" }),
      fe("Offset", { dx: 3 }),
      fe("GaussianBlur", { stdDeviation: 2 }),
      fe("Composite", { in2: "hardAlpha", operator: "arithmetic", k2: -1, k3: 1 }),
      fe("ColorMatrix", { values: alphaTo("b", 0.5) }),
      fe("Blend", { in2: "shape" }),
    ]);
    expect(short(effects)).toEqual([
      { kind: "inner", dx: 3, dy: 0, deviation: 2, color: [0, 0, 255], opacity: 0.5 },
    ]);
  });

  it("finds the inner shadow Gravit exports", () => {
    const effects = filterEffects([
      fe("Offset", { in: "SourceGraphic", dx: 4, dy: 5 }),
      fe("GaussianBlur", { stdDeviation: 2, result: "offsetBlur" }),
      fe("Composite", {
        in: "SourceGraphic",
        in2: "offsetBlur",
        operator: "out",
        result: "inverse",
      }),
      fe("Flood", { "flood-opacity": 0.5, result: "color" }),
      fe("Composite", { in: "color", in2: "inverse", operator: "in", result: "shadow" }),
      fe("Composite", { in: "shadow", in2: "SourceGraphic", operator: "over" }),
    ]);
    expect(short(effects)).toEqual([
      { kind: "inner", dx: 4, dy: 5, deviation: 2, color: [9, 8, 7], opacity: 0.5 },
    ]);
  });

  it("finds a shadow made with feMerge and a slope", () => {
    const effects = filterEffects([
      fe("GaussianBlur", { in: "SourceAlpha", stdDeviation: 3 }),
      fe("Offset", { dx: 1, dy: 2 }),
      fe("ComponentTransfer", {}, [fe("FuncA", { type: "linear", slope: 0.4 })]),
      fe("Merge", {}, [fe("MergeNode"), fe("MergeNode", { in: "SourceGraphic" })]),
    ]);
    expect(short(effects)).toEqual([
      { kind: "drop", dx: 1, dy: 2, deviation: 3, color: [0, 0, 0], opacity: 0.4 },
    ]);
  });

  it("tells a blur from a glow", () => {
    const blur = fe("GaussianBlur", { stdDeviation: 3 });
    expect(filterEffects([blur])).toEqual([{ kind: "blur", deviation: 3 }]);
    expect(
      filterEffects([
        blur,
        fe("Merge", {}, [fe("MergeNode"), fe("MergeNode", { in: "SourceGraphic" })]),
      ]),
    ).toEqual([{ kind: "drop", dx: 0, dy: 0, deviation: 3, color: null, opacity: 1 }]);
  });

  it("recolors a shadow in the element's own colors", () => {
    const matrix = "0.1 0 0 0 0 0 0.1 0 0 0 0 0 0.1 0 0 0 0 0 0.2 0";
    const [shadow] = filterEffects([
      fe("Offset", { in: "SourceGraphic", dx: 4 }),
      fe("ColorMatrix", { values: matrix }),
      fe("GaussianBlur", { stdDeviation: 8 }),
      fe("Blend", { in: "SourceGraphic" }),
    ]);
    expect(shadow).toMatchObject({ kind: "drop", dx: 4, deviation: 8, color: null });
    expect((shadow as { matrices: unknown[] }).matrices).toHaveLength(1);
  });

  it("leaves the element alone for what has no counterpart", () => {
    expect(filterEffects([fe("Turbulence")])).toEqual([]);
    expect(filterEffects([fe("Flood")])).toEqual([]);
  });
});

describe("applyColorMatrix", () => {
  it("takes the saturation out", () => {
    const [color, opacity] = applyColorMatrix(
      colorMatrix("saturate", "0"),
      false,
      new RGBColor([255, 0, 0]),
      0.5,
    );
    expect(color.toScreen(false).slice(0, 3)).toEqual([54, 54, 54]);
    expect(opacity).toBe(0.5);
  });
});
