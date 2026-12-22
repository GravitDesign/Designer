// SVG imports with texts, run in Node with the app's Open Sans as the
// only font and a font provider that answers every query with it.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installFakeCanvas } from "../../../engine/paint/testing/fake-canvas.ts";
import { FontManager } from "../../../engine/text/fonts/font-manager.ts";
import { OpenTypeFont } from "../../../engine/text/fonts/open-type-font.ts";
import { Node } from "../../../engine/scene/node.ts";
import { SVGImport } from "./svg-import.ts";
import type { FontAnswerCallback, FontQuery, SvgDomNode } from "./svg-parser.ts";

const here = dirname(fileURLToPath(import.meta.url));
let fontManager: FontManager;
let uninstall: () => void;

beforeAll(() => {
  uninstall = installFakeCanvas();
  const bytes = readFileSync(resolve(here, "../../../../assets/font/OpenSans-Regular.ttf"));
  const buffer = new ArrayBuffer(bytes.length);
  new Uint8Array(buffer).set(bytes);
  fontManager = new FontManager();
  const font = OpenTypeFont.create("Open Sans", "N", 400, buffer) as OpenTypeFont;
  fontManager._fonts.push(font);
  fontManager.setDefaultFont(font);
});

afterAll(() => uninstall());

/** A minimal XML DOM node, the parts the parser reads. */
function el(
  name: string,
  attrs: Record<string, string> = {},
  children: SvgDomNode[] = [],
): SvgDomNode {
  return {
    nodeType: 1,
    nodeName: name,
    nodeValue: null,
    attributes: Object.entries(attrs).map(([nodeName, value]) => ({ nodeName, value })),
    childNodes: children,
    textContent: children.map((c) => c.textContent ?? "").join(""),
    cloneNode: () =>
      el(
        name,
        attrs,
        children.map((c) => c.cloneNode(true)),
      ),
  };
}

function text(value: string): SvgDomNode {
  return {
    nodeType: 3,
    nodeName: "#text",
    nodeValue: value,
    childNodes: [],
    textContent: value,
    cloneNode: () => text(value),
  };
}

interface Blob {
  "@": string;
  ct?: string | { text: string }[];
  trf?: number[];
  $?: Blob[];
  _layers?: { $: { "@": string; _pt?: string }[] };
}

/** Imports the tree; resolves with the callback's error and the serialized node. */
function importTree(root: SvgDomNode): Promise<{ error: unknown; node: Blob | null }> {
  const fontProvider = {
    queryFirst(_query: FontQuery, done: FontAnswerCallback) {
      done({ family: "Open Sans", weight: 400, style: "N" });
    },
  };
  return new Promise((resolvePromise) => {
    SVGImport.import(
      { documentElement: root } as unknown as Document,
      { fontProvider },
      fontManager,
      (error, node) =>
        resolvePromise({
          error,
          node: node ? (JSON.parse(Node.serialize(node as never) as string) as Blob) : null,
        }),
    );
  });
}

/** The texts of a serialized node, depth first. */
function texts(node: Blob | null): Blob[] {
  if (!node) return [];
  if (node["@"] === "text") return [node];
  return (node.$ ?? []).flatMap(texts);
}

/** The words of a serialized text, which has them as they are or in runs. */
const wordsOf = (blob: Blob | undefined) =>
  typeof blob?.ct === "string" ? blob.ct : blob?.ct?.map((run) => run.text).join("");

const fill = (blob: Blob) => blob._layers?.$.find((l) => l["@"] === "fillPaintLayer")?._pt;

describe("BUG-074: text children with mixed content", () => {
  it("gives each text the position and style of its own tspan", async () => {
    const result = await importTree(
      el("svg", { width: "200", height: "100" }, [
        el("text", { x: "10", y: "20", "font-family": "Open Sans", "font-size": "16" }, [
          text("A"),
          el("tref"),
          el("tspan", { x: "50", y: "60", fill: "#f00" }, [text("B")]),
        ]),
      ]),
    );
    expect(result.error).toBeNull();
    const [a, b] = texts(result.node);
    expect(wordsOf(a)).toBe("A");
    expect(fill(a as Blob)).toBe("C#[0,0,0]");
    expect(wordsOf(b)).toBe("B");
    expect(fill(b as Blob)).toBe("C#[255,0,0]");
    expect(b?.trf?.[4]).toBe(50);
  });

  it("keeps the child after a textPath and makes one text per textPath span", async () => {
    const result = await importTree(
      el("svg", { width: "200", height: "100" }, [
        el("defs", {}, [el("path", { id: "p", d: "M0 50 L200 50" })]),
        el("text", { "font-family": "Open Sans", "font-size": "16" }, [
          el("textPath", { "xlink:href": "#p" }, [text("On path")]),
          el("tspan", { x: "20", y: "90", fill: "#f00" }, [text("After")]),
        ]),
      ]),
    );
    expect(result.error).toBeNull();
    const found = texts(result.node);
    expect(found.map((t) => wordsOf(t))).toEqual(["On path", "After"]);
    expect(fill(found[1] as Blob)).toBe("C#[255,0,0]");
  });
});

describe("BUG-076: a <use> of a <text>", () => {
  it("imports the referenced text, moved by the use", async () => {
    const font = { "font-family": "Open Sans", "font-size": "12" };
    const used = await importTree(
      el("svg", { width: "200", height: "100" }, [
        el("rect", { width: "1", height: "1" }),
        el("defs", {}, [el("text", { id: "t", ...font }, [text("Referenced")])]),
        el("use", { "xlink:href": "#t", x: "10", y: "50" }),
      ]),
    );
    const direct = await importTree(
      el("svg", { width: "200", height: "100" }, [
        el("rect", { width: "1", height: "1" }),
        el("text", { x: "10", y: "50", ...font }, [text("Referenced")]),
      ]),
    );
    expect(used.error).toBeNull();
    const [found] = texts(used.node);
    const [expected] = texts(direct.node);
    expect(wordsOf(found)).toBe("Referenced");
    expect(found?.trf).toEqual(expected?.trf);
  });
});

describe("BUG-197: text in several parts", () => {
  const font = { "font-family": "Open Sans", "font-size": "20" };
  const importText = async (...children: SvgDomNode[]) => {
    const { error, node } = await importTree(
      el("svg", { width: "300", height: "100" }, [
        el("rect", { width: "1", height: "1" }),
        ...children,
      ]),
    );
    expect(error).toBeNull();
    return node;
  };
  const words = (node: Blob | null) => texts(node).map((t) => wordsOf(t));
  const left = (node: Blob | null) => texts(node).map((t) => t.trf?.[4] ?? 0);

  it("goes on where the part before ends, with one space between words", async () => {
    const node = await importText(
      el("text", { x: "10", y: "50", ...font }, [
        text("\n  Plain "),
        el("tspan", { fill: "#f00" }, [text(" red")]),
        text(" end\n"),
      ]),
    );
    expect(words(node)).toEqual(["Plain ", "red", " end"]);
    const [first, second, third] = left(node) as [number, number, number];
    expect(first).toBeCloseTo(10);
    expect(second).toBeGreaterThan(first + 40);
    expect(third).toBeGreaterThan(second + 20);
  });

  it("fits a gradient to the box of the text", async () => {
    const node = await importText(
      el("linearGradient", { id: "g", gradientUnits: "userSpaceOnUse", x1: "10", x2: "110" }, [
        el("stop", { "stop-color": "#f00" }),
        el("stop", { offset: "1", "stop-color": "#00f" }),
      ]),
      el("text", { x: "10", y: "50", fill: "url(#g)", ...font }, [text("Gradient")]),
    );
    const gradient = JSON.parse((fill(texts(node)[0] as Blob) as string).slice(2)) as {
      fx: number;
      s?: number;
    };
    // It starts at the left edge and is longer than the word.
    expect(gradient.fx).toBeCloseTo(0, 1);
    expect(gradient.s ?? 1).toBeGreaterThan(1);
    expect(gradient.s ?? 1).toBeLessThan(2);
  });

  it("puts a text on a path that is only in <defs>", async () => {
    const node = await importText(
      el("defs", {}, [el("path", { id: "p", d: "M0 50 L200 50", stroke: "#000" })]),
      el("text", font, [el("textPath", { href: "#p" }, [text("On path")])]),
    );
    const json = JSON.stringify(node);
    expect(json).toContain('"name":"p"');
    expect(json).toContain('"atPath"');
  });

  it("anchors the whole line and starts a new one at an x", async () => {
    const node = await importText(
      el("text", { x: "150", y: "50", "text-anchor": "end", ...font }, [
        el("tspan", {}, [text("ab")]),
        el("tspan", {}, [text("cd")]),
        el("tspan", { x: "20", dy: "24", "text-anchor": "start" }, [text("next")]),
      ]),
    );
    const [ab, cd, next] = left(node) as [number, number, number];
    const single = left(
      await importText(
        el("text", { x: "150", y: "50", "text-anchor": "end", ...font }, [text("cd")]),
      ),
    )[0] as number;
    expect(ab).toBeLessThan(cd);
    expect(cd).toBeCloseTo(single);
    expect(next).toBeCloseTo(20);
    const y = texts(node).map((t) => t.trf?.[5] as number);
    expect((y[2] as number) - (y[0] as number)).toBeCloseTo(24);
  });

  it("masks an element by the text in its clip path (BUG-198)", async () => {
    const node = await importText(
      el("clipPath", { id: "c" }, [el("text", { x: "5", y: "30", ...font }, [text("Clip")])]),
      el("rect", { width: "99", height: "50", "clip-path": "url(#c)" }),
    );
    expect(words(node)).toEqual(["Clip"]);
    expect(JSON.stringify(node)).toContain('"_sbl":"m"');
  });
});
