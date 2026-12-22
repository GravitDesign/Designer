// Old: chunk.vendor.js module 1391 (the canvg 1.x fork behind GSVGImport).
//
// canvg parsed an SVG DOM into its own element objects and drew them on a
// canvas. Gravit's fork kept the parsing and added `toScene`: every
// element builds Gravit scene nodes (groups, rectangles, paths, texts,
// images) with fills, borders, effects, clip paths and masks. The canvas
// drawing that was left behind (render, setContext, markers, the
// clipPath and feColorMatrix canvas code) can't run any more and is not
// ported; where the scene building still calls into it the port throws
// the TypeError the old code threw.
//
// The element classes keep canvg's names (svg.Element.rect -> SvgRect)
// and its quirks; QUESTIONS.md lists them under "SVG import".
import { RGBColor } from "../../../engine/color/rgb-color.ts";
import type { Event } from "../../../engine/core/event.ts";
import { decompressString, each, find } from "../../../engine/core/util.ts";
import { VertexPolyBoolean } from "../../../engine/geometry/boolean/vertex-poly-boolean.ts";
import { PathUtil } from "../../../engine/geometry/path-util.ts";
import { Vertex } from "../../../engine/geometry/vertex.ts";
import { VertexOffsetter } from "../../../engine/geometry/vertex-offsetter.ts";
import { VertexTransformer } from "../../../engine/geometry/vertex-transformer.ts";
import { VertexContainer } from "../../../engine/geometry/vertex-container.ts";
import { VertexSource, type VertexReader } from "../../../engine/geometry/vertex-source.ts";
import { Point } from "../../../engine/math/point.ts";
import { Rect } from "../../../engine/math/rect.ts";
import { Transform } from "../../../engine/math/transform.ts";
import { PaintCanvas } from "../../../engine/paint/paint-canvas.ts";
import { Block } from "../../../engine/scene/block.ts";
import { CompoundPath } from "../../../engine/scene/compound-path.ts";
import { CompoundShape } from "../../../engine/scene/compound-shape.ts";
import { Transform as ElementTransform } from "../../../engine/scene/element-transform.ts";
import { Ellipse } from "../../../engine/scene/ellipse.ts";
import { Group } from "../../../engine/scene/group.ts";
import { Image } from "../../../engine/scene/image.ts";
import { Node } from "../../../engine/scene/node.ts";
import { Properties } from "../../../engine/scene/node-properties.ts";
import { Page } from "../../../engine/scene/page.ts";
import { Path } from "../../../engine/scene/path.ts";
import { PathBase } from "../../../engine/scene/path-base.ts";
import { Rectangle } from "../../../engine/scene/rectangle.ts";
import { Workspace } from "../../../engine/scene/workspace.ts";
import { BlurEffect } from "../../../engine/style/effects/blur-effect.ts";
import { DropShadowEffect } from "../../../engine/style/effects/drop-shadow-effect.ts";
import { InnerShadowEffect } from "../../../engine/style/effects/inner-shadow-effect.ts";
import { OverlayEffect } from "../../../engine/style/effects/overlay-effect.ts";
import { Gradient } from "../../../engine/style/gradient.ts";
import { LinearGradient } from "../../../engine/style/linear-gradient.ts";
import { RadialGradient } from "../../../engine/style/radial-gradient.ts";
import { Stylable } from "../../../engine/style/stylable.ts";
import { TexturePattern } from "../../../engine/style/texture-pattern.ts";
import { Font } from "../../../engine/text/fonts/font.ts";
import { FontManager } from "../../../engine/text/fonts/font-manager.ts";
import { openTypeMeasure } from "../../../engine/text/gtl/measure.ts";
import { TLCore } from "../../../engine/text/gtl/tl-core.ts";
import { Text } from "../../../engine/text/text.ts";
import { TLPathTextTransformer } from "../../../engine/text/tl-path-text-transformer.ts";
import { SvgRenderContext } from "../../export/svg/svg-images.ts";
import { SvgUtil } from "../../export/svg/svg-util.ts";
import { arcToBezier } from "./helpers.ts";
import {
  CssRules,
  parseDeclarations,
  parseStyleSheet,
  type CssDeclaration,
  type CssElement,
} from "./svg-css.ts";
import { applyColorMatrix, filterEffects, type FilterPrimitive } from "./svg-filters.ts";
import {
  aspectRatio,
  compressSpaces,
  createPath,
  getColor,
  SvgBounds,
  SvgPoint,
  SvgProperty,
  SvgTransform,
  toNumberArray,
  trim,
  ViewPort,
  type FillStyle,
  type PropertyValue,
  type SceneContext,
} from "./svg-values.ts";

/** The part of a DOM node the parser reads (an XML DOM from DOMParser). */
export interface SvgDomNode {
  nodeType: number;
  nodeName: string;
  nodeValue: string | null;
  attributes?: ArrayLike<{ nodeName: string; value: string }>;
  childNodes: ArrayLike<SvgDomNode>;
  textContent?: string | null;
  /** Old IE's text of a node; canvg still asked for it. */
  text?: string;
  cloneNode(deep: boolean): SvgDomNode;
}

/**
 * A scene node as the importer handles it. The old code called whatever
 * the node at hand had (after a hasMixin or instanceof check, or not), so
 * the importer works on this loose view of the engine classes; a method a
 * node doesn't have throws a TypeError, as before.
 */
export interface ImportNode {
  getParent(): ImportNode | null;
  appendChild(child: ImportNode): void;
  removeChild(child: ImportNode): void;
  getFirstChild(): ImportNode | null;
  getLastChild(): ImportNode | null;
  getNext(): ImportNode | null;
  getChildren(): ImportNode[];
  hasMixin(mixin: unknown): boolean;
  getProperty(name: string, custom?: boolean): unknown;
  setProperty(name: string, value: unknown, custom?: boolean): void;
  setProperties(names: string[], values: unknown[]): void;
  acceptChildren(visitor: (node: ImportNode) => unknown): void;
  querySingle(selector: string): ImportNode | null;
  getTransform(): Transform | null;
  setTransform(transform: Transform | null): void;
  transform(transform: Transform, force?: boolean): void;
  setBounds(x: number, y: number, width: number, height: number): void;
  getGeometryBBox(): Rect | null;
  getPaintLayers(): ImportPaintLayers | null;
  getEffects(): ImportNode | null;
  getStylePropertySets(): unknown[];
  getPaths(): ImportNode;
  getAnchorPoints(): ImportNode;
  validateInsertion(parent: unknown, reference?: unknown): boolean;
  assignFrom(other: ImportNode): void;
  rewindVertices(index: number): boolean;
  readVertex(vertex: Vertex): boolean;
  beginUpdate(): void;
  endUpdate(): void;
  getReferenceId(): string;
}

/** The paint layers list of a stylable node. */
export interface ImportPaintLayers extends ImportNode {
  getFillLayers(): ImportNode[];
  getBorderLayers(): ImportNode[];
  clearLayers(): void;
}

/** Any engine node or effect, seen as an ImportNode. */
export function importNode(node: object): ImportNode {
  return node as unknown as ImportNode;
}

/** What createSceneNode returns: a node, the texts of a <text>, or nothing. */
export type CreatedNode = ImportNode | ImportNode[] | null;

/** What toScene returns: a node, the texts of a <text>, or nothing. */
export type SceneResult = ImportNode | ImportNode[] | null | undefined;

/** The font provider of the import options (the app's font library search). */
export interface FontProvider {
  /** The callback's first argument is the answer; any further ones are passed on too. */
  queryFirst(query: FontQuery, callback: FontAnswerCallback): void;
}

/** What waits for a font provider answer. */
export type FontAnswerCallback = (result: FontAnswer | null, ...more: unknown[]) => void;

/** What the importer asks the font provider (an object whose prototype holds the fields). */
export interface FontQuery {
  text: Text;
  fontFamily: string;
  fontWeight: number;
  fontStyle: string;
  node: SvgTextElementBase;
}

/** A font provider's answer. */
export interface FontAnswer {
  family: string;
  weight: number;
  style: string;
}

export interface SvgParserOptions {
  fontProvider?: FontProvider;
  /** 1 logs the elements canvg doesn't know. */
  log?: number | boolean;
  [option: string]: unknown;
}

/** canvg's key of a font: "family_style_weight" (objects and undefined as strings). */
function fontKey(a: unknown, b?: unknown, c?: unknown): string {
  return String(a) + "_" + String(b) + "_" + String(c);
}

/**
 * svg.fontProvider: queues the queries to the options' font provider by
 * family, style and weight and answers every waiting query of the same
 * font with the first answer. The old code built the key from the query
 * object itself, so every query waited for the first one and got its
 * answer (BUGS-FIXED.md "BUG-072 Font queries are keyed "[object
 * Object]", so families get each other's answer").
 */
class FontProviderQueue {
  fontsToResolve = 0;
  fontCallbackMap = new Map<string, FontAnswerCallback[]>();

  constructor(
    readonly parser: SvgParser,
    readonly fontProvider: FontProvider | undefined,
  ) {}

  queryFirst(query: FontQuery, callback: FontAnswerCallback): void {
    if (0 == this.fontsToResolve) this.parser.beginJob();
    const key = fontKey(query.fontFamily, query.fontStyle, query.fontWeight);
    let callbacks = this.fontCallbackMap.get(key);
    if (!callbacks) {
      this.fontsToResolve++;
      callbacks = [];
      this.fontCallbackMap.set(key, callbacks);
    }
    callbacks.push(callback);
    if (1 === callbacks.length) {
      // No provider in the options throws here, as before.
      // Every waiting query gets all the arguments the provider answered
      // with (the old code applied `arguments`).
      // The job ends with the last answer even when a waiting query asks
      // again (a fallback family), since that query begins a job of its
      // own (BUGS-FIXED.md "BUG-071 SVG import never finishes when a font
      // is asked for after another resolved").
      (this.fontProvider as FontProvider).queryFirst(query, (...answer) => {
        const last = --this.fontsToResolve === 0;
        const waiting = this.fontCallbackMap.get(key);
        this.fontCallbackMap.delete(key);
        try {
          if (waiting) waiting.forEach((fn) => fn(...answer));
        } finally {
          if (last) this.parser.endJob();
        }
      });
    }
  }
}

/**
 * The parser state of one import (canvg's `svg` object): the options,
 * the font manager, the pending jobs (font lookups and loads) the import
 * callback waits for, the elements by id, the CSS rules, the texts on a
 * path by the id of their path, and the view port stack.
 */
export class SvgParser {
  readonly opts: SvgParserOptions;
  jobs = 0;
  jobCallback: (() => void) | null = null;
  readonly fontManager: FontManager;
  readonly fontProvider: FontProviderQueue;
  // Without a prototype, so ids and selectors named like Object.prototype
  // members ("__proto__", "constructor", "toString") are ordinary keys.
  // The old plain objects let a "__proto__" rule write onto
  // Object.prototype and a use of "#toString" find a function
  // (BUGS-FIXED.md "BUG-081 CSS rules and ids named like Object.prototype
  // members fail the import").
  Definitions: Record<string, SvgElementBase> = Object.create(null) as Record<
    string,
    SvgElementBase
  >;
  /** The CSS rules of every <style>. */
  readonly rules = new CssRules();
  private readonly styleNodes = new Set<unknown>();
  /** The elements whose children are being built, the innermost last. */
  readonly building: SvgElementBase[] = [];
  /** The elements <use> is copying right now, so one can't contain itself. */
  readonly openUses: SvgElementBase[] = [];
  /** The element whose markers are being built, for context-fill and context-stroke. */
  markedElement: SvgElementBase | null = null;
  Images: SvgImage[] = [];
  References: Record<string, Text[]> = Object.create(null) as Record<string, Text[]>;
  FontsToResolve = new Map<string, ((font: Font) => void)[]>();
  ViewPort = new ViewPort();
  _hasFontListener = false;
  readonly EmptyProperty: SvgProperty;

  constructor(options: SvgParserOptions, fontManager: FontManager) {
    this.opts = options;
    this.fontManager = fontManager;
    this.fontProvider = new FontProviderQueue(this, options.fontProvider);
    if (fontManager) {
      try {
        new TLCore().initialize(0, 0, fontManager);
      } catch {
        console.log("WARN: Could not load GTLCore");
      }
    }
    this.EmptyProperty = new SvgProperty(this, "EMPTY", "");
  }

  /** Reads every <style> below the node, so rules also reach the elements before them. */
  collectStyles(node: SvgDomNode): void {
    if (1 !== node.nodeType) return;
    if ("style" === localName(node)) this.addStyleSheet(node);
    else
      for (let i = 0; i < node.childNodes.length; i++)
        this.collectStyles(node.childNodes[i] as SvgDomNode);
  }

  /** Adds the rules of a <style> once, and loads its SVG fonts synchronously. */
  addStyleSheet(node: SvgDomNode): void {
    if (this.styleNodes.has(node)) return;
    this.styleNodes.add(node);
    let css = "";
    for (let i = 0; i < node.childNodes.length; i++) {
      css += (node.childNodes[i] as SvgDomNode).nodeValue ?? "";
    }
    const sheet = parseStyleSheet(css);
    this.rules.add(sheet.rules);
    for (const face of sheet.fontFaces) {
      const family = (face.get("font-family") ?? "").replace(/["']/g, "");
      for (const source of (face.get("src") ?? "").split(",")) {
        const url = /url\(\s*["']?([^"')]+)["']?\s*\)\s*format\(\s*["']?svg["']?\s*\)/.exec(source);
        if (!url) continue;
        const fonts = this.parseXml(this.ajax(url[1] as string)).getElementsByTagName("font");
        for (let i = 0; i < fonts.length; i++) {
          this.Definitions[family] = this.CreateElement(fonts[i] as unknown as SvgDomNode);
        }
      }
    }
  }

  log(message: string): void {
    if (1 == this.opts.log && "undefined" != typeof console) console.log(message);
  }

  /** Calls back now, or once the last job ends. */
  waitFor(callback: () => void): void {
    if (this.hasJobs()) this.jobCallback = callback;
    else callback();
  }

  beginJob(): void {
    this.jobs++;
  }

  endJob(): void {
    this.jobs--;
    if (!this.jobs && this.jobCallback) this.jobCallback();
  }

  hasJobs(): boolean {
    return !!this.jobs;
  }

  property(name: string, value: PropertyValue): SvgProperty {
    return new SvgProperty(this, name, value);
  }

  addReference(id: string, text: Text): void {
    if (!this.References[id]) this.References[id] = [];
    (this.References[id] as Text[]).push(text);
  }

  isReferenced(node: unknown): boolean {
    const ids = Object.keys(this.References);
    for (const id of ids) {
      if (-1 !== (this.References[id] as unknown[]).indexOf(node)) return true;
    }
    return false;
  }

  /**
   * Calls back once the font manager reports the font available (with
   * it) or unavailable (with the default font). The listeners go on with
   * the first font and come off when none is left, and go on again for a
   * font asked for after that (BUGS-FIXED.md "BUG-071 SVG import never
   * finishes when a font is asked for after another resolved").
   */
  addFontToResolve(font: Font, callback: (font: Font) => void): void {
    if (!this._hasFontListener) {
      this.beginJob();
      this._hasFontListener = true;
      this.fontManager.addEventListener(
        FontManager.FontAvailableEvent,
        this._fontAvailableEvent,
        this,
      );
      this.fontManager.addEventListener(
        FontManager.FontUnavailableEvent,
        this._fontUnavailableEvent,
        this,
      );
    }
    const key = fontKey(font.getFamily(), font.getStyle(), font.getWeight());
    let callbacks = this.FontsToResolve.get(key);
    if (!callbacks) {
      callbacks = [];
      this.FontsToResolve.set(key, callbacks);
    }
    callbacks.push(callback);
  }

  _fontUnavailableEvent(event: Event & { font: Font }): void {
    this._resolvedFont(event.font, this.fontManager.getDefaultFont() as Font);
  }

  _fontAvailableEvent(event: Event & { font: Font }): void {
    this._resolvedFont(event.font);
  }

  _resolvedFont(font: Font, replacement?: Font): void {
    const key = fontKey(font.getFamily(), font.getStyle(), font.getWeight());
    try {
      const callbacks = this.FontsToResolve.get(key);
      if (callbacks) each(callbacks, (_index, callback) => callback(replacement || font));
    } finally {
      this.FontsToResolve.delete(key);
    }
    if (!this.hasFontsToResolve()) {
      // Off before the job ends, since ending it can finish the import.
      this.fontManager.removeEventListener(
        FontManager.FontAvailableEvent,
        this._fontAvailableEvent,
        this,
      );
      this.fontManager.removeEventListener(
        FontManager.FontUnavailableEvent,
        this._fontUnavailableEvent,
        this,
      );
      this._hasFontListener = false;
      this.endJob();
    }
  }

  hasFontsToResolve(): boolean {
    return !!this.FontsToResolve.size;
  }

  /** svg.ajax: a synchronous GET (images and SVG fonts that point at .svg files). */
  ajax(url: string): string {
    const request = new XMLHttpRequest();
    request.open("GET", url, false);
    request.send(null);
    return request.responseText;
  }

  parseXml(text: string): Document {
    return new DOMParser().parseFromString(text, "text/xml");
  }

  /**
   * The element for a DOM element by its local name without dashes
   * ("font-face" -> fontface); MISSING for names canvg doesn't know. The
   * node name is set as the element's type after it is built.
   */
  CreateElement(node: SvgDomNode): SvgElementBase {
    const name = localName(node).replace(/-/g, "");
    // BUG-006: the old canvg fork looked the name up with a plain property
    // read, so "constructor" or "toString" picked an Object.prototype member
    // and the whole import failed. Only the element table's own names count.
    const ElementClass = Object.prototype.hasOwnProperty.call(ELEMENTS, name)
      ? (ELEMENTS[name] as ElementConstructor)
      : SvgMissing;
    const element = new ElementClass(this, node);
    element.type = node.nodeName;
    return element;
  }
}

/** The node's name without its namespace prefix. */
function localName(node: SvgDomNode): string {
  return node.nodeName.replace(/^[^:]+:/, "");
}

type ElementConstructor = new (svg: SvgParser, node?: SvgDomNode) => SvgElementBase;

// ---------------------------------------------------------------------------
// Element bases

const COLOR_PROPERTIES = new Set(["fill", "stroke", "color", "stop-color", "flood-color"]);

/** Whether the value is something fill and the other color properties understand. */
function isPaintValue(value: string): boolean {
  return (
    /^(none|inherit|currentcolor|context-(fill|stroke)|url\(.*)$/i.test(value) || !!getColor(value)
  );
}

/**
 * svg.Element.ElementBase: an element's attributes, its styles (from the
 * CSS rules that match it, then its style attribute) and its children.
 * Text nodes become tspans in elements that capture text.
 */
export class SvgElementBase implements CssElement {
  // Without a prototype, so any name can be a key.
  attributes: Record<string, SvgProperty> = Object.create(null) as Record<string, SvgProperty>;
  styles: Record<string, SvgProperty> = Object.create(null) as Record<string, SvgProperty>;
  children: SvgElementBase[] = [];
  parent: SvgElementBase | undefined;
  /** The DOM node name; set by CreateElement after construction. */
  type: string | undefined;
  /** Set on the root <svg>. */
  root: boolean | undefined;
  declare readonly captureTextNodes: boolean;

  constructor(
    readonly svg: SvgParser,
    readonly node?: SvgDomNode,
  ) {
    this.parent = svg.building[svg.building.length - 1];
    if (null != node && 1 == node.nodeType) this.parseNode(node);
  }

  get cssName(): string {
    return this.node ? localName(this.node) : "";
  }

  get previous(): SvgElementBase[] {
    const siblings = this.parent ? this.parent.children : [];
    const at = siblings.indexOf(this);
    return siblings.filter((element, i) => (at < 0 || i < at) && 1 === element.node?.nodeType);
  }

  cssAttribute(name: string): string | null {
    const attribute = this.attributes[name];
    return attribute ? String(attribute.value) : null;
  }

  private parseNode(node: SvgDomNode): void {
    const svg = this.svg;
    const attributes = node.attributes as ArrayLike<{ nodeName: string; value: string }>;
    for (let i = 0; i < attributes.length; i++) {
      const attribute = attributes[i] as { nodeName: string; value: string };
      const property = svg.property(attribute.nodeName, attribute.value);
      property.owner = this;
      this.attributes[attribute.nodeName] = property;
    }
    // The style sheets' rules, then the style attribute, then what is !important.
    const important: CssDeclaration[] = [];
    const declare = (declaration: CssDeclaration) => {
      const { name, value } = declaration;
      // As in browsers, a color that isn't valid leaves the one before it.
      if (COLOR_PROPERTIES.has(name) && !isPaintValue(value)) return;
      const property = svg.property(name, value);
      property.owner = this;
      this.styles[name] = property;
    };
    const own = this.attribute("style").hasValue()
      ? parseDeclarations(this.attribute("style").value as string)
      : [];
    for (const declaration of svg.rules.declarationsFor(this).concat(own)) {
      if (declaration.important) important.push(declaration);
      else declare(declaration);
    }
    important.forEach(declare);
    if (this.attribute("id").hasValue() && null == svg.Definitions[this.attribute("id").value]) {
      svg.Definitions[this.attribute("id").value] = this;
    }
    svg.building.push(this);
    try {
      for (let i = 0; i < node.childNodes.length; i++) {
        const child = node.childNodes[i] as SvgDomNode;
        if (1 == child.nodeType) {
          const isLink = this.captureTextNodes && "a" === localName(child);
          this.addChild(isLink ? new SvgTspan(svg, child) : child, !isLink);
        } else if (this.captureTextNodes && (3 == child.nodeType || 4 == child.nodeType)) {
          this.addChild(new SvgTspan(svg, child), false);
        }
      }
    } finally {
      svg.building.pop();
    }
  }

  /** A copy made from a deep clone of the DOM node, in the same place of the tree. */
  clone(): SvgElementBase {
    const ElementClass = this.constructor as ElementConstructor;
    const building = this.svg.building;
    if (this.parent) building.push(this.parent);
    try {
      const copy = new ElementClass(this.svg, (this.node as SvgDomNode).cloneNode(true));
      copy.type = this.type;
      return copy;
    } finally {
      if (this.parent) building.pop();
    }
  }

  attribute(name: string, createIfMissing?: boolean): SvgProperty {
    let attribute = this.attributes[name];
    if (null != attribute) return attribute;
    if (true == createIfMissing) {
      attribute = this.svg.property(name, "");
      this.attributes[name] = attribute;
    }
    return attribute || this.svg.EmptyProperty;
  }

  getHrefAttribute(): SvgProperty {
    for (const name in this.attributes) {
      if (name.match(/:href$/) || "href" === name) return this.attributes[name] as SvgProperty;
    }
    return this.svg.EmptyProperty;
  }

  /**
   * The style value: own style, else own attribute (then remembered as a
   * style), else, unless `noInherit`, the parent's style.
   */
  style(name: string, createIfMissing?: boolean, noInherit?: boolean): SvgProperty {
    let style = this.styles[name];
    if (null == style && this.attribute(name).hasValue()) {
      style = this.styles[name] = this.attribute(name);
    }
    const inherit = null != style && "inherit" === style.value;
    if (null != style && !inherit) return style;
    if (true != noInherit || inherit) {
      const parent = this.parent;
      if (null != parent) {
        const inherited = parent.style(name);
        if (null != inherited && inherited.hasValue()) return inherited;
      }
    }
    if (inherit) return this.svg.EmptyProperty;
    if (true == createIfMissing) {
      style = this.svg.property(name, "");
      this.styles[name] = style;
    }
    return style || this.svg.EmptyProperty;
  }

  createSceneNode(): CreatedNode {
    return null;
  }

  /**
   * Builds the element's node (or fills `target`): visibility, filter,
   * the element's own settings (setSceneContext), its children, then the
   * clip path and the mask around it. `stack` holds the contexts of the
   * ancestors; each carries the transform so far.
   */
  toScene(stack: SceneContext[], target?: ImportNode | null): SceneResult {
    let node = target || (this.createSceneNode() as ImportNode | null);
    if (node) {
      if (
        node instanceof Block &&
        node !== target &&
        ("none" == this.style("display").value || "hidden" == this.style("visibility").value)
      ) {
        node.setProperty("vis", false);
      }
      const context: SceneContext = {
        transform: stack.length
          ? (stack[stack.length - 1] as SceneContext).transform
          : new Transform(),
      };
      stack.push(context);
      this.setSceneContext(context, node);
      for (const child of this.children) {
        const result = child.toScene(stack);
        if (child instanceof SvgClipPath) continue;
        if (Array.isArray(result)) {
          const parent = node;
          each(result, (_index, item) => parent.appendChild(item));
        } else if (result && !result.getParent()) {
          node.appendChild(result);
        }
      }
      this.clearSceneContext(context, node);
      stack.pop();
      node = this.finishNode(context, node);
    }
    return node;
  }

  /** What goes around the finished node (clip path, mask); overridden by the rendered elements. */
  protected finishNode(_context: SceneContext, node: ImportNode): ImportNode {
    return node;
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- overridden by the rendered elements
  setSceneContext(context: SceneContext, node?: ImportNode | null): void {}

  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- canvg's hook, never overridden here
  clearSceneContext(context: SceneContext, node?: ImportNode | null): void {}

  /** Adds a child (built from a DOM node if `create`); <title> children are dropped. */
  addChild(child: SvgDomNode | SvgElementBase, create: boolean): void {
    const element = create
      ? this.svg.CreateElement(child as SvgDomNode)
      : (child as SvgElementBase);
    element.parent = this;
    if ("title" != element.type) this.children.push(element);
  }
}
Object.defineProperty(SvgElementBase.prototype, "captureTextNodes", {
  value: false,
  writable: true,
});

/**
 * svg.Element.RenderedElementBase: applies the element's transform,
 * name, svg attributes, opacity, fill, border and clip path to its node.
 */
export class SvgRenderedElementBase extends SvgElementBase {
  _clipPath: unknown = null;
  _transform: Transform | null = null;

  /**
   * The element's bounds. Only rendered elements have these two methods,
   * as in canvg, so calling them on a plain element (defs, stop, mask,
   * ...) is a TypeError.
   */
  getBoundingBox(): SvgBounds | null {
    throw new Error("getBoundingBox: unimplemented");
  }

  getAbsoluteBoundingBox(): SvgBounds | null {
    return this.getBoundingBox();
  }

  /** The box Gravit fits the fills of this element's node into. */
  getPaintBox(): SvgBounds | null {
    return this.getBoundingBox();
  }

  /**
   * The element's opacity. It isn't inherited: a group fades as a whole.
   * The old code gave the opacity of a group to everything in it as well
   * (BUGS-FIXED.md "BUG-180 The opacity of a group applies again to its
   * children").
   */
  ownOpacity(): number | null {
    const opacity = this.style("opacity", false, true);
    return opacity.hasValue() ? opacity.numValue() : null;
  }

  /** The element's own transform, without its ancestors'. */
  ownTransform(): Transform {
    const context: SceneContext = { transform: new Transform() };
    if (this.attribute("transform").hasValue()) {
      new SvgTransform(this.svg, this.attribute("transform").value as string).apply(context);
    }
    return context.transform;
  }

  /** The value of an attribute that is kept on the node as it is. */
  protected keptAttribute(name: string): SvgProperty {
    return this.attribute(name);
  }

  override setSceneContext(context: SceneContext, node?: ImportNode | null): void {
    context.transform = this.ownTransform().multiplied(context.transform);
    if (!context.transform.invertible()) {
      // scale(0) and the like: nothing shows, but the node stays.
      context.transform = context.transform.makeInvertible();
      if (!context.transform.invertible()) context.transform = new Transform();
      if (node instanceof Block) importNode(node).setProperty("vis", false);
    }
    if (node && node.hasMixin(Properties)) {
      const svgAttributes = ["type", "class"]
        .filter((name) => this.keptAttribute(name).hasValue())
        .reduce<Record<string, PropertyValue>>((out, name) => {
          out[name] = this.keptAttribute(name).value;
          return out;
        }, {});
      if (Object.keys(svgAttributes).length) node.setProperty("svgattrs", svgAttributes, true);
    }
    if (node && node instanceof Block && this.nodeName()) {
      node.setProperty("name", this.nodeName());
    }
    if (node && node.hasMixin(ElementTransform) && !context.transform.isIdentity()) {
      this._transform = context.transform;
      node.transform(context.transform, true);
    }
    if (node && node.hasMixin(Stylable)) {
      this.setPaintSceneContext(context, node);
    }
  }

  /** The name the node gets in the layers panel. */
  protected nodeName(): PropertyValue {
    return this.attribute("id").value;
  }

  /** The box of the element in its own coordinates, once its node is built. */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- used by the elements with content
  protected localBox(context: SceneContext, node: ImportNode): SvgBounds | null {
    return this.getBoundingBox();
  }

  /** Whether something goes around the node: a clip path or a mask. */
  protected isWrapped(): boolean {
    return ["clip-path", "mask"].some((name) => this.style(name, false, true).hasValue());
  }

  /** The blend mode, or null for the normal one. */
  protected blendMode(): string | null {
    const mode = String(this.style("mix-blend-mode", false, true).value);
    return (CSS_BLEND_MODES as readonly string[]).includes(mode) ? mode : null;
  }

  /**
   * Puts the clip path and the mask around the finished node. The blend mode
   * goes on the outermost node (BUGS-FIXED.md "BUG-195 Blend modes are
   * dropped").
   */
  protected override finishNode(context: SceneContext, node: ImportNode): ImportNode {
    const filter = this.style("filter", false, true).getDefinition();
    if (filter instanceof SvgFilter) filter.addEffects(context.transform, node);
    let result = this.withStretchedStroke(context, node);
    result = this.withMarkers(context, result);
    const clipPath = this.style("clip-path", false, true).getDefinition();
    if (clipPath instanceof SvgClipPath) {
      result = clipPath.clip(result, context, this.boxReader(context, node));
    }
    const mask = this.style("mask", false, true).getDefinition();
    if (mask instanceof SvgMask) {
      result = mask.mask(result, context, this.boxReader(context, node));
    }
    const blend = this.blendMode();
    if (blend && result.hasMixin(Stylable)) result.setProperty("_sbl", blend);
    return result;
  }

  private boxReader(context: SceneContext, node: ImportNode): () => SvgBounds | null {
    return () => this.localBox(context, node);
  }

  /** The points markers go to; none for elements without any. */
  protected markerPoints(): MarkerPoint[] {
    return [];
  }

  /**
   * The node with its markers, in a group that takes over the node's name
   * and opacity (BUGS-FIXED.md "BUG-194 Markers are missing").
   */
  private withMarkers(context: SceneContext, node: ImportNode): ImportNode {
    const points = this.markerPoints();
    if (!points.length || this.svg.markedElement === this) return node;
    const markers: ImportNode[] = [];
    const add = (name: string, chosen: readonly MarkerPoint[]) => {
      const style = this.style(name).hasValue() ? this.style(name) : this.style("marker");
      const definition = style.getDefinition();
      if (!(definition instanceof SvgMarker)) return;
      for (const point of chosen) {
        const marker = definition.instance(point, "marker-start" === name, this, context);
        if (marker) markers.push(marker);
      }
    };
    add("marker-start", points.slice(0, 1));
    add("marker-mid", points.slice(1, -1));
    add("marker-end", points.slice(-1));
    if (!markers.length) return node;
    const group = importNode(new Group());
    moveToGroup(node, group);
    group.appendChild(node);
    for (const marker of markers) group.appendChild(marker);
    return group;
  }

  /**
   * A stroke in a space that is stretched more one way than the other has no
   * single width on the page, so it becomes a shape of its own
   * (BUGS-FIXED.md "BUG-189 Dashes from CSS, long dash patterns and dash
   * offsets are lost").
   */
  private withStretchedStroke(context: SceneContext, node: ImportNode): ImportNode {
    const stretch = stretchOf(context.transform);
    if (stretch < 1.02 || node instanceof Image || !node.hasMixin(VertexSource)) return node;
    if ("non-scaling-stroke" === this.style("vector-effect").value) return node;
    const layers = node.hasMixin(Stylable) ? node.getPaintLayers() : null;
    const border = layers?.getBorderLayers()[0];
    const pattern = border?.getProperty("_pt");
    if (!border || !(pattern instanceof RGBColor) || border.getProperty("_bds")) return node;
    const width = this.strokeWidth();
    const inverse = context.transform.inverted();
    if (!(width > 0) || !inverse || false === border.getProperty("_vs")) return node;
    const outline = PathUtil.createPathFromVertexSource(
      new VertexTransformer(node as unknown as VertexReader, inverse),
    ) as Path | CompoundPath | null;
    if (!outline) return node;
    const stroke = PathUtil.createPathFromVertexSource(
      new VertexOffsetter(
        PathUtil.makeClockWise(outline) as VertexReader,
        width / 2,
        true,
        true,
        0,
        border.getProperty("_blc") as string,
      ) as unknown as VertexReader,
    ) as Path | CompoundPath | null;
    if (!stroke) return node;
    const path = importNode(stroke);
    path.transform(context.transform, true);
    const paint = new Stylable.FillPaintLayer();
    paint.setProperties(["_pt", "_op", "_vs"], [pattern, border.getProperty("_op"), true]);
    const strokeLayers = path.getPaintLayers() as ImportPaintLayers;
    strokeLayers.clearLayers();
    strokeLayers.appendChild(importNode(paint));
    (layers as ImportPaintLayers).removeChild(border);
    const group = importNode(new Group());
    moveToGroup(node, group);
    group.appendChild(node);
    group.appendChild(path);
    return group;
  }

  /** Opacity, the fill layer and the border layer of a stylable node. */
  private setPaintSceneContext(context: SceneContext, node: ImportNode): void {
    const propertySets = node.getStylePropertySets();
    const styleProperties: Record<string, unknown> = {};
    const opacity = this.ownOpacity();
    if (propertySets.indexOf(Stylable.PropertySet.Style) >= 0 && null !== opacity) {
      styleProperties._stop = opacity;
    }
    const layers = node.getPaintLayers();
    if (layers) this.addFillLayer(node, layers);
    if (layers) this.addBorderLayer(context, node, layers);
    const names: string[] = [];
    const values: unknown[] = [];
    for (const name in styleProperties) {
      names.push(name);
      values.push(styleProperties[name]);
    }
    if (names.length) node.setProperties(names, values);
  }

  /**
   * What fill or stroke names: a color with its alpha, a gradient or
   * pattern, or null for nothing. A paint server that is missing falls back
   * to the color after its url.
   */
  private paintOf(name: "fill" | "stroke"): [RGBColor, number] | FillDefinition | null | undefined {
    const property = this.style(name);
    if (!property.hasValue()) return undefined;
    let value = String(property.value).trim();
    const context = /^context-(fill|stroke)$/.exec(value);
    if (context) {
      const marked = this.svg.markedElement;
      return marked instanceof SvgRenderedElementBase
        ? marked.paintOf(context[1] as "fill" | "stroke")
        : null;
    }
    const url = /^url\([^)]*\)\s*(.*)$/.exec(value);
    if (url) {
      const definition = property.getDefinition();
      if (definition instanceof SvgGradientBase || definition instanceof SvgPattern) {
        return definition;
      }
      value = url[1] || "none";
    }
    if ("none" === value) return null;
    if (/^currentcolor$/i.test(value)) value = String(this.style("color").value);
    return getColor(value) || [RGBColor.BLACK, 1];
  }

  private addFillLayer(node: ImportNode, layers: ImportPaintLayers): void {
    const paint = this.paintOf("fill");
    // An image without a fill gets no layer.
    if (undefined === paint && node instanceof Image) return;
    const fillLayer = new Stylable.FillPaintLayer();
    const finish = (pattern: unknown, alpha: number) => {
      const opacity = this.style("fill-opacity").hasValue()
        ? this.style("fill-opacity").numValue() * alpha
        : alpha;
      fillLayer.setProperties(
        ["_op", "_pt", "_vs"],
        [Math.min(1, opacity), pattern || RGBColor.BLACK, !!pattern],
      );
      layers.appendChild(importNode(fillLayer));
    };
    if (undefined === paint) finish(RGBColor.BLACK, 1);
    else if (null === paint) finish(null, 1);
    else if (Array.isArray(paint)) finish(paint[0], paint[1]);
    else paint.createFill(this, (fill) => finish(fill.color, fill.opacity ?? 1));
  }

  private addBorderLayer(context: SceneContext, node: ImportNode, layers: ImportPaintLayers): void {
    const borderLayer = new Stylable.BorderPaintLayer();
    const finish = (settings: Record<string, unknown>) => {
      if (node instanceof Path) settings._ba = Stylable.BorderAlignment.Center;
      if (this.style("stroke-opacity").hasValue()) {
        settings._op = this.style("stroke-opacity").numValue() * ((settings._op as number) ?? 1);
      }
      const scale = this.strokeScale(context);
      settings._bw = this.strokeWidth() * scale;
      const dashes = this.dashes(scale);
      if (dashes) settings._bds = dashes;
      const mask = this.attribute("mask");
      // Gravit exports inside and outside borders at twice their width,
      // with a mask that takes away the other half.
      if (mask.hasValue() && /#_mask_/.test(mask.value as string)) {
        settings._bw = (settings._bw as number) / 2;
        const definition = mask.getDefinition<SvgElementBase>();
        if (definition) {
          settings._ba =
            definition.attribute("x").numValue() < 0
              ? Stylable.BorderAlignment.Outside
              : Stylable.BorderAlignment.Inside;
        }
      }
      const cap = this.style("stroke-linecap").value;
      settings._blc =
        "round" === cap
          ? PaintCanvas.LineCap.Round
          : "square" === cap
            ? PaintCanvas.LineCap.Square
            : PaintCanvas.LineCap.Butt;
      const join = this.style("stroke-linejoin").value;
      settings._blj =
        "round" === join
          ? PaintCanvas.LineJoin.Round
          : "bevel" === join
            ? PaintCanvas.LineJoin.Bevel
            : PaintCanvas.LineJoin.Miter;
      settings._bml = this.style("stroke-miterlimit").hasValue()
        ? this.style("stroke-miterlimit").numValue()
        : 4;
      borderLayer.setProperties(Object.keys(settings), Object.values(settings));
      layers.appendChild(importNode(borderLayer));
    };
    const paint = this.paintOf("stroke");
    if (!paint) finish({ _pt: null });
    else if (Array.isArray(paint)) finish({ _pt: paint[0], _op: paint[1] });
    else {
      paint.createFill(this, (fill) =>
        finish({ _pt: fill.color, _vs: true, _op: fill.opacity ?? 1 }),
      );
    }
  }

  protected strokeWidth(): number {
    return this.style("stroke-width").hasValue() ? this.style("stroke-width").toPixels() : 1;
  }

  /** How much longer a stroke's lengths are on the page than in the element. */
  protected strokeScale(context: SceneContext): number {
    if ("non-scaling-stroke" === this.style("vector-effect").value) return 1;
    return context.transform.getScaleFactor() || 1;
  }

  /**
   * The dash pattern in page units. Gravit has no dash offset, so the
   * pattern itself starts as far in as stroke-dashoffset says
   * (BUGS-FIXED.md "BUG-189 Dashes from CSS, long dash patterns and dash
   * offsets are lost").
   */
  private dashes(scale: number): number[] | null {
    const text = String(this.style("stroke-dasharray").value).trim();
    if (!text || "none" === text) return null;
    let dashes = text
      .split(/[\s,]+/)
      .filter((part) => part)
      .map((part) => this.svg.property("stroke-dasharray", part).toPixels());
    const total = dashes.reduce((sum, dash) => sum + dash, 0);
    if (!(total > 0) || dashes.some((dash) => !(dash >= 0))) return null;
    const offset = this.style("stroke-dashoffset").toPixels();
    if (offset) {
      if (dashes.length % 2) dashes = dashes.concat(dashes);
      const length = dashes.reduce((sum, dash) => sum + dash, 0);
      let rest = ((offset % length) + length) % length;
      let first = 0;
      while (rest >= (dashes[first] as number)) rest -= dashes[first++] as number;
      if (rest || first) {
        // The rest of the dash or gap at the offset, the ones after it, those
        // before it, and the part that was cut off.
        const cut = dashes[first] as number;
        const turned = [cut - rest, ...dashes.slice(first + 1), ...dashes.slice(0, first)];
        if (!(first % 2)) dashes = rest ? [...turned, rest, 0] : turned;
        // A pattern starts with a dash; in a gap that is one without length.
        // Round and square caps would show it, so there the gap is left out.
        else if ("butt" === this.style("stroke-linecap").valueOrDefault("butt")) {
          dashes = [0, ...turned, rest];
        } else dashes = [...turned.slice(1), cut];
      }
    }
    return dashes.map((dash) => dash * scale);
  }
}

/** A gradient or pattern, which can be the fill of an element. */
interface FillDefinition {
  /** Calls back with the fill, for a text only once it is laid out. */
  createFill(element: SvgRenderedElementBase, done: (fill: FillStyle) => void): void;
}

interface Capability {
  resolve: () => void;
  reject: (reason?: unknown) => void;
}

/**
 * svg.Element.PromiseCapability: an element others can wait for. Texts
 * resolve once laid out; gradients and patterns used by them wait for
 * that before they measure the text's box.
 */
export class SvgPromiseCapability extends SvgRenderedElementBase {
  promise: Promise<void> | undefined;
  promiseCapability: Capability | undefined;

  constructor(svg: SvgParser, node?: SvgDomNode) {
    super(svg, node);
    const capability = {} as Capability;
    this.promise = new Promise<void>((resolve, reject) => {
      capability.resolve = resolve;
      capability.reject = reject;
    });
    this.promiseCapability = capability;
  }

  get resolve(): () => void {
    return (this.promiseCapability as Capability).resolve;
  }

  get reject(): (reason?: unknown) => void {
    return (this.promiseCapability as Capability).reject;
  }
}

/** The CSS blend modes, which Gravit has under the same names. */
const CSS_BLEND_MODES = [
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "color-dodge",
  "color-burn",
  "hard-light",
  "soft-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
] as const;

/** Moves what concerns the node as a whole to the group it goes into. */
function moveToGroup(node: ImportNode, group: ImportNode): void {
  group.setProperties(
    ["name", "_stop", "vis"],
    [node.getProperty("name"), node.getProperty("_stop"), node.getProperty("vis")],
  );
  node.setProperties(["name", "_stop", "vis"], [null, 1, true]);
  const effects = node.getEffects();
  const groupEffects = group.getEffects();
  for (let effect = effects?.getFirstChild(); effect; effect = effects?.getFirstChild()) {
    effects?.removeChild(effect);
    groupEffects?.appendChild(effect);
  }
}

/** How much further a transform stretches one direction than any other. */
function stretchOf(transform: Transform): number {
  const [a, b, c, d] = transform.getMatrix() as [number, number, number, number];
  const sum = a * a + b * b + c * c + d * d;
  const area = Math.abs(a * d - b * c);
  const spread = Math.sqrt(Math.max(0, sum * sum - 4 * area * area));
  return Math.sqrt((sum + spread) / Math.max(sum - spread, Number.MIN_VALUE));
}

/** Calls `fn` now, or once the element (a text) is laid out. */
function whenReady(element: unknown, fn: () => void): void {
  if (!(element instanceof SvgPromiseCapability && element.promise)) {
    fn();
    return;
  }
  // The import isn't done before it either.
  element.svg.beginJob();
  const done = () => element.svg.endJob();
  void element.promise.then(fn).then(done, done);
}

/** svg.Element.PathElementBase: shapes that set the fill rule ("evenodd") on their paths. */
export class SvgPathElementBase extends SvgRenderedElementBase {
  override setSceneContext(context: SceneContext, node?: ImportNode | null): void {
    super.setSceneContext(context, node);
    if (node instanceof CompoundPath) {
      for (
        let path = importNode(node).getPaths().getFirstChild();
        null !== path;
        path = path.getNext()
      ) {
        this._setPathSceneContext(context, path);
      }
    }
    this._setPathSceneContext(context, node);
  }

  _setPathSceneContext(_context: SceneContext, node: ImportNode | null | undefined): void {
    if (node instanceof PathBase || node instanceof CompoundPath) {
      if ("inherit" != this.style("fill-rule").valueOrDefault("inherit")) {
        importNode(node).setProperty("evenodd", "evenodd" === this.style("fill-rule").value);
      } else {
        importNode(node).setProperty("evenodd", false);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Structure

/**
 * svg.Element.svg: a group positioned at x, y whose viewBox fits its
 * width and height. Only the transform goes to the children: the node
 * itself gets no transform, name or style (QUESTIONS.md "SVG import
 * nested svg"). A <switch> child with Gravit's editing data replaces
 * the whole content with the original document.
 */
export class SvgSvg extends SvgRenderedElementBase {
  override createSceneNode(): ImportNode | null {
    return importNode(new Group());
  }

  override setSceneContext(context: SceneContext): void {
    const svg = this.svg;
    if (!this.attribute("x").hasValue()) this.attribute("x", true).value = 0;
    if (!this.attribute("y").hasValue()) this.attribute("y", true).value = 0;
    context.transform = new Transform(
      1,
      0,
      0,
      1,
      this.attribute("x").toPixels("x"),
      this.attribute("y").toPixels("y"),
    ).multiplied(context.transform);
    super.setSceneContext(context, undefined);
    let width = svg.ViewPort.width();
    let height = svg.ViewPort.height();
    if (!this.attribute("width").hasValue()) this.attribute("width", true).value = "100%";
    if (!this.attribute("height").hasValue()) this.attribute("height", true).value = "100%";
    if (void 0 === this.root) {
      width = this.attribute("width").toPixels("x");
      height = this.attribute("height").toPixels("y");
      // canvg's clip offset; computed and dropped (an em length still throws).
      if (this.attribute("refX").hasValue() && this.attribute("refY").hasValue()) {
        this.attribute("refX").toPixels("x");
        this.attribute("refY").toPixels("y");
      }
    }
    svg.ViewPort.SetCurrent(width, height);
    if (this.attribute("viewBox").hasValue()) {
      const viewBox = toNumberArray(this.attribute("viewBox").value as string);
      const minX = viewBox[0];
      const minY = viewBox[1];
      width = viewBox[2] as number;
      height = viewBox[3] as number;
      aspectRatio(
        svg,
        context,
        this.attribute("preserveAspectRatio").value as string,
        svg.ViewPort.width(),
        width,
        svg.ViewPort.height(),
        height,
        minX,
        minY,
        this.attribute("refX").value,
        this.attribute("refY").value,
      );
      svg.ViewPort.RemoveCurrent();
      svg.ViewPort.SetCurrent(viewBox[2] as number, viewBox[3] as number);
    }
  }

  override toScene(stack: SceneContext[], target?: ImportNode | null): SceneResult {
    const switchElement = find(
      this.children,
      (child) => child instanceof SvgSwitch,
    ) as SvgSwitch | null;
    if (switchElement && switchElement.hasValidGraphicSource()) {
      const source = switchElement.renderGraphicSource();
      let node = target || (this.createSceneNode() as ImportNode | null);
      if (node && source) {
        if (source instanceof Page) {
          node = importNode(source);
        } else if (Array.isArray(source)) {
          const parent = node;
          each(source as ImportNode[], (_index, item) => parent.appendChild(item));
        } else {
          node.appendChild(importNode(source));
        }
        return node;
      }
    }
    const opacity = this.ownOpacity();
    if (null === opacity || 1 === opacity) return this.contentToScene(stack, target);
    // The group fades as a whole, so it stays a group of its own in a target.
    const group = this.contentToScene(stack) as ImportNode;
    group.setProperty("_stop", opacity);
    if (!target) return group;
    target.appendChild(group);
    return target;
  }

  /** The content; a nested <svg> takes its view port off the stack again. */
  private contentToScene(stack: SceneContext[], target?: ImportNode | null): SceneResult {
    const viewPorts = this.svg.ViewPort.viewPorts;
    const outer = viewPorts.slice();
    const result = super.toScene(stack, target);
    if (void 0 === this.root) this.svg.ViewPort.viewPorts = outer;
    return result;
  }
}

export class SvgRect extends SvgRenderedElementBase {
  _bbox: SvgBounds | null = null;

  override createSceneNode(): ImportNode | null {
    const rectangle = new Rectangle();
    const x = this.attribute("x").toPixels("x");
    const y = this.attribute("y").toPixels("y");
    const width = this.attribute("width").toPixels("x");
    const height = this.attribute("height").toPixels("y");
    let rx = this.attribute("rx").toPixels("x");
    let ry = this.attribute("ry").toPixels("y");
    if (this.attribute("rx").hasValue() && !this.attribute("ry").hasValue()) ry = rx;
    if (this.attribute("ry").hasValue() && !this.attribute("rx").hasValue()) rx = ry;
    rx = Math.min(rx, width / 2);
    ry = Math.min(ry, height / 2);
    rectangle.setProperties(
      ["trf", "tl_sx", "tl_sy"],
      [new Transform(width / 2, 0, 0, height / 2, x + width / 2, y + height / 2), rx, ry],
    );
    this._bbox = new SvgBounds(x, y, width, height);
    return importNode(rectangle);
  }

  override getBoundingBox(): SvgBounds | null {
    return this._bbox;
  }
}

export class SvgCircle extends SvgRenderedElementBase {
  _bbox: SvgBounds | null = null;

  override createSceneNode(): ImportNode | null {
    const ellipse = new Ellipse();
    const cx = this.attribute("cx").toPixels("x");
    const cy = this.attribute("cy").toPixels("y");
    const r = this.attribute("r").toPixels();
    const x = cx - r;
    const y = cy - r;
    const width = 2 * r;
    const height = 2 * r;
    ellipse.setProperty(
      "trf",
      new Transform(width / 2, 0, 0, height / 2, x + width / 2, y + height / 2),
    );
    ellipse.getGeometryBBox();
    this._bbox = new SvgBounds(x, y, width, height);
    return importNode(ellipse);
  }

  override getBoundingBox(): SvgBounds | null {
    return this._bbox;
  }
}

export class SvgEllipse extends SvgRenderedElementBase {
  _bbox: SvgBounds | null = null;

  override createSceneNode(): ImportNode | null {
    const ellipse = new Ellipse();
    const rx = this.attribute("rx").toPixels("x");
    const ry = this.attribute("ry").toPixels("y");
    const x = this.attribute("cx").toPixels("x") - rx;
    const y = this.attribute("cy").toPixels("y") - ry;
    const width = 2 * rx;
    const height = 2 * ry;
    ellipse.setProperty(
      "trf",
      new Transform(width / 2, 0, 0, height / 2, x + width / 2, y + height / 2),
    );
    ellipse.getGeometryBBox();
    this._bbox = new SvgBounds(x, y, width, height);
    return importNode(ellipse);
  }

  override getBoundingBox(): SvgBounds | null {
    return this._bbox;
  }
}

/** The marker points of a line through `points`. */
function markerPointsOf(points: readonly SvgPoint[], closed: boolean): MarkerPoint[] {
  const markers = new MarkerPoints();
  points.forEach((point, i) =>
    i ? markers.segment(point.x, point.y) : markers.move(point.x, point.y),
  );
  if (closed) markers.close();
  return markers.points;
}

/** A path of anchor points (line, polyline, polygon). */
function pathOfPoints(points: SvgPoint[], bounds: SvgBounds): Path {
  const path = new Path();
  const anchorPoints = importNode(path).getAnchorPoints();
  for (const point of points) {
    const anchor = new PathBase.AnchorPoint();
    anchorPoints.appendChild(importNode(anchor));
    anchor.setProperties(["x", "y"], [point.x, point.y]);
    bounds.expand(point);
  }
  return path;
}

export class SvgLine extends SvgPathElementBase {
  _bbox: SvgBounds | null = null;

  protected override markerPoints(): MarkerPoint[] {
    return markerPointsOf(this.getPoints(), false);
  }

  getPoints(): SvgPoint[] {
    return [
      new SvgPoint(this.attribute("x1").toPixels("x"), this.attribute("y1").toPixels("y")),
      new SvgPoint(this.attribute("x2").toPixels("x"), this.attribute("y2").toPixels("y")),
    ];
  }

  override createSceneNode(): ImportNode | null {
    this._bbox = new SvgBounds();
    return importNode(pathOfPoints(this.getPoints(), this._bbox));
  }

  override getBoundingBox(): SvgBounds | null {
    return this._bbox;
  }
}

export class SvgPolyline extends SvgPathElementBase {
  _bbox: SvgBounds | null = null;
  points: SvgPoint[];

  protected override markerPoints(): MarkerPoint[] {
    return markerPointsOf(this.points, this instanceof SvgPolygon);
  }

  constructor(svg: SvgParser, node?: SvgDomNode) {
    super(svg, node);
    this.points = createPath(this.attribute("points").value as string);
  }

  override createSceneNode(): ImportNode | null {
    this._bbox = new SvgBounds();
    return importNode(pathOfPoints(this.points, this._bbox));
  }

  override getBoundingBox(): SvgBounds | null {
    return this._bbox;
  }
}

export class SvgPolygon extends SvgPolyline {
  override createSceneNode(): ImportNode | null {
    const node = super.createSceneNode() as ImportNode;
    node.setProperty("closed", true);
    return node;
  }
}

/**
 * canvg's reader of path data, over the commands and numbers pathTokens
 * found.
 */
class PathTokens {
  i = -1;
  command = "";
  /** The kind of the last segment, when it was a cubic or a quadratic curve. */
  lastCurve: "cubic" | "quadratic" | null = null;
  start = new SvgPoint(0, 0);
  control = new SvgPoint(0, 0);
  current = new SvgPoint(0, 0);

  constructor(readonly tokens: string[]) {}

  reset(): void {
    this.i = -1;
    this.command = "";
    this.lastCurve = null;
    this.start = new SvgPoint(0, 0);
    this.control = new SvgPoint(0, 0);
    this.current = new SvgPoint(0, 0);
  }

  isEnd(): boolean {
    return this.i >= this.tokens.length - 1;
  }

  isCommandOrEnd(): boolean {
    return !!this.isEnd() || null != (this.tokens[this.i + 1] as string).match(/^[A-Za-z]$/);
  }

  isRelativeCommand(): boolean {
    switch (this.command) {
      case "m":
      case "l":
      case "h":
      case "v":
      case "c":
      case "s":
      case "q":
      case "t":
      case "a":
      case "z":
        return true;
    }
    return false;
  }

  getToken(): string {
    this.i++;
    return this.tokens[this.i] as string;
  }

  getScalar(): number {
    return parseFloat(this.getToken());
  }

  nextCommand(): void {
    this.command = this.getToken();
  }

  getPoint(): SvgPoint {
    const point = new SvgPoint(this.getScalar(), this.getScalar());
    return this.makeAbsolute(point);
  }

  getAsControlPoint(): SvgPoint {
    const point = this.getPoint();
    this.control = point;
    return point;
  }

  getAsCurrentPoint(): SvgPoint {
    const point = this.getPoint();
    this.current = point;
    return point;
  }

  /**
   * The first control point of a smooth curve: the last one mirrored when
   * the segment before was a curve of the same kind, else the current
   * point. The old code looked at the previous command only, so repeated
   * segments of one S or T didn't connect and a T mirrored a cubic's point
   * (BUGS-FIXED.md "BUG-177 Smooth curves reflect the wrong point").
   */
  getReflectedControlPoint(kind: "cubic" | "quadratic"): SvgPoint {
    return kind === this.lastCurve
      ? new SvgPoint(2 * this.current.x - this.control.x, 2 * this.current.y - this.control.y)
      : new SvgPoint(this.current.x, this.current.y);
  }

  makeAbsolute(point: SvgPoint): SvgPoint {
    if (this.isRelativeCommand()) {
      point.x += this.current.x;
      point.y += this.current.y;
    }
    return point;
  }
}

/** How many arguments one segment of a path command takes. */
const PATH_ARGUMENTS: Record<string, number> = {
  m: 2,
  l: 2,
  h: 1,
  v: 1,
  c: 6,
  s: 4,
  q: 4,
  t: 2,
  a: 7,
};

/**
 * The commands and numbers of path data. Numbers may touch ("1-2", ".5.5")
 * and so may the two flags of an arc and the number after them ("01-.8").
 * As SVG asks, the data counts up to the first mistake; an incomplete
 * segment is left out. The old regular expressions only split the flags of
 * the first arc after an A, and only when its radii were whole numbers
 * (BUGS-FIXED.md "BUG-175 Compact path data is misread").
 */
export function pathTokens(d: string): string[] {
  const command = /[\s,]*([MmZzLlHhVvCcSsQqTtAa])/y;
  const number = /[\s,]*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/y;
  const flag = /[\s,]*([01])/y;
  const tokens: string[] = [];
  let at = 0;
  const next = (pattern: RegExp): string | null => {
    pattern.lastIndex = at;
    const match = pattern.exec(d);
    if (!match) return null;
    at = pattern.lastIndex;
    return match[1] as string;
  };
  for (let name = next(command); null !== name; name = next(command)) {
    const count = PATH_ARGUMENTS[name.toLowerCase()] ?? 0;
    const segments: string[] = [];
    for (let complete = count > 0; complete;) {
      const segment: string[] = [];
      while (segment.length < count) {
        const isFlag = 7 === count && (3 === segment.length || 4 === segment.length);
        const value = next(isFlag ? flag : number);
        if (null === value) break;
        segment.push(value);
      }
      complete = segment.length === count;
      if (complete) for (const value of segment) segments.push(value);
      else if (segment.length) return segments.length ? tokens.concat(name, segments) : tokens;
    }
    if (count && !segments.length) break;
    tokens.push(name);
    for (const value of segments) tokens.push(value);
  }
  return tokens;
}

/**
 * svg.Element.path: the path data as vertices, then a path or compound
 * path. Quadratic and cubic segments keep their control points; arcs
 * become cubics (see arcToBezier). A segment right after a close starts a
 * new sub-path where the closed one started. In the old code only H and V
 * did, at an undefined position (BUGS-FIXED.md "BUG-176 Path segments after
 * a close are lost").
 */
export class SvgPath extends SvgPathElementBase {
  _bbox: SvgBounds | null = null;
  PathParser: PathTokens;
  private markers = new MarkerPoints();

  protected override markerPoints(): MarkerPoint[] {
    return this.markers.points;
  }

  constructor(svg: SvgParser, node?: SvgDomNode) {
    super(svg, node);
    this.PathParser = new PathTokens(pathTokens(String(this.attribute("d").value)));
  }

  override createSceneNode(): ImportNode | null {
    const C = Vertex.Command;
    const parser = this.PathParser;
    parser.reset();
    const vertices = new VertexContainer();
    // canvg's undefined coordinates of a close vertex (VertexContainer stores them as given).
    const none = undefined as unknown as number;
    const markers = (this.markers = new MarkerPoints());
    let closed = false;
    while (!parser.isEnd()) {
      parser.nextCommand();
      const isMoveOrClose = /[mz]/i.test(parser.command);
      if (closed && !isMoveOrClose) {
        vertices.addVertex(C.Move, parser.current.x, parser.current.y);
        markers.move(parser.current.x, parser.current.y);
      }
      closed = false;
      if (!/[csqt]/i.test(parser.command)) parser.lastCurve = null;
      switch (parser.command) {
        case "M":
        case "m": {
          let point = parser.getAsCurrentPoint();
          vertices.addVertex(C.Move, point.x, point.y);
          markers.move(point.x, point.y);
          parser.start = parser.current;
          while (!parser.isCommandOrEnd()) {
            point = parser.getAsCurrentPoint();
            vertices.addVertex(C.Line, point.x, point.y);
            markers.segment(point.x, point.y);
          }
          break;
        }
        case "L":
        case "l":
          while (!parser.isCommandOrEnd()) {
            const point = parser.getAsCurrentPoint();
            vertices.addVertex(C.Line, point.x, point.y);
            markers.segment(point.x, point.y);
          }
          break;
        case "H":
        case "h":
          while (!parser.isCommandOrEnd()) {
            const point = new SvgPoint(
              (parser.isRelativeCommand() ? parser.current.x : 0) + parser.getScalar(),
              parser.current.y,
            );
            parser.current = point;
            vertices.addVertex(C.Line, parser.current.x, parser.current.y);
            markers.segment(parser.current.x, parser.current.y);
          }
          break;
        case "V":
        case "v":
          while (!parser.isCommandOrEnd()) {
            const point = new SvgPoint(
              parser.current.x,
              (parser.isRelativeCommand() ? parser.current.y : 0) + parser.getScalar(),
            );
            parser.current = point;
            vertices.addVertex(C.Line, parser.current.x, parser.current.y);
            markers.segment(parser.current.x, parser.current.y);
          }
          break;
        case "C":
        case "c":
          while (!parser.isCommandOrEnd()) {
            const control1 = parser.getPoint();
            const control2 = parser.getAsControlPoint();
            const end = parser.getAsCurrentPoint();
            vertices.addVertex(C.Curve2, end.x, end.y);
            vertices.addVertex(C.Curve2, control1.x, control1.y);
            vertices.addVertex(C.Curve2, control2.x, control2.y);
            markers.segment(end.x, end.y, control1, control2);
            parser.lastCurve = "cubic";
          }
          break;
        case "S":
        case "s":
          while (!parser.isCommandOrEnd()) {
            const control1 = parser.getReflectedControlPoint("cubic");
            const control2 = parser.getAsControlPoint();
            const end = parser.getAsCurrentPoint();
            vertices.addVertex(C.Curve2, end.x, end.y);
            vertices.addVertex(C.Curve2, control1.x, control1.y);
            vertices.addVertex(C.Curve2, control2.x, control2.y);
            markers.segment(end.x, end.y, control1, control2);
            parser.lastCurve = "cubic";
          }
          break;
        case "Q":
        case "q":
          while (!parser.isCommandOrEnd()) {
            const control = parser.getAsControlPoint();
            const end = parser.getAsCurrentPoint();
            vertices.addVertex(C.Curve, end.x, end.y);
            vertices.addVertex(C.Curve, control.x, control.y);
            markers.segment(end.x, end.y, control, control);
            parser.lastCurve = "quadratic";
          }
          break;
        case "T":
        case "t":
          while (!parser.isCommandOrEnd()) {
            const control = parser.getReflectedControlPoint("quadratic");
            parser.control = control;
            const end = parser.getAsCurrentPoint();
            vertices.addVertex(C.Curve, end.x, end.y);
            vertices.addVertex(C.Curve, control.x, control.y);
            markers.segment(end.x, end.y, control, control);
            parser.lastCurve = "quadratic";
          }
          break;
        case "A":
        case "a":
          while (!parser.isCommandOrEnd()) {
            const start = parser.current;
            const rx = parser.getScalar();
            const ry = parser.getScalar();
            const rotation = parser.getScalar() * (Math.PI / 180);
            const largeArcFlag = parser.getScalar();
            const sweepFlag = parser.getScalar();
            const end = parser.getAsCurrentPoint();
            // A radius of 0 makes the arc a straight line.
            if (!rx || !ry) vertices.addVertex(C.Line, end.x, end.y);
            const curves = arcToBezier({
              px: start.x,
              py: start.y,
              cx: end.x,
              cy: end.y,
              rx,
              ry,
              xAxisRotation: rotation,
              largeArcFlag,
              sweepFlag,
            });
            const first = curves[0];
            const last = curves[curves.length - 1];
            markers.segment(
              end.x,
              end.y,
              first && new SvgPoint(first.x1, first.y1),
              last && new SvgPoint(last.x2, last.y2),
            );
            each(curves, (_index, curve) => {
              vertices.addVertex(C.Curve2, curve.x, curve.y);
              vertices.addVertex(C.Curve2, curve.x1, curve.y1);
              vertices.addVertex(C.Curve2, curve.x2, curve.y2);
            });
          }
          break;
        case "Z":
        case "z":
          vertices.addVertex(C.Close, none, none);
          parser.current = parser.start;
          closed = true;
          markers.close();
      }
    }
    const path = PathUtil.createPathFromVertexSource(vertices, false, true) as
      Path | CompoundPath | null;
    if (path) {
      const bbox = path.getGeometryBBox();
      if (bbox)
        this._bbox = new SvgBounds(bbox.getX(), bbox.getY(), bbox.getWidth(), bbox.getHeight());
    }
    return path ? importNode(path) : (path as null);
  }

  override getBoundingBox(): SvgBounds | null {
    return this._bbox;
  }
}

/**
 * svg.Element.switch: a group with the switch's settings around its first
 * child that isn't a foreignObject or unknown; the other children are
 * alternatives and are left out. The old code took that child's node and
 * built every child into it (BUGS-FIXED.md "BUG-073 <switch> imports
 * every child").
 */
export class SvgSwitch extends SvgRenderedElementBase {
  /** The child the switch renders, or null. */
  renderedChild(): SvgElementBase | null {
    for (const child of this.children) {
      if (!(child instanceof SvgForeignObject) && !(child instanceof SvgMissing)) return child;
    }
    return null;
  }

  override createSceneNode(): CreatedNode {
    return this.renderedChild() ? importNode(new Group()) : null;
  }

  override toScene(stack: SceneContext[], target?: ImportNode | null): SceneResult {
    const children = this.children;
    const rendered = this.renderedChild();
    this.children = rendered ? [rendered] : [];
    try {
      return super.toScene(stack, target);
    } finally {
      this.children = children;
    }
  }

  getGraphicSource(): SvgForeignObject | null {
    return find(
      this.children,
      (child) => child instanceof SvgForeignObject,
    ) as SvgForeignObject | null;
  }

  hasValidGraphicSource(): boolean | null {
    const source = this.getGraphicSource();
    return source && source.isValid();
  }

  renderGraphicSource(): unknown {
    return (this.getGraphicSource() as SvgForeignObject).renderGraphicSource();
  }
}

/** A point of a path and the directions the path comes in and goes out. */
interface MarkerPoint {
  x: number;
  y: number;
  into: [number, number] | null;
  out: [number, number] | null;
}

/** Collects the marker points of a path, segment by segment. */
class MarkerPoints {
  readonly points: MarkerPoint[] = [];
  private start = 0;

  move(x: number, y: number): void {
    this.start = this.points.length;
    this.points.push({ x, y, into: null, out: null });
  }

  /** A segment to x, y; `first` and `second` are the control points it leaves and arrives by. */
  segment(x: number, y: number, first?: SvgPoint, second?: SvgPoint): void {
    const from = this.points[this.points.length - 1];
    if (!from) return;
    const away = [first, second, new SvgPoint(x, y)].find(
      (p) => p && (p.x !== from.x || p.y !== from.y),
    );
    const near = [second, first, new SvgPoint(from.x, from.y)].find(
      (p) => p && (p.x !== x || p.y !== y),
    );
    from.out = away ? [away.x - from.x, away.y - from.y] : from.into;
    this.points.push({ x, y, into: near ? [x - near.x, y - near.y] : from.out, out: null });
  }

  close(): void {
    const first = this.points[this.start];
    if (!first) return;
    this.segment(first.x, first.y);
    const last = this.points[this.points.length - 1] as MarkerPoint;
    first.into = last.into;
    last.out = first.out;
  }
}

/** svg.Element.marker: a small drawing that is copied to the points of a path. */
export class SvgMarker extends SvgElementBase {
  /** The marker at `point`, on the page. */
  instance(
    point: MarkerPoint,
    isStart: boolean,
    element: SvgRenderedElementBase,
    context: SceneContext,
  ): ImportNode | null {
    const number = (name: string, fallback: number) =>
      this.attribute(name).hasValue() ? this.attribute(name).toPixels("x") : fallback;
    const orient = String(this.attribute("orient").valueOrDefault("0"));
    let angle = parseFloat(orient) || 0;
    if (orient.startsWith("auto")) {
      const [into, out] = [point.into ?? point.out, point.out ?? point.into];
      // Half way between the directions, each as long as the other.
      const unit = (v: [number, number] | null) => {
        const length = v ? Math.hypot(v[0], v[1]) : 0;
        return v && length ? [v[0] / length, v[1] / length] : [0, 0];
      };
      const [a, b] = [unit(into), unit(out)] as [[number, number], [number, number]];
      const sum = [a[0] + b[0], a[1] + b[1]] as const;
      const straightBack = Math.hypot(sum[0], sum[1]) < 1e-9;
      angle = straightBack ? Math.atan2(a[0], -a[1]) : Math.atan2(sum[1], sum[0]);
      angle *= 180 / Math.PI;
      if (isStart && "auto-start-reverse" === orient) angle += 180;
    }
    let scale = 1;
    if (this.attribute("viewBox").hasValue()) {
      const viewBox = toNumberArray(this.attribute("viewBox").value as string);
      scale = Math.min(
        number("markerWidth", 3) / (viewBox[2] as number),
        number("markerHeight", 3) / (viewBox[3] as number),
      );
    }
    if ("userSpaceOnUse" !== this.attribute("markerUnits").value) {
      const width = element.style("stroke-width");
      scale *= width.hasValue() ? width.toPixels() : 1;
    }
    if (!(scale > 0)) return null;
    const radians = (angle * Math.PI) / 180;
    const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
    const transform = new Transform(1, 0, 0, 1, -number("refX", 0), -number("refY", 0))
      .multiplied(new Transform(scale, 0, 0, scale, 0, 0))
      .multiplied(new Transform(cos, sin, -sin, cos, point.x, point.y))
      .multiplied(context.transform);
    const { svg } = this;
    const outer = svg.markedElement;
    svg.markedElement = element;
    try {
      const nodes: ImportNode[] = [];
      for (const child of this.clone().children) {
        const node = child.toScene([{ transform }]);
        if (node) nodes.push(...(Array.isArray(node) ? node : [node]));
      }
      if (nodes.length < 2) return nodes[0] ?? null;
      const group = importNode(new Group());
      for (const node of nodes) group.appendChild(node);
      return group;
    } finally {
      svg.markedElement = outer;
    }
  }

  override toScene(): SceneResult {
    return null;
  }
}

/** svg.Element.defs: builds its children (which registers nothing new) and returns nothing. */
export class SvgDefs extends SvgElementBase {
  override toScene(stack: SceneContext[]): SceneResult {
    const context: SceneContext = {
      transform: stack.length
        ? (stack[stack.length - 1] as SceneContext).transform
        : new Transform(),
    };
    stack.push(context);
    this.setSceneContext(context, this.node as unknown as ImportNode);
    for (const child of this.children) child.toScene(stack);
    this.clearSceneContext(context, this.node as unknown as ImportNode);
    stack.pop();
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Paint servers

/**
 * svg.Element.pattern: the pattern's children as a texture. A single
 * image becomes the texture's URL; otherwise the group is the texture.
 * With objectBoundingBox units the size is the element's box, or a
 * percentage when width and height are percentages.
 */
export class SvgPattern extends SvgPromiseCapability implements FillDefinition {
  createFill(element: SvgRenderedElementBase, done: (fill: FillStyle) => void): void {
    whenReady(element, () => {
      let width = this.attribute("width").toPixels("x", true);
      let height = this.attribute("height").toPixels("y", true);
      const svgElement = new SvgSvg(this.svg);
      svgElement.attributes.viewBox = this.svg.property("viewBox", this.attribute("viewBox").value);
      svgElement.attributes.width = this.svg.property("width", width + "px");
      svgElement.attributes.height = this.svg.property("height", height + "px");
      svgElement.attributes.transform = this.svg.property(
        "transform",
        this.attribute("patternTransform").value,
      );
      svgElement.children = this.children;
      const group = svgElement.toScene([]) as ImportNode | null;
      let pattern: unknown = RGBColor.WHITE;
      if (group) {
        let texture: unknown = group;
        if (group.getFirstChild() instanceof Image && 1 == group.getChildren().length) {
          texture = (group.getFirstChild() as unknown as Image).$url;
        }
        let sizeMode: string = TexturePattern.SizeMode.Length;
        if (
          "objectBoundingBox" === this.attribute("patternUnits").valueOrDefault("objectBoundingBox")
        ) {
          const widthAttribute = this.attribute("width");
          const heightAttribute = this.attribute("height");
          if (
            (widthAttribute.getValue() + "").match(/%$/) &&
            (heightAttribute.getValue() + "").match(/%$/)
          ) {
            width = 100 * widthAttribute.numValue();
            height = 100 * heightAttribute.numValue();
            sizeMode = TexturePattern.SizeMode.Percent;
          } else {
            const bounds = element.getBoundingBox() as SvgBounds;
            width = bounds.width();
            height = bounds.height();
          }
        }
        const texturePattern = new TexturePattern(
          texture as ConstructorParameters<typeof TexturePattern>[0],
          TexturePattern.RepeatMode.Both,
        );
        texturePattern.setWidth(width);
        texturePattern.setHeight(height);
        texturePattern.setSizeMode(sizeMode);
        pattern = texturePattern;
      }
      done({ color: pattern, opacity: null });
    });
  }
}

/**
 * A gradient stop (svg.Element.stop): offset clamped to 0-1, and the color
 * with its stop-opacity. A stop without a valid stop-color is black. The
 * old code then lost the stop-opacity too, so a transparent stop without a
 * color came out as opaque black (BUGS-FIXED.md "BUG-178 Gradient stops
 * without a color are opaque").
 */
export class SvgStop extends SvgElementBase {
  offset: number;

  constructor(svg: SvgParser, node?: SvgDomNode) {
    super(svg, node);
    this.offset = Math.min(1, Math.max(0, this.attribute("offset").numValue()));
  }

  /** [color, opacity]. */
  color(): [RGBColor, number] {
    const own = this.style("stop-color", false, true);
    const value = /^currentcolor$/i.test(String(own.value)) ? this.style("color").value : own.value;
    const [color, parsedAlpha] = getColor(String(value)) ?? [RGBColor.BLACK, 1];
    // rgb() and hsl() come back with an alpha of 100.
    const alpha = Math.min(1, parsedAlpha);
    const opacity = this.style("stop-opacity", false, true);
    return [color, opacity.hasValue() ? alpha * opacity.numValue() : alpha];
  }
}

/**
 * svg.Element.GradientBase: the stops and geometry of a gradient (its own,
 * or those of the gradients its href names) as a Gravit gradient, once the
 * element using it is ready.
 *
 * Gravit paints gradients in the unit square of the element's box, so the
 * SVG's gradient space (box fractions or user space, with its
 * gradientTransform) is mapped into that square. The old code approximated
 * this per case and was off for most gradients that weren't horizontal or
 * on a square box (BUGS-FIXED.md "BUG-179 Imported gradients have the wrong
 * direction, length or position").
 */
export class SvgGradientBase extends SvgElementBase implements FillDefinition {
  stops: SvgStop[] = [];

  constructor(svg: SvgParser, node?: SvgDomNode) {
    super(svg, node);
    for (const child of this.children) {
      if (child instanceof SvgStop) {
        if (Number.isNaN(child.offset)) child.offset = 0;
        this.stops.push(child);
      }
    }
  }

  /** This gradient and the ones its href leads to, each once. */
  private chain(): SvgGradientBase[] {
    const chain: SvgGradientBase[] = [this];
    for (;;) {
      const href = (chain[chain.length - 1] as SvgGradientBase).getHrefAttribute();
      const next = href.hasValue() ? href.getDefinition() : null;
      if (!(next instanceof SvgGradientBase) || chain.includes(next)) return chain;
      chain.push(next);
    }
  }

  /** The attribute of the first gradient in the chain that has it, else `fallback`. */
  protected gradientAttribute(name: string, fallback: string): SvgProperty {
    for (const gradient of this.chain()) {
      if (gradient.attribute(name).hasValue()) return gradient.attribute(name);
    }
    return this.svg.property(name, fallback);
  }

  protected usesBoxUnits(): boolean {
    return "userSpaceOnUse" !== this.gradientAttribute("gradientUnits", "").value;
  }

  /** From gradient space to the unit square of the box Gravit paints `element` in; null if flat. */
  private toUnitSquare(element: SvgRenderedElementBase): Transform | null {
    const context: SceneContext = { transform: new Transform() };
    const own = this.gradientAttribute("gradientTransform", "");
    if (own.hasValue()) new SvgTransform(this.svg, own.value as string).apply(context);
    const paintBox = element.getPaintBox() as SvgBounds;
    const box = element.getAbsoluteBoundingBox() as SvgBounds;
    const boxUnits = this.usesBoxUnits();
    let transform = context.transform;
    if (!boxUnits || !paintBox.equals(box)) {
      if (boxUnits) transform = transform.multiplied(unitSquareTo(box));
      const inverse = unitSquareTo(paintBox).inverted();
      if (!inverse) return null;
      transform = transform.multiplied(inverse);
    }
    return transform.invertible() ? transform : null;
  }

  /** The gradient, given its space's transform to the unit square, or null for a solid one. */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- implemented by the gradients
  protected buildGradient(toUnit: Transform, stops: GradientStopSpec[]): unknown {
    throw new Error("svg.Element.GradientBase.buildGradient: virtual method");
  }

  createFill(element: SvgRenderedElementBase, done: (fill: FillStyle) => void): void {
    whenReady(element, () => {
      const source = this.chain().find((gradient) => gradient.stops.length);
      if (!source) {
        done({ color: null, opacity: null });
        return;
      }
      let last = 0;
      const stops = source.stops.map((stop): GradientStopSpec => {
        // An offset below the one before it counts as that one.
        last = Math.max(last, stop.offset);
        const [color, opacity] = stop.color();
        return { position: last, color, opacity };
      });
      const toUnit = this.toUnitSquare(element);
      const gradient = toUnit && this.buildGradient(toUnit, stops);
      const end = stops[stops.length - 1] as GradientStopSpec;
      // A gradient without length has the color of its last stop.
      if (gradient) done({ color: gradient, opacity: null });
      else done({ color: end.color, opacity: end.opacity });
    });
  }
}

interface GradientStopSpec {
  position: number;
  color: RGBColor;
  opacity: number;
}

/** The transform of the unit square onto the box. */
function unitSquareTo(box: SvgBounds): Transform {
  // The box of a straight line has no height or width; 1 keeps it invertible.
  return Transform.getNativeRectTransformation(
    new Rect(box.x(), box.y(), box.width() || 1, box.height() || 1),
  );
}

/** svg.Element.linearGradient. */
export class SvgLinearGradient extends SvgGradientBase {
  protected override buildGradient(toUnit: Transform, stops: GradientStopSpec[]): unknown {
    const boxUnits = this.usesBoxUnits();
    const read = (name: string, fallback: string, axis: string) => {
      const attribute = this.gradientAttribute(name, fallback);
      return boxUnits ? attribute.numValue() : attribute.toPixels(axis);
    };
    const x1 = read("x1", "0%", "x");
    const y1 = read("y1", "0%", "y");
    const dx = read("x2", "100%", "x") - x1;
    const dy = read("y2", "0%", "y") - y1;
    const length = dx * dx + dy * dy;
    if (!length) return null;
    // The colors run along the gradient of t(p) = (p - p1) . d / |d|^2. In
    // the unit square that isn't the mapped line when the mapping skews or
    // stretches, so t itself is mapped, and the line follows from it.
    const m = (toUnit.inverted() as Transform).getMatrix() as [
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    const gx = (dx * m[0] + dy * m[1]) / length;
    const gy = (dx * m[2] + dy * m[3]) / length;
    const steepness = gx * gx + gy * gy;
    const vx = gx / steepness;
    const vy = gy / steepness;
    const start = toUnit.mapPoint(new Point(x1, y1));
    let startX = start.getX();
    let startY = start.getY();
    if (boxUnits) {
      // Through the middle of the box, where Gravit's own gradients lie; moving
      // the line sideways doesn't change the colors.
      const along = (0.5 - startX) * gx + (0.5 - startY) * gy;
      startX = 0.5 - along * vx;
      startY = 0.5 - along * vy;
    }
    return new LinearGradient(
      stops,
      Math.sqrt(vx * vx + vy * vy),
      Math.atan2(vy, vx),
      startX,
      startY,
    );
  }
}

/**
 * svg.Element.radialGradient. A circle that isn't one in the unit square
 * (user space units on a box that isn't square, a gradientTransform) gets
 * its shape from the Gravit gradient's transform.
 */
export class SvgRadialGradient extends SvgGradientBase {
  protected override buildGradient(toUnit: Transform, stops: GradientStopSpec[]): unknown {
    const boxUnits = this.usesBoxUnits();
    const read = (name: string, fallback: SvgProperty | string, axis?: string) => {
      const attribute = this.gradientAttribute(
        name,
        "string" === typeof fallback ? fallback : (fallback.value as string),
      );
      return boxUnits ? attribute.numValue() : attribute.toPixels(axis);
    };
    const cx = read("cx", "50%", "x");
    const cy = read("cy", "50%", "y");
    const radius = read("r", "50%");
    if (!(radius > 0)) return null;
    let fx = read("fx", this.gradientAttribute("cx", "50%"), "x") - cx;
    let fy = read("fy", this.gradientAttribute("cy", "50%"), "y") - cy;
    // A focus outside the circle lies on its edge.
    const distance = Math.sqrt(fx * fx + fy * fy);
    if (distance > radius) {
      fx *= radius / distance;
      fy *= radius / distance;
    }
    const m = toUnit.getMatrix() as [number, number, number, number, number, number];
    const factor = Math.sqrt(m[0] * m[0] + m[1] * m[1]);
    const center = toUnit.mapPoint(new Point(cx, cy));
    const x = center.getX();
    const y = center.getY();
    const shape = new Transform(1, 0, 0, 1, -x, -y)
      .multiplied(new Transform(m[0] / factor, m[1] / factor, m[2] / factor, m[3] / factor, 0, 0))
      .multiplied(new Transform(1, 0, 0, 1, x, y));
    return new RadialGradient(
      stops,
      radius * factor,
      x + fx * factor,
      y + fy * factor,
      x,
      y,
      shape.isIdentity() ? null : shape,
    );
  }
}

// ---------------------------------------------------------------------------
// SVG fonts (kept as definitions; the text import doesn't use them)

export class SvgFontFace extends SvgElementBase {
  ascent: PropertyValue;
  descent: PropertyValue;
  unitsPerEm: number;

  constructor(svg: SvgParser, node?: SvgDomNode) {
    super(svg, node);
    this.ascent = this.attribute("ascent").value;
    this.descent = this.attribute("descent").value;
    this.unitsPerEm = this.attribute("units-per-em").numValue();
  }
}

export class SvgMissingGlyph extends SvgPath {
  horizAdvX = 0;
}

export class SvgGlyph extends SvgPath {
  horizAdvX: number;
  unicode: PropertyValue;
  arabicForm: PropertyValue;

  constructor(svg: SvgParser, node?: SvgDomNode) {
    super(svg, node);
    this.horizAdvX = this.attribute("horiz-adv-x").numValue();
    this.unicode = this.attribute("unicode").value;
    this.arabicForm = this.attribute("arabic-form").value;
  }
}

/** svg.Element.font: registers itself under its font-face's family. */
export class SvgFont extends SvgElementBase {
  horizAdvX: number;
  isRTL = false;
  isArabic = false;
  fontFace: SvgElementBase | null = null;
  missingGlyph: SvgElementBase | null = null;
  glyphs: Record<string, SvgGlyph | Record<string, SvgGlyph>> = {};

  constructor(svg: SvgParser, node?: SvgDomNode) {
    super(svg, node);
    this.horizAdvX = this.attribute("horiz-adv-x").numValue();
    for (const child of this.children) {
      if ("font-face" == child.type) {
        this.fontFace = child;
        if (child.style("font-family").hasValue()) {
          svg.Definitions[child.style("font-family").value] = this;
        }
      } else if ("missing-glyph" == child.type) {
        this.missingGlyph = child;
      } else if ("glyph" == child.type) {
        const glyph = child as SvgGlyph;
        if ("" != glyph.arabicForm) {
          this.isRTL = true;
          this.isArabic = true;
          if (void 0 === this.glyphs[glyph.unicode]) this.glyphs[glyph.unicode] = {};
          (this.glyphs[glyph.unicode] as Record<string, SvgGlyph>)[glyph.arabicForm] = glyph;
        } else {
          this.glyphs[glyph.unicode] = glyph;
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Text

/**
 * svg.Element.TextElementBase: a text part that becomes a Gravit text.
 * Once laid out (ready) it resolves its promise, which lets gradients
 * and patterns measure it.
 */
export class SvgTextElementBase extends SvgPromiseCapability {
  bbox: Rect | null = null;
  element: Text | null = null;
  /** Where its top left corner is in the <text>. */
  origin = new SvgPoint(0, 0);

  getText(): string | undefined {
    return undefined;
  }

  /** The <text> or text part this one is in. */
  private get outerText(): SvgTextElementBase | null {
    return this.parent instanceof SvgTextElementBase ? this.parent : null;
  }

  // Each part of a text is a node of its own, which has the transform, name
  // and attributes of the text around it.
  override ownTransform(): Transform {
    return this.outerText ? this.outerText.ownTransform() : super.ownTransform();
  }

  protected override nodeName(): PropertyValue {
    return super.nodeName() || (this.outerText?.nodeName() ?? "");
  }

  protected override keptAttribute(name: string): SvgProperty {
    const own = super.keptAttribute(name);
    return own.hasValue() || !this.outerText ? own : this.outerText.keptAttribute(name);
  }

  /** Lets the gradients on this text go on; its place is known now. */
  ready(): void {
    if (this.element) this.resolve();
  }

  /**
   * The box of the laid out text in the coordinates of the <text>. It is laid
   * out in a workspace of its own, since without one it keeps the size of the
   * default font.
   */
  layOut(): void {
    const { element } = this;
    if (!element || this.bbox) return;
    if (!element._workspace) {
      const workspace = new Workspace();
      workspace._fontManager = this.svg.fontManager;
      element._setWorkspace(workspace);
      element.repaint();
    }
    const box = element.getSourceBBox();
    this.bbox = box && box.translated(this.origin.x, this.origin.y);
  }

  /** A part of a text fades with the text it's in. */
  override ownOpacity(): number | null {
    const own = super.ownOpacity();
    const outer = this.outerText?.partOpacity() ?? null;
    return null === own || null === outer ? (own ?? outer) : own * outer;
  }

  /** The opacity the parts of this element take over. */
  protected partOpacity(): number | null {
    return this.ownOpacity();
  }

  override getBoundingBox(): SvgBounds | null {
    this.layOut();
    const box = this.bbox;
    return box
      ? new SvgBounds(box.getX(), box.getY(), box.getWidth(), box.getHeight())
      : new SvgBounds(0, 0, 0, 0);
  }
}

/** "bold" -> 700 and so on through GFont.Weight's names; numbers as numbers. */
function parseFontWeight(weight: string): number {
  if (isNaN(weight as unknown as number)) {
    if ("inherit" !== weight && "normal" !== weight) {
      const names = Object.keys(Font.Weight);
      for (const name of names) {
        if (name.toLowerCase() === weight.toLowerCase()) {
          return (Font.Weight as Record<string, number>)[name] as number;
        }
      }
    }
    return Font.Weight.Regular;
  }
  return parseInt(weight);
}

function parseFontStyle(style: string): string {
  return "normal" === style ? Font.Style.Normal : Font.Style.Italic;
}

/**
 * A font-family entry as the font provider gets it: quotes and the
 * first space removed, a "-Weight" suffix dropped, then camel case and
 * digits split into words ("OpenSans-Bold" -> "Open Sans").
 */
export function cleanFontFamily(family: string): string {
  family = family.replace(/["']/g, "").replace(" ", "").trim();
  const dash = family.indexOf("-");
  if (-1 !== dash) {
    const suffix = family.substring(dash + 1, family.length).trim();
    if ((Font.Weight as Record<string, number>)[suffix] || "normal" === suffix.toLowerCase()) {
      family = family.substring(0, dash).trim();
    }
  }
  return family
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .replace(/([a-z])([0-9])/gi, "$1 $2")
    .replace(/([0-9])([a-z])/gi, "$1 $2")
    .trim();
}

/** The fields of a font query on its prototype, as the old code made them (Object.create). */
function fontQuery(fields: FontQuery): FontQuery {
  return Object.create(fields) as FontQuery;
}

/** A piece of a text with one style, and where it goes. */
interface TextRun {
  span: SvgTspan;
  text: string;
  /** Its shift from the end of the run before it. */
  dx: number;
  dy: number;
  /** Known once its font is there. */
  element: Text | null;
  width: number;
  ascent: number;
}

/** Runs that follow each other from one position. */
interface TextChunk {
  /** null goes on where the chunk before it ends. */
  x: number | null;
  y: number | null;
  runs: TextRun[];
}

/**
 * svg.Element.text: one Gravit text for each piece with its own style, in a
 * group when there are several. They are placed next to each other once all
 * their fonts are known. The old code gave a tspan its own x and y only, so
 * one without them ended up in the corner of the page, and text after a
 * tspan was added to it (BUGS-FIXED.md "BUG-197 Parts of a text land in the
 * corner of the page").
 */
export class SvgText extends SvgTextElementBase {
  private runs: TextRun[] = [];
  private isGrouped = false;

  protected override partOpacity(): number | null {
    return this.isGrouped ? null : this.ownOpacity();
  }

  override toScene(stack: SceneContext[]): SceneResult {
    const chunks: TextChunk[] = [];
    const paths: { path: SvgTextPath; runs: TextRun[] }[] = [];
    this.runs = [];
    this.collect(this, chunks, paths);
    trimRuns(chunks.map((chunk) => chunk.runs));
    for (const { runs } of paths) trimRuns([runs]);
    this.runs = this.runs.filter((run) => run.text);
    if (!this.runs.length) return [];
    const looksAsWhole =
      this.isWrapped() || !!this.blendMode() || this.style("filter", false, true).hasValue();
    this.isGrouped = this.runs.length > 1 || looksAsWhole || paths.length > 0;
    let missing = this.runs.length;
    const measured = () => {
      if (--missing) return;
      this.place(chunks);
      for (const { path, runs } of paths) this.placeOnPath(path, runs);
      for (const run of this.runs) run.span.ready();
    };
    const parent = stack[stack.length - 1];
    const context: SceneContext = { transform: parent ? parent.transform : new Transform() };
    const texts = this.runs.map((run) => {
      const text = new Text();
      run.element = text;
      run.span.element = text;
      text.setProperty("_tfi", run.span.fontSize());
      const spacing = run.span.letterSpacing();
      if (spacing) text.setProperty("_tcs", spacing);
      if (run.span.isDecorated("underline")) text.setProperty("_tdu", true);
      if (run.span.isDecorated("line-through")) text.setProperty("_tds", true);
      text.setText(run.text);
      text.setProperty("sc", true);
      return importNode(text);
    });
    // Loaded before the settings, which carry a text that is in place along.
    for (const run of this.runs) this.loadFont(run, measured);
    const guides: ImportNode[] = [];
    for (const { path, runs } of paths) {
      const target = path.getHrefAttribute().getDefinition() as SvgElementBase;
      const id = target.attribute("id").getValue() as string;
      const guide = this.guideFor(target, id, context);
      if (guide) guides.push(guide);
      const offset = path.attribute("startOffset").toPixels("x");
      for (const run of runs.filter((run) => run.text)) {
        (run.element as Text).setProperties(
          ["tpths", "tpthl"],
          [TLPathTextTransformer.OUTSIDE, offset],
        );
        this.svg.addReference(id, run.element as Text);
      }
    }
    this.runs.forEach((run, i) => {
      run.span.setSceneContext({ transform: context.transform }, texts[i] as ImportNode);
    });
    if (!this.isGrouped) return texts;
    const group = importNode(new Group());
    for (const item of guides.concat(texts)) group.appendChild(item);
    if (this.nodeName()) group.setProperty("name", this.nodeName());
    const opacity = this.ownOpacity();
    if (null !== opacity) group.setProperty("_stop", opacity);
    return this.finishNode({ transform: this.ownTransform().multiplied(context.transform) }, group);
  }

  /**
   * A path without paint for the text to follow, when the one it names isn't
   * drawn itself because it is in <defs>. Texts on the same path share it.
   */
  private guideFor(target: SvgElementBase, id: string, context: SceneContext): ImportNode | null {
    let parent: SvgElementBase | undefined = target;
    while (parent && !(parent instanceof SvgDefs || parent instanceof SvgSymbol)) {
      parent = parent.parent;
    }
    if (!parent || this.svg.References[id]) return null;
    const guide = target
      .clone()
      .toScene([{ transform: this.ownTransform().multiplied(context.transform) }]);
    if (!guide || Array.isArray(guide) || !guide.hasMixin(Stylable)) return null;
    clearLook(guide);
    guide.setProperty("name", id);
    return guide;
  }

  protected override localBox(context: SceneContext, node: ImportNode): SvgBounds | null {
    return contentBox(context, node);
  }

  /** The runs below `element`, a new chunk at every x or y. */
  private collect(
    element: SvgElementBase,
    chunks: TextChunk[],
    paths: { path: SvgTextPath; runs: TextRun[] }[],
    pathRuns?: TextRun[],
  ): void {
    const position = { x: null as number | null, y: null as number | null, dx: 0, dy: 0 };
    const read = (name: "x" | "y") =>
      element.attribute(name).hasValue() ? element.attribute(name).toPixels(name) : null;
    position.x = read("x");
    position.y = read("y");
    position.dx = element.attribute("dx").toPixels("x");
    position.dy = element.attribute("dy").toPixels("y");
    if (!pathRuns && (null !== position.x || null !== position.y || !chunks.length)) {
      chunks.push({ x: position.x, y: position.y, runs: [] });
    }
    const runs = pathRuns ?? (chunks[chunks.length - 1] as TextChunk).runs;
    // A shift applies to the first text in the element.
    const shift: TextRun = {
      span: element as SvgTspan,
      text: "",
      dx: position.dx,
      dy: position.dy,
      element: null,
      width: 0,
      ascent: 0,
    };
    if (position.dx || position.dy) runs.push(shift);
    for (const child of element.children) {
      if (child instanceof SvgTextPath) {
        const target = child.getHrefAttribute().hasValue()
          ? child.getHrefAttribute().getDefinition()
          : null;
        const own: TextRun[] = [];
        this.collect(child, chunks, paths, own);
        if (target instanceof SvgElementBase) paths.push({ path: child, runs: own });
      } else if (child instanceof SvgTspan && child.isPlain) {
        const run: TextRun = {
          span: child,
          text: child.text,
          dx: 0,
          dy: 0,
          element: null,
          width: 0,
          ascent: 0,
        };
        (pathRuns ?? (chunks[chunks.length - 1] as TextChunk).runs).push(run);
        this.runs.push(run);
      } else if (child instanceof SvgTspan) this.collect(child, chunks, paths, pathRuns);
    }
  }

  /** Finds the run's font with the provider, then measures the run. */
  private loadFont(run: TextRun, measured: () => void): void {
    const { span } = run;
    const { svg } = this;
    const text = run.element as Text;
    const size = span.fontSize();
    const defaultFont = svg.fontManager.getDefaultFont() as Font;
    const done = (font: Font) => {
      if (font.isResolved()) {
        const css = [
          "font:",
          font.getStyle() === Font.Style.Normal ? "normal" : "italic",
          font.getWeight(),
          size + "px",
          font.getFamily(),
        ].join(" ");
        const metrics: { ascent?: number; width?: number } = openTypeMeasure(run.text, css) ?? {};
        run.width = (metrics.width ?? 0) + span.letterSpacing() * [...run.text].length;
        run.ascent = metrics.ascent || size;
      } else run.ascent = size;
      measured();
    };
    const setFont = (family: string, weight: number, style: string) => {
      text.setProperties(["_tff", "_tfw", "_tfs"], [family, weight, style]);
      let font = svg.fontManager.getFont(family, style as never, weight) as Font;
      if (font.isFailed()) font = defaultFont;
      if (font.isResolved()) done(font);
      else svg.addFontToResolve(font, done);
    };
    const weight = span.style("font-weight").hasValue()
      ? parseFontWeight(String(span.style("font-weight").value))
      : Font.Weight.Regular;
    const style = span.style("font-style").hasValue()
      ? parseFontStyle(String(span.style("font-style").value))
      : Font.Style.Normal;
    const names = String(span.style("font-family").value).split(",");
    const families = names.map(cleanFontFamily).filter((family) => family);
    if (!families.length) {
      setFont(defaultFont.getFamily(), weight, style);
      return;
    }
    const queries = families.concat(families.map(() => defaultFont.getFamily()));
    const ask = () => {
      const fontFamily = queries.shift();
      if (undefined === fontFamily) {
        setFont(names[0] as string, weight, style);
        return;
      }
      svg.fontProvider.queryFirst(
        fontQuery({ text, fontFamily, fontWeight: weight, fontStyle: style, node: span }),
        (answer) => {
          if (answer) setFont(answer.family, answer.weight, answer.style);
          else ask();
        },
      );
    };
    ask();
  }

  /** Puts the runs of each chunk side by side, on its baseline and anchor. */
  private place(chunks: readonly TextChunk[]): void {
    let x = 0;
    let y = 0;
    for (const chunk of chunks) {
      x = chunk.x ?? x;
      y = chunk.y ?? y;
      const first = chunk.runs.find((run) => run.text);
      if (!first) continue;
      const anchor = first.span.style("text-anchor").value;
      const length = chunk.runs.reduce((sum, run) => sum + run.dx + run.width, 0);
      if ("middle" === anchor) x -= length / 2;
      else if ("end" === anchor) x -= length;
      for (const run of chunk.runs) {
        x += run.dx;
        y += run.dy;
        const text = run.element;
        run.span.origin = new SvgPoint(x, y - run.ascent);
        if (text) {
          // Under the transform it has from the elements around it.
          text.setTransform(
            new Transform()
              .translated(x, y - run.ascent)
              .multiplied(text.getTransform() ?? new Transform()),
          );
        }
        x += run.width;
      }
    }
  }

  /** The runs on a path start where the one before them ends. */
  private placeOnPath(path: SvgTextPath, runs: readonly TextRun[]): void {
    let offset = path.attribute("startOffset").toPixels("x");
    for (const run of runs) {
      offset += run.dx;
      if (run.element && offset) run.element.setProperty("tpthl", offset);
      offset += run.width;
    }
  }

  override getBoundingBox(): SvgBounds | null {
    let united: Rect | null = null;
    for (const { span } of this.runs) {
      span.layOut();
      if (span.bbox && !span.bbox.isEmpty()) united = united ? united.united(span.bbox) : span.bbox;
    }
    return united
      ? new SvgBounds(united.getX(), united.getY(), united.getWidth(), united.getHeight())
      : super.getBoundingBox();
  }

  override createSceneNode(): CreatedNode {
    return null;
  }
}
Object.defineProperty(SvgText.prototype, "captureTextNodes", { value: true, writable: true });

/**
 * Collapses white space over all runs of a line, as browsers do: one space
 * between words, none at the ends. xml:space="preserve" keeps it.
 */
function trimRuns(lines: readonly TextRun[][]): void {
  for (const runs of lines) {
    let last: TextRun | null = null;
    for (const run of runs) {
      if (!run.text) continue;
      if (run.span.keepsSpaces()) {
        run.text = run.text.replace(/[\t\r\n]/g, " ");
        last = null;
        continue;
      }
      run.text = run.text.replace(/\s+/g, " ");
      if (last ? last.text.endsWith(" ") : run === runs.find((other) => other.text)) {
        run.text = run.text.replace(/^ /, "");
      }
      if (run.text) last = run;
    }
    if (last) last.text = last.text.replace(/ $/, "");
  }
}

/**
 * svg.Element.tspan: a run of text. On a path (a referenced text), the
 * font size takes the transform's scale.
 */
export class SvgTspan extends SvgTextElementBase {
  text: string;

  constructor(svg: SvgParser, node?: SvgDomNode) {
    super(svg, node);
    const source = node as SvgDomNode;
    this.text = source.nodeValue || source.text || source.textContent || "";
  }

  /** A piece of plain text, not an element. */
  get isPlain(): boolean {
    return 1 !== this.node?.nodeType;
  }

  override getText(): string {
    return this.text;
  }

  fontSize(): number {
    return this.style("font-size").toPixels() || 16;
  }

  letterSpacing(): number {
    return this.style("letter-spacing").toPixels() || 0;
  }

  /** Whether this text or the one around it is underlined or struck through. */
  isDecorated(line: string): boolean {
    for (let element = this.parent; element; element = element.parent) {
      const value = ["text-decoration", "text-decoration-line"]
        .map((name) => element?.style(name, false, true).value)
        .join(" ");
      if (value.includes(line)) return true;
      if (element instanceof SvgText) break;
    }
    return false;
  }

  keepsSpaces(): boolean {
    const space = (element: SvgElementBase | undefined): PropertyValue =>
      element
        ? (element.attribute("xml:space").valueOrDefault(null) ?? space(element.parent))
        : "default";
    return (
      "preserve" === space(this) ||
      /^(pre|break-spaces)/.test(String(this.style("white-space").value))
    );
  }

  override setSceneContext(context: SceneContext, node?: ImportNode | null): void {
    super.setSceneContext(context, node);
    if (this.svg.isReferenced(node)) {
      const text = node as ImportNode;
      const transform = text.getTransform();
      if (transform && !transform.isIdentity()) {
        text.setProperty("_tfi", (text.getProperty("_tfi") as number) * transform.getScaleFactor());
      }
    }
  }

  override getAbsoluteBoundingBox(): SvgBounds | null {
    let text = this.parent;
    while (text && !(text instanceof SvgText)) text = text.parent;
    return text instanceof SvgText ? text.getBoundingBox() : this.getBoundingBox();
  }
}
Object.defineProperty(SvgTspan.prototype, "captureTextNodes", { value: true, writable: true });

export class SvgTextPath extends SvgTextElementBase {}
Object.defineProperty(SvgTextPath.prototype, "captureTextNodes", { value: true, writable: true });

/** svg.Element.tref: the text of the referenced element's first child (never imported, see SvgText). */
export class SvgTref extends SvgTextElementBase {
  override getText(): string | undefined {
    const definition = this.getHrefAttribute().getDefinition<SvgElementBase>();
    if (null != definition) return (definition.children[0] as SvgTextElementBase).getText();
    return undefined;
  }
}

/**
 * svg.Element.a: with only text inside, a text part; otherwise a group
 * (then it has none of a text part's promise or methods and throws
 * where they are used).
 */
export class SvgAnchor extends SvgTextElementBase {
  hasText: boolean;
  text: string;

  constructor(svg: SvgParser, node?: SvgDomNode) {
    super(svg, node);
    const source = node as SvgDomNode;
    let hasText = true;
    for (let i = 0; i < source.childNodes.length; i++) {
      if (3 != (source.childNodes[i] as SvgDomNode).nodeType) hasText = false;
    }
    this.hasText = hasText;
    if (!hasText) {
      this.promise = undefined;
      this.promiseCapability = undefined;
    }
    this.text = hasText ? ((source.childNodes[0] as SvgDomNode).nodeValue as string) : "";
  }

  override getText(): string {
    return this.text;
  }

  override createSceneNode(): ImportNode | null {
    return this.hasText ? null : importNode(new Group());
  }

  override ready(): void {
    if (!this.hasText) throw new TypeError("ready is not a function");
    super.ready();
  }

  override getBoundingBox(): SvgBounds | null {
    if (!this.hasText) throw new Error("getBoundingBox: unimplemented");
    return super.getBoundingBox();
  }
}

// ---------------------------------------------------------------------------
// Images, groups, symbols, styles, use

/**
 * svg.Element.image: a Gravit image of the href, sized to width and
 * height once it has loaded (or failed); then its status listener comes
 * off. The old code removed `this` instead of the listener, so every
 * later load, such as Replace Image, scaled the image again (BUGS-FIXED.md
 * "BUG-082 The image size listener of an imported image is never
 * removed").
 */
export class SvgImage extends SvgRect {
  loaded: boolean | undefined;
  img: string | undefined;

  constructor(svg: SvgParser, node?: SvgDomNode) {
    super(svg, node);
    const href = this.getHrefAttribute().value as string;
    if ("" != href) {
      const isSvg = href.match(/\.svg$/);
      svg.Images.push(this);
      this.loaded = false;
      if (isSvg) {
        this.img = svg.ajax(href);
        this.loaded = true;
      }
      // Dropped: canvg also loaded every other href into an <img> for
      // drawing (with crossOrigin "Anonymous" when the `useCORS` option
      // was set), logged 'ERROR: image "<href>" not found' through
      // opts.log when it failed, and set `loaded` to true either way.
      // Nothing reads `img` or `loaded` for those images (the scene image
      // loads its URL itself), so only that second request and the log
      // line are gone, and `loaded` stays false.
    }
  }

  override createSceneNode(): ImportNode | null {
    const image = new Image();
    image.setProperty("url", this.getHrefAttribute().value);
    const x = this.attribute("x").toPixels("x");
    const y = this.attribute("y").toPixels("y");
    const length = (name: string, axis: string) => {
      const attribute = this.attribute(name);
      return attribute.hasValue() && "auto" !== attribute.value ? attribute.toPixels(axis) : null;
    };
    const ownWidth = length("width", "x");
    const ownHeight = length("height", "y");
    const width = ownWidth ?? 0;
    const height = ownHeight ?? 0;
    let rx = this.attribute("rx").toPixels("x");
    let ry = this.attribute("ry").toPixels("y");
    if (this.attribute("rx").hasValue() && !this.attribute("ry").hasValue()) ry = rx;
    if (this.attribute("ry").hasValue() && !this.attribute("rx").hasValue()) rx = ry;
    rx = Math.min(rx, width / 2);
    ry = Math.min(ry, height / 2);
    image.setProperties(["tl_sx", "tl_sy"], [rx, ry]);
    const fit = (event?: { image: Image | null }) => {
      if (event) {
        const status = (event.image as Image).getStatus();
        if (status !== Image.ImageStatus.Loaded && status !== Image.ImageStatus.Error) return;
        image.removeEventListener(Image.StatusEvent, fit);
      }
      this.fitPicture(image, x, y, ownWidth, ownHeight);
    };
    if (image.getStatus() === Image.ImageStatus.Loaded) fit();
    else if (image.getStatus() !== Image.ImageStatus.Error) {
      image.addEventListener(Image.StatusEvent, fit);
    }
    this._bbox = new SvgBounds(x, y, width, height);
    return importNode(image);
  }

  /**
   * Places the picture by preserveAspectRatio: whole and centered by default,
   * stretched ("none") or cropped ("slice"). Without a width or height it has
   * its own size. The old code always stretched it (BUGS-FIXED.md "BUG-192
   * Imported images are stretched or missing").
   */
  private fitPicture(
    image: Image,
    x: number,
    y: number,
    ownWidth: number | null,
    ownHeight: number | null,
  ): void {
    const pictureWidth = (image.$iw as number) || 1;
    const pictureHeight = (image.$ih as number) || 1;
    const width =
      ownWidth ?? (null === ownHeight ? pictureWidth : (ownHeight * pictureWidth) / pictureHeight);
    const height = ownHeight ?? (width * pictureHeight) / pictureWidth;
    const [align = "xMidYMid", fit] = compressSpaces(
      trim(String(this.attribute("preserveAspectRatio").valueOrDefault("xMidYMid meet"))),
    ).split(" ");
    let scaleX = width / pictureWidth;
    let scaleY = height / pictureHeight;
    let left = 0;
    let top = 0;
    if ("none" !== align) {
      scaleX = scaleY = "slice" === fit ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
      const share = (part: string) =>
        align.includes(part + "Min") ? 0 : align.includes(part + "Max") ? 1 : 0.5;
      left = (width - pictureWidth * scaleX) * share("x");
      top = (height - pictureHeight * scaleY) * share("Y");
    }
    const transform = (
      (image.getProperty("trf") as Transform | null) || new Transform()
    ).preMultiplied(new Transform(scaleX, 0, 0, scaleY, x + left, y + top));
    const names = ["trf", "itrf"];
    const values: unknown[] = [transform, transform];
    if ("slice" === fit && "none" !== align && scaleX > 0) {
      // The part of the picture that shows, in its own pixels.
      names.push("px", "py", "pw", "ph");
      values.push(-left / scaleX, -top / scaleY, width / scaleX, height / scaleY);
    }
    image.setProperties(names, values);
  }
}

/** The box of a node's content in the element's own coordinates. */
function contentBox(context: SceneContext, node: ImportNode): SvgBounds | null {
  const box = (node as unknown as Group).getPreTransformRect(context.transform);
  return box ? new SvgBounds(box.getX(), box.getY(), box.getWidth(), box.getHeight()) : null;
}

export class SvgG extends SvgRenderedElementBase {
  protected override localBox(context: SceneContext, node: ImportNode): SvgBounds | null {
    return contentBox(context, node);
  }

  /** Inkscape keeps the name its layers panel shows apart from the id. */
  protected override nodeName(): PropertyValue {
    const label = this.attribute("inkscape:label");
    return label.hasValue() ? label.value : super.nodeName();
  }

  override createSceneNode(): ImportNode | null {
    return importNode(new Group());
  }
}

/**
 * svg.Element.symbol: like a nested <svg>, but only as the copy a <use>
 * makes; on its own it isn't drawn. The old code imported the symbol's first
 * shape only, also without a use (BUGS-FIXED.md "BUG-191 Copies of groups
 * and symbols land in the wrong place").
 */
export class SvgSymbol extends SvgSvg {
  isInstance = false;

  override toScene(stack: SceneContext[], target?: ImportNode | null): SceneResult {
    return this.isInstance ? super.toScene(stack, target) : null;
  }
}

/** svg.Element.style: its rules, unless the parser has read them already. */
export class SvgStyle extends SvgElementBase {
  constructor(svg: SvgParser, node?: SvgDomNode) {
    super(svg, node);
    if (node) svg.addStyleSheet(node);
  }
}

/** Whether a group adds nothing to its only child. */
function isPlainGroup(group: Group): boolean {
  const node = importNode(group);
  const effects = node.getEffects();
  return (
    1 === group.getChildren().length &&
    1 === node.getProperty("_stop") &&
    PaintCanvas.BlendMode.Normal === node.getProperty("_sbl") &&
    false !== node.getProperty("vis") &&
    !(effects && effects.getChildren().length)
  );
}

/**
 * svg.Element.use: a group with the use's settings around a fresh copy of
 * the referenced element, which inherits from the use. A group that only
 * holds one node gives way to it. The old code put the use's settings and
 * position on the copy itself, which left the content of a copied group
 * where it was (BUGS-FIXED.md "BUG-191 Copies of groups and symbols land in
 * the wrong place").
 */
export class SvgUse extends SvgRenderedElementBase {
  override ownTransform(): Transform {
    return new Transform()
      .translated(this.attribute("x").toPixels("x"), this.attribute("y").toPixels("y"))
      .multiplied(super.ownTransform());
  }

  override createSceneNode(): ImportNode | null {
    return importNode(new Group());
  }

  override toScene(stack: SceneContext[], target?: ImportNode | null): SceneResult {
    const definition = this.getHrefAttribute().hasValue()
      ? this.getHrefAttribute().getDefinition()
      : null;
    if (!(definition instanceof SvgElementBase)) return null;
    const open = this.svg.openUses;
    if (open.includes(definition)) return null;
    const instance = definition.clone();
    instance.parent = this;
    if (instance instanceof SvgSymbol) instance.isInstance = true;
    if (instance instanceof SvgSvg) {
      for (const name of ["width", "height"]) {
        if (this.attribute(name).hasValue()) instance.attributes[name] = this.attribute(name);
      }
    }
    this.children = [instance];
    open.push(definition);
    try {
      const node = super.toScene(stack, target) as ImportNode | null;
      return node instanceof Group && !target ? this.unwrapped(node) : node;
    } finally {
      open.pop();
      this.children = [];
    }
  }

  /** The only node in plain groups, with the use's name. */
  private unwrapped(group: Group): ImportNode {
    let node = importNode(group);
    if (this.isWrapped()) return node;
    const name = this.nodeName();
    const attributes = node.getProperty("svgattrs", true);
    while (node instanceof Group && isPlainGroup(node)) {
      const child = importNode(node).getFirstChild() as ImportNode;
      if (node !== group && importNode(node).getProperty("name")) break;
      importNode(node).removeChild(child);
      node = child;
    }
    if (node === importNode(group)) return node;
    if (name && node instanceof Block) node.setProperty("name", name);
    if (attributes && node.hasMixin(Properties)) node.setProperty("svgattrs", attributes, true);
    return node;
  }

  protected override localBox(context: SceneContext, node: ImportNode): SvgBounds | null {
    return contentBox(context, node);
  }
}

// ---------------------------------------------------------------------------
// Masks, clip paths, filters

/** The luminance of a color as an SVG mask reads it, 0 to 1. */
function luminanceOf(color: RGBColor): number {
  const [r, g, b] = color.toScreen(false) as [number, number, number];
  return (0.2125 * r + 0.7154 * g + 0.0721 * b) / 255;
}

/**
 * svg.Element.mask. Shapes in plain black and white become one outline the
 * masked node goes into, so it stays easy to edit. Anything else becomes a
 * group with a mask layer on top, whose alpha is the luminance of the SVG's
 * mask. The old code always made an outline (BUGS-FIXED.md "BUG-193 Masks
 * with gradients or grays are ignored").
 */
export class SvgMask extends SvgElementBase {
  mask(node: ImportNode, context: SceneContext, box: () => SvgBounds | null): ImportNode {
    let transform = context.transform;
    const units = "objectBoundingBox" === this.attribute("maskContentUnits").value ? box() : null;
    if (units) transform = unitSquareTo(units).multiplied(transform);
    const nodes: ImportNode[] = [];
    for (const child of this.children) {
      const built = child.toScene([{ transform }]);
      if (built) nodes.push(...(Array.isArray(built) ? built : [built]));
    }
    const byAlpha = "alpha" === this.style("mask-type", false, true).value;
    const shapes = nodes.flatMap((item) => this.plainShapes(item, byAlpha) ?? [null]);
    if (shapes.every((shape) => !!shape)) {
      const path = this.outline(shapes);
      if (!path) {
        if (node instanceof Block) importNode(node).setProperty("vis", false);
        return node;
      }
      path.appendChild(node);
      return path;
    }
    const layer = importNode(new Group());
    for (const item of nodes) layer.appendChild(item);
    toAlphaMask(layer, byAlpha);
    return maskedBy(node, layer);
  }

  /** The shapes of a node when all are fully black or white, else null. */
  private plainShapes(node: ImportNode, byAlpha: boolean): MaskShape[] | null {
    if (node instanceof Block && false === node.getProperty("vis")) return [];
    if (!node.hasMixin(Stylable)) return null;
    if (1 !== node.getProperty("_stop") || node.getEffects()?.getFirstChild()) return null;
    if (node instanceof Group) {
      const shapes: MaskShape[] = [];
      for (const child of importNode(node).getChildren()) {
        const inner = this.plainShapes(child, byAlpha);
        if (!inner) return null;
        shapes.push(...inner);
      }
      return shapes;
    }
    const layers = node.getPaintLayers();
    if (!layers || node instanceof Image || node instanceof Text) return null;
    if (!node.hasMixin(VertexSource) || node.getFirstChild()) return null;
    const shows = (layer: ImportNode) => layer.getProperty("_vs") && layer.getProperty("_pt");
    if (layers.getBorderLayers().some(shows)) return null;
    const fills = layers.getFillLayers().filter(shows);
    if (!fills.length) return [];
    const fill = fills[0] as ImportNode;
    const pattern = fill.getProperty("_pt");
    if (!(pattern instanceof RGBColor) || 1 !== fill.getProperty("_op")) return null;
    const light = byAlpha ? 1 : luminanceOf(pattern);
    if (light < 0.999 && light > 0.001) return null;
    return [{ node, adds: light > 0.5 }];
  }

  /** The white shapes together, without the black ones above them. */
  private outline(shapes: MaskShape[]): ImportNode | null {
    const first = shapes.findIndex((shape) => shape.adds);
    if (first < 0) return null;
    const items = shapes.slice(first);
    const clearFill = (node: ImportNode) => {
      for (const fill of node.getPaintLayers()?.getFillLayers() ?? []) {
        fill.setProperties(["_pt", "_op"], [RGBColor.WHITE, 0]);
      }
    };
    for (const { node } of items) {
      node.getParent()?.removeChild(node);
      clearFill(node);
    }
    if (1 === items.length) return (items[0] as MaskShape).node;
    const compound = importNode(new CompoundShape());
    compound.beginUpdate();
    try {
      for (const { node, adds } of items) {
        node.setProperty("bool", adds ? VertexPolyBoolean.OR : VertexPolyBoolean.SUB);
        compound.appendChild(node);
      }
    } finally {
      compound.endUpdate();
    }
    const path = PathUtil.createPathFromVertexSource(compound as unknown as VertexReader) as
      Path | CompoundPath | null;
    if (!path) return null;
    (compound as unknown as { $trf: unknown }).$trf = null;
    importNode(path).assignFrom(compound);
    clearFill(importNode(path));
    return importNode(path);
  }

  override toScene(): SceneResult {
    return null;
  }
}

interface MaskShape {
  node: ImportNode;
  /** White: shows the masked node. Black hides it again. */
  adds: boolean;
}

/** Whether nothing below the node can shine through it in a mask. */
function isFullyWhite(node: ImportNode): boolean {
  const fill = node.getPaintLayers()?.getFillLayers()[0];
  const pattern = fill?.getProperty("_pt");
  return (
    1 === node.getProperty("_stop") &&
    pattern instanceof RGBColor &&
    1 === fill?.getProperty("_op") &&
    luminanceOf(pattern) > 0.999
  );
}

/**
 * Turns the colors in a mask into alpha. A darker shape over others has to
 * take away what they let through, so a copy that erases goes below it.
 */
function toAlphaMask(group: ImportNode, byAlpha: boolean): void {
  const lightOf = (color: RGBColor) => (byAlpha ? 1 : luminanceOf(color));
  const nodes = group.getChildren().slice();
  for (const node of nodes) group.removeChild(node);
  nodes.forEach((node, index) => {
    const layers =
      node.hasMixin(Stylable) && !(node instanceof Image || node instanceof Group)
        ? node.getPaintLayers()
        : null;
    if (layers && index && !byAlpha && !isFullyWhite(node) && !(node instanceof Text)) {
      const eraser = importNode((node as unknown as Path).clone() as object);
      eraser.setProperty("_sbl", "!m");
      group.appendChild(eraser);
    }
    group.appendChild(node);
    if (node instanceof Group) toAlphaMask(node, byAlpha);
    if (!layers) return;
    for (const layer of layers.getFillLayers().concat(layers.getBorderLayers())) {
      const pattern = layer.getProperty("_pt");
      if (pattern instanceof RGBColor) {
        const opacity = layer.getProperty("_op") as number;
        layer.setProperties(["_pt", "_op"], [RGBColor.BLACK, opacity * lightOf(pattern)]);
      } else if (pattern instanceof Gradient) {
        layer.setProperty(
          "_pt",
          withStops(pattern, (color, opacity) => [RGBColor.BLACK, opacity * lightOf(color)]),
        );
      }
    }
  });
}

/** A copy of the gradient with other colors. */
function withStops(
  gradient: Gradient,
  change: (color: RGBColor, opacity: number) => [RGBColor, number],
): Gradient {
  const copy = gradient.clone() as Gradient;
  for (const stop of copy.getStops() as GradientStopSpec[]) {
    [stop.color, stop.opacity] = change(stop.color, stop.opacity);
  }
  return copy;
}

/**
 * svg.Element.clipPath: the clip path's shapes (their own nodes, without
 * children) in the clipped element's transform, joined into one path
 * without style. Each shape is filled by its own clip-rule and an element
 * shows wherever one of them covers it. The old code read fill-rule and ran
 * all the outlines together, so overlapping shapes cut holes into each other
 * (BUGS-FIXED.md "BUG-181 Clip paths ignore clip-rule and cut out where their
 * shapes overlap").
 */
export class SvgClipPath extends SvgElementBase {
  /**
   * The node inside this clip path. `box` gives the box of the clipped
   * element, for objectBoundingBox units.
   */
  clip(
    node: ImportNode,
    context: SceneContext,
    box: () => SvgBounds | null,
    outer: readonly SvgClipPath[] = [],
  ): ImportNode {
    if (!this.children.length) {
      // Nothing shows through a clip path without shapes.
      if (node instanceof Block) importNode(node).setProperty("vis", false);
      return node;
    }
    const shapes: ImportNode[] = [];
    const texts: ImportNode[] = [];
    const transform = this.contentTransform(context, box);
    for (const child of this.children) {
      // SVG allows shapes, texts and <use> here, but no groups.
      const built = child instanceof SvgG ? null : child.toScene([{ transform }]);
      if (!built) continue;
      const evenOdd = "evenodd" === child.style("clip-rule").value;
      for (const item of Array.isArray(built) ? built : [built]) {
        this.collectShapes(item, evenOdd, shapes, texts);
      }
    }
    let result = node;
    if (texts.length) result = maskedBy(node, clipMask(shapes, texts));
    else if (shapes.length) {
      const path = 1 === shapes.length ? (shapes[0] as ImportNode) : uniteShapes(shapes);
      if (path) {
        clearLook(path);
        path.appendChild(node);
        result = path;
      }
    }
    // A clip path can be clipped itself.
    const next = this.style("clip-path", false, true).getDefinition();
    if (next instanceof SvgClipPath && next !== this && !outer.includes(next)) {
      return next.clip(result, context, box, [...outer, this]);
    }
    return result;
  }

  /** The visible shapes and texts in a node, with the fill rule of the clip path. */
  private collectShapes(
    node: ImportNode,
    evenOdd: boolean,
    shapes: ImportNode[],
    texts: ImportNode[],
  ): void {
    if (node instanceof Block && false === node.getProperty("vis")) return;
    if (node instanceof Text) texts.push(node);
    else if (node instanceof Group) {
      for (const child of importNode(node).getChildren().slice()) {
        importNode(node).removeChild(child);
        this.collectShapes(child, evenOdd, shapes, texts);
      }
    } else if (node.hasMixin(VertexSource) && !(node instanceof Image)) {
      if (node instanceof PathBase || node instanceof CompoundPath) {
        importNode(node).setProperty("evenodd", evenOdd);
      }
      if (node instanceof CompoundPath) {
        for (const path of importNode(node).getPaths().getChildren()) {
          path.setProperty("evenodd", evenOdd);
        }
      }
      shapes.push(node);
    }
  }

  /** The transform of the shapes: the clip path's own and its units, then the element's. */
  private contentTransform(context: SceneContext, box: () => SvgBounds | null): Transform {
    const own: SceneContext = { transform: new Transform() };
    if (this.attribute("transform").hasValue()) {
      new SvgTransform(this.svg, this.attribute("transform").value as string).apply(own);
    }
    const units = "objectBoundingBox" === this.attribute("clipPathUnits").value ? box() : null;
    if (units) own.transform = own.transform.multiplied(unitSquareTo(units));
    return own.transform.multiplied(context.transform);
  }

  override toScene(): SceneResult {
    return null;
  }

  override createSceneNode(): ImportNode | null {
    return null;
  }
}

/** Takes the paint, opacity and effects off a shape that only cuts. */
function clearLook(node: ImportNode): void {
  if (!node.hasMixin(Stylable)) return;
  node.getPaintLayers()?.clearLayers();
  if (1 !== node.getProperty("_stop")) node.setProperty("_stop", 1);
}

/** Black shapes and texts, as a mask. */
function clipMask(shapes: ImportNode[], texts: ImportNode[]): ImportNode {
  const mask = importNode(new Group());
  for (const item of shapes.concat(texts)) {
    clearLook(item);
    const fill = new Stylable.FillPaintLayer();
    fill.setProperties(["_pt", "_op", "_vs"], [RGBColor.BLACK, 1, true]);
    item.getPaintLayers()?.appendChild(importNode(fill));
    mask.appendChild(item);
  }
  return mask;
}

/** A group in which `mask` shows the node by its alpha. */
function maskedBy(node: ImportNode, mask: ImportNode): ImportNode {
  const group = importNode(new Group());
  group.appendChild(node);
  mask.setProperty("_sbl", "m");
  group.appendChild(mask);
  return group;
}

/** One path that covers what any of the shapes covers. */
function uniteShapes(shapes: ImportNode[]): ImportNode | null {
  const isEvenOdd = (shape: ImportNode) =>
    (shape instanceof PathBase || shape instanceof CompoundPath) &&
    !!importNode(shape).getProperty("evenodd");
  // Outlines without holes only need to run the same way round to add up.
  if (shapes.every((shape) => !(shape instanceof CompoundPath) && !isEvenOdd(shape))) {
    const outlines = shapes.map((shape) => PathUtil.makeClockWise(shape as never) as VertexReader);
    return joinedPath(outlines, false);
  }
  let parts: VertexReader[] = [];
  for (const shape of shapes) {
    let added = shape as unknown as VertexReader;
    const apart: VertexReader[] = [];
    for (const part of parts) {
      const united = overlaps(part, added) ? unitedOutlines(part, added) : null;
      if (united) added = united;
      else apart.push(part);
    }
    parts = apart.concat(added);
  }
  return joinedPath(parts, true);
}

/** The sources' outlines as one path. */
function joinedPath(sources: VertexReader[], evenOdd: boolean): ImportNode | null {
  const path = PathUtil.createPathFromVertexSource(
    VertexContainer.mergeVertexSources(sources),
    false,
    true,
  ) as Path | CompoundPath | null;
  if (!path) return null;
  const node = importNode(path);
  node.setProperty("evenodd", evenOdd);
  return node;
}

/** Whether the boxes of two sources touch. */
function overlaps(a: VertexReader, b: VertexReader): boolean {
  const boxOf = (source: VertexReader): SvgBounds => {
    const bounds = new SvgBounds();
    const vertex = new Vertex();
    // Control points count too, which only makes the box larger.
    for (source.rewindVertices(0); source.readVertex(vertex);) {
      if (vertex.command !== Vertex.Command.Close) bounds.expand(new SvgPoint(vertex.x, vertex.y));
    }
    return bounds;
  };
  const first = boxOf(a);
  const second = boxOf(b);
  return (
    first._x0 <= second._x1 &&
    second._x0 <= first._x1 &&
    first._y0 <= second._y1 &&
    second._y0 <= first._y1
  );
}

/** The union of two sources, or null when it can't be computed. */
function unitedOutlines(a: VertexReader, b: VertexReader): VertexReader | null {
  const operation = new VertexPolyBoolean(
    VertexPolyBoolean.PIP_CHECK_ODDEVEN,
    VertexPolyBoolean.AUTO_MAX_PASSTHROUGH,
  );
  if (!operation.initializeSources(a, b)) return null;
  const result = operation.clipOp(VertexPolyBoolean.OR);
  const sources = result ? result.filter((source): source is VertexReader => !!source) : [];
  return sources.length ? VertexContainer.mergeVertexSources(sources) : null;
}

/**
 * svg.Element.filter: the effects that come closest to it (svg-filters.ts).
 * The filter region (x, y, width, height) only says how far the effect may
 * reach; the old code resized the element to it (BUGS-FIXED.md "BUG-182 A
 * filter region resizes the element").
 */
export class SvgFilter extends SvgElementBase {
  /** Adds the effects to the node; `units` is the transform of the filter's lengths. */
  addEffects(units: Transform, node: ImportNode): void {
    const effects = node.hasMixin(Stylable) ? node.getEffects() : null;
    if (!effects) return;
    // Effects count in page units, the filter in those of the element, with
    // its transform (BUGS-FIXED.md "BUG-183 Blurs and shadows ignore the
    // scale of the SVG").
    const radius = (deviation: number) =>
      SvgUtil.stdDeviationToPixel(deviation * units.getScaleFactor());
    const offset = (dx: number, dy: number) => {
      const origin = units.mapPoint(new Point(0, 0));
      const point = units.mapPoint(new Point(dx, dy));
      return [point.getX() - origin.getX(), point.getY() - origin.getY()];
    };
    for (const effect of filterEffects(this.primitives())) {
      if ("colors" === effect.kind) {
        recolor(node, (color, opacity) =>
          applyColorMatrix(effect.matrix, effect.linear, color, opacity),
        );
        continue;
      }
      let added: BlurEffect | DropShadowEffect | InnerShadowEffect | OverlayEffect;
      if ("blur" === effect.kind) {
        added = new BlurEffect();
        added.setProperty("r", radius(effect.deviation));
      } else if ("overlay" === effect.kind) {
        added = new OverlayEffect();
        added.setProperties(["pat", "opc"], [effect.color, effect.opacity]);
      } else {
        added = "drop" === effect.kind ? new DropShadowEffect() : new InnerShadowEffect();
        const [x, y] = offset(effect.dx, effect.dy);
        let color = effect.color ?? fillColorOf(node) ?? RGBColor.BLACK;
        let opacity = effect.opacity;
        for (const { matrix, linear } of effect.matrices ?? []) {
          [color, opacity] = applyColorMatrix(matrix, linear, color, opacity);
        }
        added.setProperties(
          ["r", "x", "y", "pat", "opc"],
          [radius(effect.deviation), x, y, color, opacity],
        );
      }
      effects.appendChild(importNode(added));
    }
  }

  private primitives(): FilterPrimitive[] {
    const read = (element: SvgElementBase): FilterPrimitive => ({
      name: element.cssName,
      children: element.children.map(read),
      attribute: (name) => String(element.attribute(name).value ?? ""),
      flood: () => floodOf(element),
      linear: "sRGB" !== element.style("color-interpolation-filters").value,
    });
    return this.children.map(read);
  }
}

/** The color of the node's visible fill, for a gradient that of its first stop. */
function fillColorOf(node: ImportNode): RGBColor | null {
  for (const fill of node.getPaintLayers()?.getFillLayers() ?? []) {
    const pattern = fill.getProperty("_vs") ? fill.getProperty("_pt") : null;
    if (pattern instanceof RGBColor) return pattern;
    if (pattern instanceof Gradient) return pattern.getStops()[0]?.color as RGBColor;
  }
  for (const child of node instanceof Group ? importNode(node).getChildren() : []) {
    const color = child.hasMixin(Stylable) ? fillColorOf(child) : null;
    if (color) return color;
  }
  return null;
}

/** Changes the colors of a node and everything in it; images stay as they are. */
function recolor(
  node: ImportNode,
  change: (color: RGBColor, opacity: number) => [RGBColor, number],
): void {
  const layers = node.hasMixin(Stylable) ? node.getPaintLayers() : null;
  for (const layer of layers ? layers.getFillLayers().concat(layers.getBorderLayers()) : []) {
    const pattern = layer.getProperty("_pt");
    if (pattern instanceof RGBColor) {
      layer.setProperties(["_pt", "_op"], change(pattern, layer.getProperty("_op") as number));
    } else if (pattern instanceof Gradient) {
      layer.setProperty("_pt", withStops(pattern, change));
    }
  }
  if (node instanceof Group || node instanceof PathBase || node instanceof CompoundPath) {
    for (const child of importNode(node).getChildren()) recolor(child, change);
  }
}

/** flood-color and flood-opacity of an element. */
function floodOf(element: SvgElementBase): [RGBColor, number] {
  const flood = element.style("flood-color", false, true);
  const value = /^currentcolor$/i.test(String(flood.value))
    ? element.style("color").value
    : flood.value;
  const [color, alpha] = getColor(String(value)) ?? [RGBColor.BLACK, 1];
  const opacity = element.style("flood-opacity", false, true);
  return [color, opacity.hasValue() ? alpha * opacity.numValue() : alpha];
}

// ---------------------------------------------------------------------------
// Gravit's editing data (written by the SVG exporter with "preserve editing")

/** The original document, compressed, in a CDATA section. */
export class SvgGravitGraphicSource extends SvgElementBase {
  version: number;
  sourceElement: string | undefined;

  constructor(svg: SvgParser, node?: SvgDomNode) {
    super(svg, node);
    this.version = this.attribute("version").numValue();
    const source = node as SvgDomNode;
    for (let i = 0; i < source.childNodes.length; i++) {
      const child = source.childNodes[i] as SvgDomNode;
      if ("#cdata-section" === child.nodeName) {
        this.sourceElement = (child.nodeValue as string).trim();
        break;
      }
    }
  }

  override toScene(): SceneResult {
    return undefined;
  }

  /** The deserialized document node(s), or null when the data doesn't decode. */
  renderGraphicSource(): unknown {
    try {
      return this.sourceElement && Node.deserialize(decompressString(this.sourceElement));
    } catch {
      return null;
    }
  }
}

/** A foreignObject; Gravit's (requiredExtensions = its namespace) points at the editing data. */
export class SvgForeignObject extends SvgElementBase {
  isSupported(): boolean {
    return this.attribute("requiredExtensions").getValue() === SvgRenderContext.XMLNamespaceURI;
  }

  getElementOfReference(): SvgGravitElementRef | null {
    return find(
      this.children,
      (child) => child instanceof SvgGravitElementRef,
    ) as SvgGravitElementRef | null;
  }

  isValid(): boolean {
    return this.isSupported() && !!this.getElementOfReference();
  }

  override toScene(): SceneResult {
    return undefined;
  }

  renderGraphicSource(): unknown {
    if (!this.isValid()) return null;
    const reference = this.getElementOfReference();
    return reference && reference.renderGraphicSource();
  }
}

export class SvgGravitElementRef extends SvgElementBase {
  override toScene(): SceneResult {
    return undefined;
  }

  renderGraphicSource(): unknown {
    const source = this.getHrefAttribute().getDefinition<SvgGravitGraphicSource>();
    return source && source.renderGraphicSource();
  }
}

export class SvgTitle extends SvgElementBase {}

export class SvgDesc extends SvgElementBase {}

/** An element canvg doesn't know: no node, its children still parsed. */
export class SvgMissing extends SvgElementBase {
  constructor(svg: SvgParser, node?: SvgDomNode) {
    super(svg, node);
    svg.log("ERROR: Element '" + (node as SvgDomNode).nodeName + "' not yet implemented.");
  }
}

/** canvg's svg.Element table: the classes by element name (dashes removed). */
const ELEMENTS: Record<string, ElementConstructor> = {
  ElementBase: SvgElementBase,
  RenderedElementBase: SvgRenderedElementBase,
  PromiseCapability: SvgPromiseCapability,
  PathElementBase: SvgPathElementBase,
  svg: SvgSvg,
  rect: SvgRect,
  circle: SvgCircle,
  ellipse: SvgEllipse,
  line: SvgLine,
  polyline: SvgPolyline,
  polygon: SvgPolygon,
  path: SvgPath,
  switch: SvgSwitch,
  pattern: SvgPattern,
  marker: SvgMarker,
  defs: SvgDefs,
  GradientBase: SvgGradientBase,
  linearGradient: SvgLinearGradient,
  radialGradient: SvgRadialGradient,
  stop: SvgStop,
  font: SvgFont,
  fontface: SvgFontFace,
  missingglyph: SvgMissingGlyph,
  glyph: SvgGlyph,
  TextElementBase: SvgTextElementBase,
  text: SvgText,
  tspan: SvgTspan,
  textPath: SvgTextPath,
  tref: SvgTref,
  a: SvgAnchor,
  image: SvgImage,
  g: SvgG,
  symbol: SvgSymbol,
  style: SvgStyle,
  use: SvgUse,
  mask: SvgMask,
  clipPath: SvgClipPath,
  filter: SvgFilter,
  gravitGraphicSource: SvgGravitGraphicSource,
  foreignObject: SvgForeignObject,
  gravitElementRef: SvgGravitElementRef,
  title: SvgTitle,
  desc: SvgDesc,
  MISSING: SvgMissing,
};
