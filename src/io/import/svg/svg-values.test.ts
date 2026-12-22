import { describe, expect, it } from "vitest";
import { Point } from "../../../engine/math/point.ts";
import { Transform } from "../../../engine/math/transform.ts";
import recorded from "./__fixtures__/svg-values.recorded.json" with { type: "json" };
import {
  aspectRatio,
  parseFont,
  SvgBounds,
  SvgPoint,
  SvgProperty,
  SvgTransform,
  ViewPort,
  type PropertyContext,
  type PropertyValue,
  type SceneContext,
} from "./svg-values.ts";

/** What the old recorder did: catch and keep only the error's class. */
function attempt(fn: () => unknown): unknown {
  try {
    return fn();
  } catch (error) {
    return "<" + (error as Error).name + ">";
  }
}

function context(): PropertyContext {
  const viewPort = new ViewPort();
  viewPort.SetCurrent(200, 100);
  return { ViewPort: viewPort, Definitions: {} };
}

describe("SvgTransform", () => {
  it("applies transform lists like the old importer (outputs recorded from the old app)", () => {
    recorded.inputs.TRANSFORMS.forEach((text, i) => {
      // matrix() and skews multiply on the other side now (BUG-080).
      if (/matrix|skew/i.test(text)) return;
      const result = attempt(() => {
        const scene: SceneContext = { transform: new Transform(1, 0, 0, 1, 3, 4) };
        new SvgTransform(context(), text).apply(scene);
        return scene.transform.getMatrix();
      });
      expect(result, text).toEqual(recorded.outputs.transforms[i]);
    });
  });

  it("applies matrix() on the same side as translate() (BUG-080)", () => {
    const scene: SceneContext = { transform: new Transform(2, 0, 0, 2, 0, 0) };
    new SvgTransform(context(), "matrix(1 0 0 1 10 0)").apply(scene);
    expect(scene.transform.getMatrix()).toEqual([2, 0, 0, 2, 20, 0]);
    const translated: SceneContext = { transform: new Transform(2, 0, 0, 2, 0, 0) };
    new SvgTransform(context(), "translate(10 0)").apply(translated);
    expect(translated.transform.getMatrix()).toEqual([2, 0, 0, 2, 20, 0]);
  });

  it("applies matrix() and skews in list order, the last one first (BUG-080)", () => {
    const map = (text: string, x: number, y: number) => {
      const scene: SceneContext = { transform: new Transform() };
      new SvgTransform(context(), text).apply(scene);
      const point = scene.transform.mapPoint(new Point(x, y));
      return [point.getX(), point.getY()];
    };
    // As in SVG: translate(scale(p)) and scale(translate(p)).
    expect(map("translate(10 5) matrix(2 0 0 3 0 0)", 1, 1)).toEqual([12, 8]);
    expect(map("matrix(2 0 0 3 0 0) translate(10 5)", 1, 1)).toEqual([22, 18]);
    const [x, y] = map("skewX(45) translate(0 10)", 0, 0);
    expect(x).toBeCloseTo(10, 12);
    expect(y).toBeCloseTo(10, 12);
  });
});

describe("aspectRatio", () => {
  it("fits view boxes like the old importer (outputs recorded from the old app)", () => {
    (recorded.inputs.ASPECTS as unknown[][]).forEach((a, i) => {
      // Offsets ignored the scales around them (BUG-185); without any the
      // old matrix still holds.
      const scene: SceneContext = { transform: new Transform(2, 0, 0, 2, 1, 1) };
      aspectRatio(
        context(),
        scene,
        a[0] as string,
        a[1] as number,
        a[2] as number,
        a[3] as number,
        a[4] as number,
        a[5] as number | null | undefined,
        a[6] as number | null | undefined,
        (a[7] ?? "") as PropertyValue,
        (a[8] ?? "") as PropertyValue,
      );
      const old = recorded.outputs.aspects[i] as number[];
      const matrix = scene.transform.getMatrix();
      expect(matrix.slice(0, 4), JSON.stringify(a)).toEqual(old.slice(0, 4));
      if (1 === old[4] && 1 === old[5]) expect(matrix, JSON.stringify(a)).toEqual(old);
    });
  });

  it("maps the viewBox into a view port inside a scaled context (BUG-185)", () => {
    const fit = (align: string) => {
      const scene: SceneContext = { transform: new Transform(2, 0, 0, 2, 1, 1) };
      // viewBox="10 20 50 50" in a 300 x 100 view port.
      aspectRatio(context(), scene, align, 300, 50, 100, 50, 10, 20, "", "");
      const corner = (x: number, y: number) => {
        const point = scene.transform.mapPoint(new Point(x, y));
        return [point.getX(), point.getY()];
      };
      return [corner(10, 20), corner(60, 70)];
    };
    // 100 x 100 in the middle, at the left and stretched, then doubled and moved by 1.
    expect(fit("")).toEqual([
      [201, 1],
      [401, 201],
    ]);
    expect(fit("xMinYMin")).toEqual([
      [1, 1],
      [201, 201],
    ]);
    expect(fit("none")).toEqual([
      [1, 1],
      [601, 201],
    ]);
  });
});

describe("parseFont", () => {
  it("splits font shorthands like canvg's svg.Font.Parse", () => {
    recorded.inputs.FONTS.forEach((text, i) => {
      expect({ ...parseFont(text) }, text).toEqual(recorded.outputs.fonts[i]);
    });
  });
});

describe("SvgProperty", () => {
  it("converts lengths at 72 DPI against the view port (outputs recorded from the old app)", () => {
    (recorded.inputs.LENGTHS as unknown[][]).forEach((l, i) => {
      const result = attempt(() => {
        const property = new SvgProperty(context(), "x", l[0] as PropertyValue);
        return [
          property.toPixels(l[1] as string | undefined, l[2] as boolean | undefined),
          property.numValue(),
          property.getUnits(),
          property.hasValue(),
        ];
      });
      // The old app threw for em and ex (BUG-079); without an element
      // they are now relative to 16px.
      const old = recorded.outputs.lengths[i];
      const expected =
        "1em" === l[0] ? [16, 1, "em", true] : "1ex" === l[0] ? [8, 1, "ex", true] : old;
      // JSON turned the recorded NaN into null.
      expect(JSON.parse(JSON.stringify(result)), JSON.stringify(l)).toEqual(expected);
    });
  });

  it("finds definitions by url(#id) or plain id", () => {
    const target = { name: "target" };
    const ctx = { ...context(), Definitions: { a: target } as Record<string, unknown> };
    expect(new SvgProperty(ctx, "fill", "url(#a)").getDefinition()).toBe(target);
    expect(new SvgProperty(ctx, "fill", "url('#a')").getDefinition()).toBe(target);
    expect(new SvgProperty(ctx, "fill", "a").getDefinition()).toBe(target);
    expect(new SvgProperty(ctx, "fill", "url(#b)").getDefinition()).toBeUndefined();
  });

  it("puts stop-opacity into the color as rgba", () => {
    const color = new SvgProperty(context(), "stop-color", "#ff0");
    const opacity = new SvgProperty(context(), "stop-opacity", "0.5");
    expect(color.addOpacity(opacity).value).toBe("rgba(255, 255, 0, 0.5)");
    expect(color.addOpacity(new SvgProperty(context(), "o", "")).value).toBe("#ff0");
  });
});

describe("SvgBounds", () => {
  it("moves the bottom edge to the y of a lower point (BUG-078)", () => {
    const bounds = new SvgBounds();
    bounds.expand(new SvgPoint(5, 10));
    bounds.expand(new SvgPoint(2, 40));
    expect([bounds.x(), bounds.y(), bounds.width(), bounds.height()]).toEqual([2, 10, 3, 30]);
  });
});
