// Checks the speed guardrails: the lint of src/utils/cssPerformance.js against
// known snippets, then every starter theme of src/starterThemes.js (none may
// hold a slow pattern, all must end with the "Performance" rule).
// Usage: node scripts/check-css-performance.mjs   (npm run check:css)

import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// The sources use ESM syntax but package.json has no "type": "module", so they
// are loaded through temporary .mjs copies.
const tmp = mkdtempSync(join(tmpdir(), "live-themes-css-"));
const load = async (relative, name) => {
  const copy = join(tmp, name);
  copyFileSync(fileURLToPath(new URL(relative, import.meta.url)), copy);
  return import(pathToFileURL(copy).href);
};

let perf, starters;
try {
  perf = await load("../src/utils/cssPerformance.js", "cssPerformance.mjs");
  starters = await load("../src/starterThemes.js", "starterThemes.mjs");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
const { findSlowPatterns } = perf;
const { STARTER_THEMES, starterThemeCss } = starters;

// [css, kinds expected (sorted, deduplicated)]
const CASES = [
  [".rm-block-main { transition: all 0.15s ease; } .rm-block-main:hover { background: #eee; }", ["transition-all"]],
  [".rm-block-main { transition: background-color 0.15s ease; }", []],
  ["* { transition: background-color 0.3s ease, color 0.3s ease; }", ["universal-motion"]],
  ["* { animation: spin 1s linear infinite; }", ["universal-motion"]],
  ["* { transition: none; }", []],
  [".roam-article ::selection { background: #b3d4fc; }", ["descendant-pseudo"]],
  [".x > ::before { content: ''; }", ["descendant-pseudo"]],
  ["::selection { background: #b3d4fc; }", []],
  [".roam-article *::selection { background: #b3d4fc; }", ["descendant-pseudo"]],
  ["*::selection { background: #b3d4fc; }", []],
  [".rm-page-ref::before { content: '#'; }", []],
  [".roam-article ::-webkit-scrollbar-thumb { background: #999; }", []],
  ["::-webkit-scrollbar-thumb { background: #999; }", []],
  [".roam-block-container:has(.rm-checkbox input:checked) .rm-block-text { opacity: 0.6; }", ["loose-has"]],
  [".roam-block:has(> span > .rm-checkbox > label.check-container > input:checked) > span { opacity: 0.6; }", []],
  ["div:has(> .rm-caret) { color: red; }", ["loose-has"]],
  [".rm-caret, .rm-multibar, .rm-bullet::after { transition: none; }", []],
  ["@media (max-width: 600px) { .rm-block-main { transition: all 0.2s; } }", ["transition-all"]],
  [".a { transition: color 1s, 0.2s; }", ["transition-all"]],
  [".a { transition: color 1s, background 1s; }", []],
  [".a { transition: cubic-bezier(0.4, 0, 0.2, 1) 1s; }", ["transition-all"]],
  [".a { transition: opacity 1s cubic-bezier(0.4, 0, 0.2, 1); }", []],
  [".a { transition: 0.2s ease-in-out; }", ["transition-all"]],
  [".a { transition-property: all; }", ["transition-all"]],
  [".a { transition-property: opacity, color; }", []],
  [".a { transition: all 1s !important; }", ["transition-all"]],
  ["@keyframes spin { from { transition: all 1s; } to { opacity: 1; } }", []],
  ["/* .a { transition: all 1s; } */ .b { color: red; }", []],
];

let failed = 0;
for (const [css, expected] of CASES) {
  const kinds = [...new Set(findSlowPatterns(css).map((f) => f.kind))].sort();
  if (kinds.join() !== expected.join()) {
    failed++;
    console.error(`FAIL  ${css}\n      expected [${expected}], got [${kinds}]`);
  }
}
console.log(`${CASES.length - failed}/${CASES.length} self-tests passed`);

const PERFORMANCE_RULE = /\/\* === Performance === \*\/\s*\.rm-caret,\s*\.rm-multibar,\s*\.rm-bullet::after\s*\{\s*transition:\s*none;\s*\}/;
for (const theme of STARTER_THEMES) {
  const css = starterThemeCss(theme.id);
  const findings = findSlowPatterns(css);
  const hasRule = PERFORMANCE_RULE.test(css);
  console.log(`${theme.id}: ${findings.length} slow patterns, Performance section ${hasRule ? "present" : "MISSING"}`);
  for (const f of findings) console.error(`  ${f.kind}: ${f.selector} (${f.detail})`);
  if (findings.length || !hasRule) failed++;
}

process.exit(failed ? 1 : 0);
