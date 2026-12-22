// What an SVG filter does, in terms of Gravit's effects. The primitives are
// followed by how they are connected (in, in2, result), which tells a drop
// shadow, an inner shadow and a plain blur apart however a tool writes them.
// The old importer went by which primitives there were (BUGS-FIXED.md
// "BUG-196 Shadows from other tools are lost and inner shadows become drop
// shadows").
import { RGBColor } from "../../../engine/color/rgb-color.ts";
import { toLinear, toScreen } from "./svg-color.ts";

/** A filter primitive, as far as this file reads it. */
export interface FilterPrimitive {
  readonly name: string;
  readonly children: readonly FilterPrimitive[];
  /** The attribute, or "" without one. */
  attribute(name: string): string;
  /** flood-color with flood-opacity. */
  flood(): [RGBColor, number];
  /** Whether colors are computed in linear light (color-interpolation-filters). */
  readonly linear: boolean;
}

/** An effect for the element, in the units of the filter. */
export type FilterEffect =
  | { kind: "blur"; deviation: number }
  | {
      kind: "drop" | "inner";
      dx: number;
      dy: number;
      deviation: number;
      /** null is the element's own color. */
      color: RGBColor | null;
      opacity: number;
      /** What still happens to the element's own color. */
      matrices?: { matrix: ColorMatrix; linear: boolean }[];
    }
  | { kind: "overlay"; color: RGBColor; opacity: number }
  | { kind: "colors"; matrix: ColorMatrix; linear: boolean };

/** The 4 rows of 5 of a feColorMatrix. */
export type ColorMatrix = readonly number[];

/** One picture made from the element's shape, or a flood of the whole region. */
interface Layer {
  flood: boolean;
  /** The element's alpha only: black. */
  alpha: boolean;
  color: RGBColor | null;
  opacity: number;
  dx: number;
  dy: number;
  deviation: number;
  /** Everything but the shape. */
  inverse: boolean;
  /** Cut to the element. */
  clipped: boolean;
  matrices: { matrix: ColorMatrix; linear: boolean }[];
}

const SOURCE: Layer = {
  flood: false,
  alpha: false,
  color: null,
  opacity: 1,
  dx: 0,
  dy: 0,
  deviation: 0,
  inverse: false,
  clipped: false,
  matrices: [],
};

const isPlaced = (layer: Layer) => !layer.dx && !layer.dy && !layer.deviation;
/** The element itself, only recolored or blurred. */
const isElement = (layer: Layer) =>
  !layer.flood && !layer.alpha && !layer.color && !layer.inverse && !layer.dx && !layer.dy;
/** The element's outline where it is, whatever its colors. */
const isOutline = (layer: Layer): boolean => !layer.flood && !layer.inverse && isPlaced(layer);

function numbers(text: string): number[] {
  return (text.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi) ?? []).map(Number);
}

/** The matrix a feColorMatrix stands for. */
export function colorMatrix(type: string, values: string): ColorMatrix {
  const list = numbers(values);
  if ("saturate" === type) {
    const s = list[0] ?? 1;
    const row = (r: number, g: number, b: number) => [
      0.213 * (1 - s) + r * s,
      0.715 * (1 - s) + g * s,
      0.072 * (1 - s) + b * s,
      0,
      0,
    ];
    return [...row(1, 0, 0), ...row(0, 1, 0), ...row(0, 0, 1), 0, 0, 0, 1, 0];
  }
  if ("hueRotate" === type) {
    const angle = ((list[0] ?? 0) * Math.PI) / 180;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    // prettier-ignore
    return [
      0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928, 0, 0,
      0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283, 0, 0,
      0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072, 0, 0,
      0, 0, 0, 1, 0,
    ];
  }
  if ("luminanceToAlpha" === type) {
    return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.2125, 0.7154, 0.0721, 0, 0];
  }
  return 20 === list.length ? list : [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];
}

/** The color and its opacity after the matrix. */
export function applyColorMatrix(
  matrix: ColorMatrix,
  linear: boolean,
  color: RGBColor,
  opacity: number,
): [RGBColor, number] {
  const screen = (color.toScreen(false) as number[]).slice(0, 3).map((c) => c / 255);
  const input = [...(linear ? screen.map(toLinear) : screen), opacity, 1];
  const output = [0, 1, 2, 3].map((row) => {
    const sum = input.reduce((sum, c, i) => sum + c * (matrix[5 * row + i] as number), 0);
    return Math.min(1, Math.max(0, sum));
  });
  const channels = output.slice(0, 3).map((c) => Math.round(255 * (linear ? toScreen(c) : c)));
  return [new RGBColor(channels), output[3] as number];
}

/** How much of the alpha a feComponentTransfer keeps. */
function alphaFactor(primitive: FilterPrimitive): number {
  const alpha = primitive.children.find((child) => "feFuncA" === child.name);
  if (!alpha) return 1;
  if ("linear" === alpha.attribute("type")) {
    return Math.min(1, numbers(alpha.attribute("slope") || "1")[0] ?? 1);
  }
  if ("table" === alpha.attribute("type")) {
    const table = numbers(alpha.attribute("tableValues"));
    return table[table.length - 1] ?? 1;
  }
  return 1;
}

function recolored(layer: Layer, primitive: FilterPrimitive): Layer {
  const matrix = colorMatrix(primitive.attribute("type"), primitive.attribute("values"));
  const colorless = [0, 1, 2].every((row) =>
    [0, 1, 2, 3].every((column) => !matrix[5 * row + column]),
  );
  if (!layer.alpha && !layer.color && !colorless) {
    return {
      ...layer,
      matrices: [...layer.matrices, { matrix, linear: primitive.linear }],
    };
  }
  const [color, opacity] = applyColorMatrix(
    matrix,
    primitive.linear,
    layer.color ?? RGBColor.BLACK,
    layer.opacity,
  );
  return { ...layer, alpha: false, color, opacity };
}

/** `top` inside `shape`. */
function inside(top: Layer, shape: Layer): Layer | null {
  if (top.flood) {
    return { ...shape, alpha: false, color: top.color, opacity: top.opacity * shape.opacity };
  }
  if (isOutline(shape)) return { ...top, clipped: true };
  return isOutline(top) ? { ...shape, alpha: top.alpha, color: top.color } : null;
}

/** `top` where `shape` isn't. */
function outside(top: Layer, shape: Layer): Layer | null {
  // A shadow with the element cut out of it still shows below the element.
  if (isOutline(shape) && !top.flood) return top;
  if (shape.flood || shape.inverse) return null;
  if (!top.flood && !isOutline(top)) return null;
  return {
    ...shape,
    alpha: top.alpha,
    color: top.color,
    opacity: top.opacity,
    inverse: true,
    clipped: !top.flood,
  };
}

function composite(primitive: FilterPrimitive, top: Layer[], below: Layer[]): Layer[] {
  const pairs = (combine: (a: Layer, b: Layer) => Layer | null): Layer[] => {
    // One of each is all that tools write.
    const result =
      1 === top.length && below.length
        ? combine(top[0] as Layer, below[below.length - 1] as Layer)
        : null;
    return result ? [result] : [];
  };
  switch (primitive.attribute("operator")) {
    case "in":
      return pairs(inside);
    case "out":
      return pairs(outside);
    case "atop":
      return [...below, ...top.map((layer) => ({ ...layer, clipped: true }))];
    case "arithmetic": {
      const k = (name: string) => numbers(primitive.attribute(name))[0] ?? 0;
      if (-1 === k("k2") && 1 === k("k3")) {
        // The one below without this one: Figma's inner shadow.
        const [shape] = top;
        const [base] = below;
        return shape && base ? [outside(base, shape)].filter((l): l is Layer => !!l) : [];
      }
      if (k("k1") && !k("k2") && !k("k3")) return pairs(inside);
      return [
        ...below.map((layer) => ({ ...layer, opacity: layer.opacity * k("k3") })),
        ...top.map((layer) => ({ ...layer, opacity: layer.opacity * k("k2") })),
      ];
    }
    default:
      return [...below, ...top];
  }
}

/** The effects that come closest to the filter, from the first to apply. */
export function filterEffects(primitives: readonly FilterPrimitive[]): FilterEffect[] {
  const results = new Map<string, Layer[]>();
  let last: Layer[] = [SOURCE];
  const input = (name: string): Layer[] => {
    if (!name) return last;
    if ("SourceGraphic" === name) return [SOURCE];
    if ("SourceAlpha" === name) return [{ ...SOURCE, alpha: true }];
    if ("BackgroundImage" === name || "BackgroundAlpha" === name) return [];
    return results.get(name) ?? last;
  };
  const visible = (layers: Layer[]) => layers.filter((layer) => layer.opacity > 0);
  for (const primitive of primitives) {
    const read = (name: string) => numbers(primitive.attribute(name))[0] ?? 0;
    const source = input(primitive.attribute("in"));
    switch (primitive.name) {
      case "feGaussianBlur": {
        const deviation = read("stdDeviation");
        last = source.map((layer) => ({
          ...layer,
          deviation: Math.hypot(layer.deviation, deviation),
        }));
        break;
      }
      case "feOffset":
        last = source.map((layer) => ({
          ...layer,
          dx: layer.dx + read("dx"),
          dy: layer.dy + read("dy"),
        }));
        break;
      case "feFlood": {
        const [color, opacity] = primitive.flood();
        last = [{ ...SOURCE, flood: true, color, opacity }];
        break;
      }
      case "feColorMatrix":
        last = source.map((layer) => recolored(layer, primitive));
        break;
      case "feComponentTransfer": {
        const factor = alphaFactor(primitive);
        last = source.map((layer) => ({ ...layer, opacity: layer.opacity * factor }));
        break;
      }
      case "feComposite":
        last = composite(primitive, source, input(primitive.attribute("in2")));
        break;
      case "feBlend":
        last = [...visible(input(primitive.attribute("in2"))), ...visible(source)];
        break;
      case "feMerge":
        last = primitive.children.flatMap((node) => visible(input(node.attribute("in"))));
        break;
      case "feDropShadow": {
        const [color, opacity] = primitive.flood();
        const shadow = source.map((layer) => ({
          ...layer,
          alpha: false,
          color,
          opacity: layer.opacity * opacity,
          dx: layer.dx + read("dx"),
          dy: layer.dy + read("dy"),
          deviation: Math.hypot(layer.deviation, read("stdDeviation")),
          matrices: [],
        }));
        last = [...shadow, ...source];
        break;
      }
      case "feMorphology":
        last = source;
        break;
      default:
        // Noise, images and lights have no counterpart.
        last = [];
    }
    if (primitive.attribute("result")) results.set(primitive.attribute("result"), last);
  }
  return effectsOf(visible(last));
}

function effectsOf(layers: Layer[]): FilterEffect[] {
  const effects: FilterEffect[] = [];
  // The sharp one, when a blurred copy lies below it as a glow.
  const element =
    layers.find((layer) => isElement(layer) && !layer.deviation) ?? layers.find(isElement);
  for (const layer of layers) {
    if (layer === element) {
      if (layer.deviation) effects.push({ kind: "blur", deviation: layer.deviation });
      for (const entry of layer.matrices) effects.push({ kind: "colors", ...entry });
      continue;
    }
    // A flood of the whole region can't be shown.
    if (layer.flood || (isElement(layer) && !layer.deviation)) continue;
    const color = layer.alpha ? RGBColor.BLACK : layer.color;
    const { dx, dy, deviation, opacity } = layer;
    const own = !color && layer.matrices.length ? { matrices: layer.matrices } : {};
    if (layer.inverse) {
      if (layer.clipped) effects.push({ kind: "inner", dx, dy, deviation, color, opacity, ...own });
    } else if (isPlaced(layer)) {
      // Over the element, or in its place.
      if (color && (!element || layers.indexOf(layer) > layers.indexOf(element))) {
        effects.push({ kind: "overlay", color, opacity });
      }
    } else if (element) effects.push({ kind: "drop", dx, dy, deviation, color, opacity, ...own });
    else if (deviation) effects.push({ kind: "blur", deviation });
  }
  return effects;
}
