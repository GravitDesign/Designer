// CSS colors of an SVG, on top of the engine's parser, which only knows the
// forms with commas and #rgb, #rrggbb.
import { RGBColor } from "../../../engine/color/rgb-color.ts";

const byte = (value: number) => Math.round(Math.min(255, Math.max(0, value)));
const unit = (value: number) => Math.min(1, Math.max(0, value));

/** Between screen values and linear light, 0 to 1. */
export const toLinear = (c: number) =>
  c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
export const toScreen = (c: number) =>
  c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;

/** Display P3 channels as the nearest sRGB ones. */
function fromDisplayP3(channels: number[]): number[] {
  const [r, g, b] = channels.map(toLinear) as [number, number, number];
  return [
    1.2249 * r - 0.2247 * g,
    -0.042 * r + 1.0419 * g,
    -0.0197 * r - 0.0786 * g + 1.0979 * b,
  ].map((channel) => toScreen(unit(channel)));
}

/** A number, or a percentage as a fraction of `whole`; "none" is 0. */
function component(text: string, whole: number): number {
  if ("none" === text) return 0;
  const value = parseFloat(text);
  return text.endsWith("%") ? (value / 100) * whole : value;
}

/** An angle in degrees. */
function hue(text: string): number {
  const value = component(text, 360);
  if (text.endsWith("grad")) return value * 0.9;
  if (text.endsWith("rad")) return (value * 180) / Math.PI;
  return text.endsWith("turn") ? value * 360 : value;
}

/**
 * [color, alpha] of a CSS color, or null for one that isn't valid
 * (BUGS-FIXED.md "BUG-188 CSS colors without commas, with alpha digits or a
 * gradient before them are wrong").
 */
export function parseSvgColor(text: string): [RGBColor, number] | null {
  const css = text.trim().toLowerCase();
  if ("rebeccapurple" === css) return [new RGBColor([102, 51, 153]), 1];
  const hex = /^#(?:([\da-f]{3})([\da-f])|([\da-f]{6})([\da-f]{2}))$/.exec(css);
  if (hex) {
    const color = RGBColor.parseCSSColor("#" + (hex[1] ?? hex[3])) as number[];
    const alpha = hex[2] ? hex[2] + hex[2] : (hex[4] as string);
    return [new RGBColor(color.slice(0, 3)), parseInt(alpha, 16) / 255];
  }
  const call = /^([a-z]+)\(\s*([^()]*?)\s*\)$/.exec(css);
  if (call) {
    const name = call[1] as string;
    const parts = (call[2] as string).split(/\s*[,/]\s*|\s+/);
    const space = "color" === name ? parts.shift() : "srgb";
    if ("srgb" !== space && "display-p3" !== space) return null;
    if (parts.length < 3 || parts.length > 4 || !/^(rgba?|hsla?|color)$/.test(name)) return null;
    const alpha = parts[3] ? unit(component(parts[3], 1)) : 1;
    const [first, second, third] = parts as [string, string, string];
    if (parts.some((part) => Number.isNaN(component(part, 1)))) return null;
    if (name.startsWith("hsl")) {
      const hsl = `hsl(${hue(first)},${component(second, 100)}%,${component(third, 100)}%)`;
      const color = RGBColor.parseCSSColor(hsl) as number[] | null;
      return color ? [new RGBColor(color.slice(0, 3)), alpha] : null;
    }
    const whole = "color" === name ? 1 : 255;
    const channels = [first, second, third].map((part) => component(part, whole) / whole);
    const screen = "srgb" === space ? channels : fromDisplayP3(channels.map(unit));
    return [new RGBColor(screen.map((channel) => byte(255 * channel))), alpha];
  }
  const parsed = RGBColor.parseCSSColor(css);
  return parsed ? [new RGBColor(parsed.slice(0, 3)), unit(parsed[3] as number)] : null;
}
