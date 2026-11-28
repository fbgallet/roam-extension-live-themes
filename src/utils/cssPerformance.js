// Finds CSS that makes Roam slow, so a generated theme does not cost the user
// every time the page is restyled (opening a popup, changing page, switching
// between light and dark). Roam restyles thousands of elements at once, and
// each rule is tried on every element matching its LAST compound selector.
// Measured on a page of about 9,000 elements:
//   - "transition: all" (or a transition with no property named): +6 ms on
//     blocks, +9 ms on "*";
//   - a pseudo-element after a space (".roam-article ::selection"): +26 ms,
//     because it means "every descendant";
//   - ":has()" that searches a whole subtree: +2 ms;
//   - Roam's own all-property transitions on .rm-caret, .rm-multibar and
//     .rm-bullet::after cost about 17 ms (see the "Performance" section of the
//     starter themes).
// Self-contained (no imports) so scripts/check-css-performance.mjs can load it.
// Nothing is corrected automatically: the findings become notes for the user.

const TIME = /^[+-]?(\d*\.)?\d+(ms|s)$/i;
const TIMING_KEYWORDS = new Set(["ease", "ease-in", "ease-out", "ease-in-out", "linear", "step-start", "step-end"]);
const TIMING_FUNCTION = /^(cubic-bezier|steps|linear)\(/i;
const NOT_A_PROPERTY = new Set(["allow-discrete", "normal"]);
const GLOBAL_KEYWORDS = new Set(["none", "initial", "inherit", "unset", "revert"]);
const PSEUDO_ELEMENT = /^::?(selection|before|after|placeholder|marker|first-line|first-letter)$/i;
const BLOCK_AT_RULES = new Set(["media", "supports", "container", "layer", "scope"]);

// Splits on a separator found outside (), [] and strings.
function splitTopLevel(text, isSeparator) {
  const parts = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (depth === 0 && isSeparator(c)) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function matchingBrace(css, open) {
  let depth = 0;
  let quote = "";
  for (let i = open; i < css.length; i++) {
    const c = css[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i;
  }
  return css.length;
}

// Style rules as { selector, declarations }, walking into @media and friends,
// skipping @keyframes and @font-face.
function scanRules(css, out = []) {
  let start = 0;
  let quote = "";
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ";") start = i + 1;
    else if (c === "{") {
      const end = matchingBrace(css, i);
      const prelude = css.slice(start, i).trim();
      const body = css.slice(i + 1, end);
      if (!prelude.startsWith("@")) out.push({ selector: prelude, declarations: body });
      else if (BLOCK_AT_RULES.has((prelude.match(/^@([\w-]+)/) || [])[1])) scanRules(body, out);
      i = end;
      start = end + 1;
    }
  }
  return out;
}

function parseDeclarations(body) {
  return splitTopLevel(body, (c) => c === ";")
    .map((d) => d.match(/^\s*([\w-]+)\s*:([\s\S]*)$/))
    .filter(Boolean)
    .map((m) => ({ property: m[1].toLowerCase(), value: m[2].replace(/!important\s*$/i, "").trim() }));
}

/**
 * "all" when a transition animates every property, "unnamed" when a
 * transition item of the shorthand names no property (which means "all"),
 * "ok" otherwise.
 * @param {string} property "transition" or "transition-property"
 * @param {string} value
 * @returns {"ok"|"all"|"unnamed"}
 */
export function classifyTransition(property, value) {
  const prop = String(property).trim().toLowerCase();
  const v = String(value).replace(/!important\s*$/i, "").trim().toLowerCase();
  if (GLOBAL_KEYWORDS.has(v)) return "ok";
  const items = splitTopLevel(v, (c) => c === ",").map((s) => s.trim());
  if (prop === "transition-property") return items.includes("all") ? "all" : "ok";
  if (prop !== "transition") return "ok";
  let unnamed = false;
  for (const item of items) {
    const tokens = splitTopLevel(item, (c) => /\s/.test(c)).filter(Boolean);
    if (tokens.includes("all")) return "all";
    const names = tokens.some((t) => !TIME.test(t) && !TIMING_KEYWORDS.has(t) && !TIMING_FUNCTION.test(t) && !NOT_A_PROPERTY.has(t));
    if (!names) unnamed = true;
  }
  return unnamed ? "unnamed" : "ok";
}

// Compounds of one selector, with whether a combinator (space, >, +, ~) precedes them.
function compoundsOf(selector) {
  const out = [];
  let current = "";
  let combinator = false;
  let depth = 0;
  let quote = "";
  const flush = () => {
    if (current) out.push({ text: current, afterCombinator: combinator });
    current = "";
  };
  for (const c of selector.trim()) {
    if (quote) {
      current += c;
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") {
      quote = c;
      current += c;
    } else if (c === "(" || c === "[") {
      depth++;
      current += c;
    } else if (c === ")" || c === "]") {
      depth--;
      current += c;
    } else if (depth === 0 && (/\s/.test(c) || c === ">" || c === "+" || c === "~")) {
      flush();
      combinator = out.length > 0;
    } else current += c;
  }
  flush();
  return out;
}

// Arguments of the ":has(" found at the top level of a compound.
function hasArguments(compound) {
  const found = [];
  let i = compound.indexOf(":has(");
  while (i !== -1) {
    let depth = 0;
    let end = compound.length;
    for (let j = i + 4; j < compound.length; j++) {
      if (compound[j] === "(") depth++;
      else if (compound[j] === ")" && --depth === 0) {
        end = j;
        break;
      }
    }
    found.push({ argument: compound.slice(i + 5, end), rest: compound.slice(0, i) + compound.slice(end + 1) });
    i = compound.indexOf(":has(", end);
  }
  return found;
}

/**
 * @param {string} css
 * @returns {{ kind: "transition-all"|"universal-motion"|"descendant-pseudo"|"loose-has", selector: string, detail: string }[]}
 */
export function findSlowPatterns(css) {
  const found = [];
  for (const rule of scanRules(String(css || "").replace(/\/\*[\s\S]*?\*\//g, ""))) {
    const selector = rule.selector.replace(/\s+/g, " ");
    const declarations = parseDeclarations(rule.declarations);

    for (const d of declarations) {
      if (d.property !== "transition" && d.property !== "transition-property") continue;
      if (classifyTransition(d.property, d.value) !== "ok") found.push({ kind: "transition-all", selector, detail: `${d.property}: ${d.value}` });
    }

    const parts = splitTopLevel(rule.selector, (c) => c === ",").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
    const motion = declarations.find((d) => /^(transition|animation)(-|$)/.test(d.property) && d.value.toLowerCase() !== "none");
    for (const part of parts) {
      const compounds = compoundsOf(part);
      if (motion && compounds.length && compounds[compounds.length - 1].text === "*") {
        found.push({ kind: "universal-motion", selector: part, detail: `${motion.property}: ${motion.value}` });
      }
      for (const c of compounds) {
        if (c.afterCombinator && PSEUDO_ELEMENT.test(c.text.replace(/^\*/, ""))) found.push({ kind: "descendant-pseudo", selector: part, detail: c.text });
        for (const h of hasArguments(c.text)) {
          if (!/^\s*[>+~]/.test(h.argument) || !/[.#[]/.test(h.rest)) found.push({ kind: "loose-has", selector: part, detail: `:has(${h.argument.trim()})` });
        }
      }
    }
  }
  return found;
}

const NOTES = {
  "transition-all": `Transitions on every property (they slow down each restyle of the page; name the animated properties instead, e.g. "transition: background-color 0.15s ease")`,
  "universal-motion": `A transition or animation on every element ("*") slows down each restyle of the page`,
  "descendant-pseudo": `A pseudo-element after a space applies to every descendant (very slow on large pages; attach it to its element, or use an unscoped "::selection" rule)`,
  "loose-has": `:has() that searches a whole subtree (put it on an element with a class and start its path with ">")`,
};

/**
 * One note per kind of slow pattern, for the review banner.
 * @param {string} css
 * @returns {string[]}
 */
export function lintPerformance(css) {
  const findings = findSlowPatterns(css);
  return Object.keys(NOTES).flatMap((kind) => {
    const selectors = [...new Set(findings.filter((f) => f.kind === kind).map((f) => f.selector))];
    if (!selectors.length) return [];
    return [`${NOTES[kind]}: ${selectors.slice(0, 6).join(", ")}${selectors.length > 6 ? ", …" : ""}`];
  });
}
