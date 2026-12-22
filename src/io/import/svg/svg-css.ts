// The style sheets of an SVG: rules, selectors and which of them apply to
// an element. canvg only looked rules up by tag, class and id
// (docs/rewrite/BUGS-FIXED.md "BUG-187 Most CSS selectors of an SVG are ignored").

/** What a selector is matched against. */
export interface CssElement {
  /** The element's name without its namespace prefix. */
  readonly cssName: string;
  readonly parent: CssElement | undefined;
  /** The elements before this one in its parent, nearest last. */
  readonly previous: readonly CssElement[];
  cssAttribute(name: string): string | null;
}

export interface CssDeclaration {
  name: string;
  value: string;
  important: boolean;
}

interface AttributeTest {
  name: string;
  operator: string;
  value: string;
}

/** The part of a selector for one element: `rect.a#b[c]`. */
interface Compound {
  name: string | null;
  classes: string[];
  attributes: AttributeTest[];
  root: boolean;
  first: boolean;
}

/** Compounds from left to right, each with the combinator before it. */
type Selector = { combinator: string; compound: Compound }[];

export interface CssRule {
  selector: Selector;
  specificity: number;
  declarations: CssDeclaration[];
}

export interface StyleSheet {
  rules: CssRule[];
  /** The declarations of every @font-face. */
  fontFaces: Map<string, string>[];
}

/** "a: b; c: d !important" as declarations; one without a colon is skipped. */
export function parseDeclarations(text: string): CssDeclaration[] {
  const declarations: CssDeclaration[] = [];
  for (const part of splitOutside(text, ";")) {
    const colon = part.indexOf(":");
    if (colon < 1) continue;
    const name = part.slice(0, colon).trim();
    const value = part.slice(colon + 1).trim();
    const important = /\s*!\s*important$/i;
    declarations.push({
      name: name.startsWith("--") ? name : name.toLowerCase(),
      value: value.replace(important, ""),
      important: important.test(value),
    });
  }
  return declarations;
}

/** Splits at `separator` where it isn't inside quotes or parentheses. */
function splitOutside(text: string, separator: string): string[] {
  const parts: string[] = [];
  let quote = "";
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i] as string;
    if (quote) {
      if (char === "\\") i++;
      else if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "(" || char === "[") depth++;
    else if (char === ")" || char === "]") depth--;
    else if (char === separator && depth <= 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** The index of the bracket that closes the one before `from`, or the end. */
function blockEnd(css: string, from: number): number {
  let depth = 1;
  let quote = "";
  for (let i = from; i < css.length; i++) {
    const char = css[i] as string;
    if (quote) {
      if (char === "\\") i++;
      else if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "{") depth++;
    else if (char === "}" && 0 === --depth) return i;
  }
  return css.length;
}

/** Whether a media query is meant for looking at the SVG on a light screen. */
function appliesToScreen(query: string): boolean {
  return !/\bprint\b|prefers-color-scheme\s*:\s*dark|\bnot\b/i.test(query);
}

export function parseStyleSheet(text: string): StyleSheet {
  const css = text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/<!--|-->/g, " ");
  const sheet: StyleSheet = { rules: [], fontFaces: [] };
  let at = 0;
  while (at < css.length) {
    const open = css.indexOf("{", at);
    // Rules without a block (@import, @charset) are over at their semicolon.
    const statement = /^\s*@[^;{]*;/.exec(css.slice(at));
    if (statement) {
      at += statement[0].length;
      continue;
    }
    if (open < 0) break;
    const end = blockEnd(css, open + 1);
    const head = css.slice(at, open).trim();
    const body = css.slice(open + 1, end);
    at = end + 1;
    if (/^@font-face\b/i.test(head)) {
      sheet.fontFaces.push(new Map(parseDeclarations(body).map((d) => [d.name, d.value])));
    } else if (/^@(media|supports|layer)\b/i.test(head)) {
      if (!appliesToScreen(head)) continue;
      const inner = parseStyleSheet(body);
      sheet.rules.push(...inner.rules);
      sheet.fontFaces.push(...inner.fontFaces);
    } else if (!head.startsWith("@")) {
      const declarations = parseDeclarations(body);
      for (const part of splitOutside(head, ",")) {
        const selector = parseSelector(part.trim());
        if (selector) {
          sheet.rules.push({ selector, specificity: specificityOf(selector), declarations });
        }
      }
    }
  }
  return sheet;
}

/** The selector, or null for one with parts that aren't known here (:hover, ::before). */
export function parseSelector(text: string): Selector | null {
  const selector: Selector = [];
  let rest = text;
  let combinator = "";
  while (rest) {
    const compound: Compound = {
      name: null,
      classes: [],
      attributes: [],
      root: false,
      first: false,
    };
    let length = 0;
    const name = /^(?:[\w-]*\|)?(\*|[a-zA-Z_][\w-]*)/.exec(rest);
    if (name) {
      if (name[1] !== "*") compound.name = name[1] as string;
      length = name[0].length;
    }
    for (;;) {
      const part = rest.slice(length);
      const simple = /^([.#])((?:\\.|[\w-]|[^\s!-~])+)/.exec(part);
      const attribute =
        /^\[\s*([\w:|-]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))\s*)?\]/.exec(part);
      const pseudo = /^:(root|first-child)(?![\w(-])/.exec(part);
      const match = simple ?? attribute ?? pseudo;
      if (!match) break;
      length += match[0].length;
      if (simple) {
        const value = (simple[2] as string).replace(/\\(.)/g, "$1");
        if (simple[1] === ".") compound.classes.push(value);
        else compound.attributes.push({ name: "id", operator: "#", value });
      } else if (attribute) {
        compound.attributes.push({
          name: (attribute[1] as string).replace("|", ":"),
          operator: attribute[2] ?? "",
          value: attribute[3] ?? attribute[4] ?? attribute[5] ?? "",
        });
      } else if (pseudo?.[1] === "root") compound.root = true;
      else compound.first = true;
    }
    if (!length) return null;
    selector.push({ combinator, compound });
    rest = rest.slice(length);
    const next = /^\s*([>+~])\s*|^\s+/.exec(rest);
    if (!next) return rest ? null : selector;
    combinator = next[1] ?? " ";
    rest = rest.slice(next[0].length);
  }
  return null;
}

function specificityOf(selector: Selector): number {
  let ids = 0;
  let classes = 0;
  let names = 0;
  for (const { compound } of selector) {
    const own = compound.attributes.filter((test) => "#" === test.operator).length;
    ids += own;
    classes +=
      compound.classes.length +
      compound.attributes.length -
      own +
      (compound.root ? 1 : 0) +
      (compound.first ? 1 : 0);
    if (compound.name) names++;
  }
  return ids * 1e6 + classes * 1e3 + names;
}

function matchesCompound(element: CssElement, compound: Compound): boolean {
  if (compound.name && compound.name !== element.cssName) return false;
  if (compound.root && element.parent) return false;
  if (compound.first && element.previous.length) return false;
  if (compound.classes.length) {
    const classes = (element.cssAttribute("class") ?? "").split(/\s+/);
    if (!compound.classes.every((name) => classes.includes(name))) return false;
  }
  return compound.attributes.every((test) => {
    const value = element.cssAttribute(test.name);
    if (null === value) return false;
    switch (test.operator) {
      case "":
        return true;
      case "~=":
        return value.split(/\s+/).includes(test.value);
      case "|=":
        return value === test.value || value.startsWith(test.value + "-");
      case "^=":
        return "" !== test.value && value.startsWith(test.value);
      case "$=":
        return "" !== test.value && value.endsWith(test.value);
      case "*=":
        return "" !== test.value && value.includes(test.value);
      default:
        return value === test.value;
    }
  });
}

/** Whether the first `count` compounds of the selector end at `element`. */
function matchesFrom(element: CssElement, selector: Selector, count: number): boolean {
  const part = selector[count - 1] as Selector[number];
  if (!matchesCompound(element, part.compound)) return false;
  if (1 === count) return true;
  const before = count - 1;
  switch (part.combinator) {
    case ">":
      return !!element.parent && matchesFrom(element.parent, selector, before);
    case "+": {
      const previous = element.previous[element.previous.length - 1];
      return !!previous && matchesFrom(previous, selector, before);
    }
    case "~":
      return element.previous.some((previous) => matchesFrom(previous, selector, before));
    default:
      for (let parent = element.parent; parent; parent = parent.parent) {
        if (matchesFrom(parent, selector, before)) return true;
      }
      return false;
  }
}

export function matchesSelector(element: CssElement, selector: Selector): boolean {
  return selector.length > 0 && matchesFrom(element, selector, selector.length);
}

/**
 * The rules of all style sheets. An element only checks those whose last
 * part could be about it, so sheets with a class per element stay fast.
 */
export class CssRules {
  private readonly byKey = new Map<string, { rule: CssRule; order: number }[]>();
  private count = 0;

  add(rules: readonly CssRule[]): void {
    for (const rule of rules) {
      const last = (rule.selector[rule.selector.length - 1] as Selector[number]).compound;
      const id = last.attributes.find((test) => "#" === test.operator);
      const key = id
        ? "#" + id.value
        : last.classes.length
          ? "." + last.classes[0]
          : (last.name ?? "*");
      const list = this.byKey.get(key);
      const entry = { rule, order: this.count++ };
      if (list) list.push(entry);
      else this.byKey.set(key, [entry]);
    }
  }

  /** The declarations for the element, the one that wins last. */
  declarationsFor(element: CssElement): CssDeclaration[] {
    if (!this.count) return [];
    const keys = new Set(["*", element.cssName, "#" + (element.cssAttribute("id") ?? "")]);
    for (const name of (element.cssAttribute("class") ?? "").split(/\s+/)) keys.add("." + name);
    const found: { rule: CssRule; order: number }[] = [];
    for (const key of keys) {
      for (const entry of this.byKey.get(key) ?? []) {
        if (matchesSelector(element, entry.rule.selector)) found.push(entry);
      }
    }
    found.sort((a, b) => a.rule.specificity - b.rule.specificity || a.order - b.order);
    return found.flatMap((entry) => entry.rule.declarations);
  }
}
