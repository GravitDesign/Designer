// Old: chunk.vendor.js module 1390 (GSVGImport).
import pako from "pako";
import { each, extend } from "../../../engine/core/util.ts";
import { Length } from "../../../engine/math/length.ts";
import { Group } from "../../../engine/scene/group.ts";
import { Page } from "../../../engine/scene/page.ts";
import type { FontManager } from "../../../engine/text/fonts/font-manager.ts";
import { Text } from "../../../engine/text/text.ts";
import {
  SvgParser,
  type ImportNode,
  type SvgDomNode,
  type SvgParserOptions,
} from "./svg-parser.ts";
import { toNumberArray } from "./svg-values.ts";

/** What GSVGImport.import accepts: SVG text, (gzipped) bytes, a Blob or a parsed document. */
export type SvgImportSource =
  string | ArrayBuffer | Uint8Array | Blob | Document | null | undefined;

export interface SvgImportOptions extends SvgParserOptions {
  /** The view port size when the SVG gives none (default 400 x 400). */
  baseWidth?: number;
  baseHeight?: number;
  /** Ignore the SVG's own size and viewBox (the library inserts icons this way). */
  forceBaseSize?: boolean;
  /** Build into this node instead of a new group. */
  target?: ImportNode | null;
}

/** The SVG's size in pixels (from width/height, else the viewBox) and its unit. */
export interface SvgImportInfo {
  width: number | undefined;
  height: number | undefined;
  unit: string | null;
}

/**
 * Called once: with an error (a message string or what was thrown), or
 * with null, the imported node and the size. The node is a group of the
 * content, its only child when there is just one, the original page or
 * elements for SVGs exported with editing data, or null when nothing
 * was imported.
 */
export type SvgImportCallback = (
  error: unknown,
  node?: ImportNode | null,
  info?: SvgImportInfo,
) => void;

/**
 * GSVGImport: turns an SVG into scene nodes. The callback runs once
 * every font the texts need is resolved; fills from gradients and
 * patterns are added after the call returns (they are promises).
 */
/** The bytes as text, the way FileReader.readAsText reads them (UTF-8 unless a UTF-16 BOM says otherwise). */
function decodeText(bytes: Uint8Array): string {
  if (0xfe === bytes[0] && 0xff === bytes[1]) return new TextDecoder("utf-16be").decode(bytes);
  if (0xff === bytes[0] && 0xfe === bytes[1]) return new TextDecoder("utf-16le").decode(bytes);
  return new TextDecoder("utf-8").decode(bytes);
}

export const SVGImport = {
  import(
    source: SvgImportSource,
    options: SvgImportOptions | undefined,
    fontManager: FontManager,
    callback: SvgImportCallback,
  ): void {
    try {
      if ("string" == typeof source) {
        SVGImport.import(
          new DOMParser().parseFromString(source, "text/xml"),
          options,
          fontManager,
          callback,
        );
        return;
      }
      if (source instanceof ArrayBuffer || source instanceof Uint8Array) {
        const bytes = source instanceof ArrayBuffer ? new Uint8Array(source) : source;
        if (31 === bytes[0] && 139 === bytes[1] && 8 === bytes[2]) {
          const text = pako.ungzip(bytes, { to: "string" });
          SVGImport.import(text, options, fontManager, callback);
          return;
        }
        SVGImport.import(new Blob([source as BlobPart]), options, fontManager, callback);
        return;
      }
      if (source instanceof Blob) {
        // The bytes first, so a gzipped file (.svgz) is unpacked; the old
        // code read every Blob as text and failed on those (BUGS-FIXED.md
        // "BUG-084 Placing or dropping a .svgz does nothing").
        // One read, like the old readAsText: a second one let a picture
        // dropped with the SVG land before it.
        const bytesReader = new FileReader();
        bytesReader.onload = () => {
          const bytes = new Uint8Array(bytesReader.result as ArrayBuffer);
          if (31 === bytes[0] && 139 === bytes[1] && 8 === bytes[2]) {
            SVGImport.import(bytes, options, fontManager, callback);
            return;
          }
          SVGImport.import(decodeText(bytes), options, fontManager, callback);
        };
        bytesReader.readAsArrayBuffer(source);
        return;
      }
      if (!source || !source.documentElement || "svg" !== source.documentElement.nodeName) {
        callback("Invalid svg document.");
        return;
      }
      const settings = extend(
        { baseWidth: 400, baseHeight: 400, forceBaseSize: false },
        options,
      ) as SvgImportOptions & { baseWidth: number; baseHeight: number };
      const parser = new SvgParser(settings, fontManager);
      parser.collectStyles(source.documentElement as unknown as SvgDomNode);
      const root = parser.CreateElement(source.documentElement as unknown as SvgDomNode);
      root.root = true;
      parser.ViewPort.Clear();
      parser.ViewPort.SetCurrent(settings.baseWidth, settings.baseHeight);
      let width: number | undefined;
      let height: number | undefined;
      if (!settings.forceBaseSize && root.attributes.viewBox) {
        const viewBox = toNumberArray(root.attributes.viewBox.value as string);
        if (4 === viewBox.length) {
          // The viewBox is "min-x min-y width height"; the old code took the
          // origin off the size (BUGS-FIXED.md "BUG-184 The page of an SVG
          // without width and height has the wrong size").
          width = viewBox[2] as number;
          height = viewBox[3] as number;
          if (width >= 0 && height >= 0) parser.ViewPort.SetCurrent(width, height);
        }
      }
      let unit: string | null = null;
      if (
        !settings.forceBaseSize &&
        root.style("width").hasValue() &&
        root.style("height").hasValue()
      ) {
        const pixelWidth = root.style("width").toPixels("x");
        const pixelHeight = root.style("height").toPixels("y");
        const units = root.style("width").getUnits();
        Object.keys(Length.Unit).some((key) => {
          const value = (Length.Unit as Record<string, string>)[key];
          if (value === units) {
            unit = value;
            return true;
          }
          return false;
        });
        parser.ViewPort.Clear();
        parser.ViewPort.SetCurrent(pixelWidth, pixelHeight);
        width = pixelWidth;
        height = pixelHeight;
      } else if (!settings.forceBaseSize && width && height) {
        // With one of the two, the other follows from the viewBox.
        const scale = root.style("width").hasValue()
          ? root.style("width").toPixels("x") / width
          : root.style("height").hasValue()
            ? root.style("height").toPixels("y") / height
            : 1;
        if (scale > 0 && 1 !== scale) {
          width *= scale;
          height *= scale;
          parser.ViewPort.Clear();
          parser.ViewPort.SetCurrent(width, height);
        }
      }
      // A root whose node is null throws on getFirstChild, as before.
      let node = root.toScene([], settings.target) as ImportNode | null;
      if (!(node as ImportNode).getFirstChild()) node = null;
      if (!settings.target && node && !(node instanceof Page)) {
        // A faded root stays a group: its opacity isn't its child's.
        if (node.getFirstChild() === node.getLastChild() && 1 === node.getProperty("_stop")) {
          const only = node.getFirstChild() as ImportNode;
          node.removeChild(only);
          node = only;
        }
        const content = node;
        each(Object.keys(parser.References), (_index, id) => {
          const path = content.querySingle("[name=" + id + "]");
          if (path) {
            const texts = parser.References[id] as Text[];
            path.setProperty(
              "rtxt",
              texts.map((text) => text.getReferenceId()),
            );
            each(texts, (_i, text) => {
              if (text instanceof Text) text.attachPath(path as never);
            });
          }
        });
        const emptyGroups: ImportNode[] = [];
        content.acceptChildren((child) => {
          if (child instanceof Group && !child.getChildren().length) emptyGroups.push(child);
        });
        each(emptyGroups, (_index, group) => {
          (group.getParent() as ImportNode).removeChild(group);
        });
      }
      parser.waitFor(() => {
        callback(null, node, { width, height, unit });
      });
    } catch (error) {
      console.error(error);
      callback(error);
    }
  },
};
