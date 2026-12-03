import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const cssUrl = new URL("../src/extension.css", import.meta.url);

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function extractSelectors(css) {
  const clean = stripComments(css);
  const selectors = [];
  let i = 0;

  function parseBlock(endChar) {
    let buffer = "";
    while (i < clean.length) {
      const ch = clean[i];
      if (endChar && ch === endChar) {
        i += 1;
        return;
      }
      if (ch === "{") {
        i += 1;
        const header = buffer.trim();
        buffer = "";
        if (header.startsWith("@")) {
          parseBlock("}");
        } else {
          if (header) {
            for (const part of header.split(",")) {
              const sel = part.trim();
              if (sel) selectors.push(sel);
            }
          }
          // Skip declaration body
          let depth = 1;
          while (i < clean.length && depth > 0) {
            if (clean[i] === "{") depth += 1;
            else if (clean[i] === "}") depth -= 1;
            i += 1;
          }
        }
      } else {
        buffer += ch;
        i += 1;
      }
    }
  }

  parseBlock(null);
  return selectors;
}

test("every CSS selector starts with .strata- and uses flat class selectors only", async () => {
  const css = await readFile(cssUrl, "utf8");
  const clean = stripComments(css);

  assert.doesNotMatch(clean, /prefers-color-scheme/i, "must never use prefers-color-scheme");
  assert.doesNotMatch(clean, /:is\s*\(|:where\s*\(/i, "must not use :is() or :where()");
  assert.doesNotMatch(clean, /\[[^\]]*[*^$~|]?=/, "must not use attribute selectors");

  const selectors = extractSelectors(css);
  assert.ok(selectors.length > 0, "expected at least one CSS rule");

  const highlightRe = /^\.strata-[a-z0-9-]+::highlight\(strata-[a-z0-9-]+\)$/;

  for (const selector of selectors) {
    assert.ok(
      selector.startsWith(".strata-"),
      `selector must start with .strata-: "${selector}"`,
    );
    assert.ok(
      !selector.includes("*"),
      `selector must not contain universal selector *: "${selector}"`,
    );
    assert.ok(
      !/[\s>+~]/.test(selector),
      `selector must be flat (no combinators): "${selector}"`,
    );
    if (selector.includes("::highlight")) {
      assert.match(
        selector,
        highlightRe,
        `::highlight selector must target a single .strata- class and strata- highlight name: "${selector}"`,
      );
    }
  }

  for (let i = 0; i < 8; i += 1) {
    assert.ok(
      selectors.includes(`.strata-preview::highlight(strata-t${i})`),
      `expected .strata-preview::highlight(strata-t${i})`,
    );
  }
  const colors = ["#f5c400", "#3ddc84", "#ff6b9d", "#5aa9ff", "#ff9f43", "#b388ff", "#2ed9d9", "#ff6b6b"];
  for (let i = 0; i < 8; i += 1) {
    assert.ok(
      selectors.includes(`.strata-flash-host::highlight(strata-flash-t${i})`),
      `expected .strata-flash-host::highlight(strata-flash-t${i})`,
    );
    assert.match(
      clean,
      new RegExp(`\\.strata-flash-host::highlight\\(strata-flash-t${i}\\)\\s*\\{[^}]*background-color:\\s*color-mix\\(in srgb,\\s*${colors[i]}\\s+42%,\\s*transparent\\)\\s*;`),
      `flash t${i} must use the literal color ${colors[i]} (the .strata-root variables are gone after close)`,
    );
  }
  const flashRules = clean.match(/\.strata-flash-host::highlight[^{]*\{[^}]*\}/g) || [];
  assert.equal(flashRules.length, 8);
  assert.ok(flashRules.every((rule) => !rule.includes("var(")), "flash rules cannot use .strata-root variables");
  assert.ok(
    selectors.includes(".strata-preview::highlight(strata-current)"),
    "expected .strata-preview::highlight(strata-current)",
  );
  assert.ok(
    selectors.includes(".strata-preview-scroll"),
    "expected .strata-preview-scroll",
  );
  for (const name of [
    ".strata-suggest",
    ".strata-revert",
    ".strata-saved-row",
    ".strata-saved-query",
    ".strata-saved-meta",
    ".strata-saved-heading",
    ".strata-closest-heading",
    ".strata-groups-heading",
    ".strata-group-heading",
    ".strata-meaning-heading",
    ".strata-meaning-mark",
    ".strata-dropped",
    ".strata-row-head",
    ".strata-row-main",
    ".strata-score",
    ".strata-score-glyph",
    ".strata-score-chip",
    ".strata-score-points",
    ".strata-score-detail",
    ".strata-score-detail-head",
    ".strata-score-detail-terms",
    ".strata-score-detail-row",
    ".strata-score-detail-chip",
    ".strata-score-detail-label",
    ".strata-score-detail-pts",
    ".strata-score-detail-where",
    ".strata-score-detail-ties",
  ]) {
    assert.ok(selectors.includes(name), `expected ${name}`);
  }
  for (let i = 0; i < 8; i += 1) {
    assert.ok(selectors.includes(`.strata-chip-t${i}`), `expected .strata-chip-t${i}`);
    assert.match(
      clean,
      new RegExp(`\\.strata-chip-t${i}\\s*\\{[^}]*background:\\s*var\\(--strata-t${i}\\)\\s*;`),
      `chip t${i} must use solid var(--strata-t${i}), not the wash`,
    );
  }
  assert.match(clean, /\.strata-dropped\s*\{[^}]*text-decoration:\s*line-through\s*;/);
  assert.ok(
    !selectors.includes(".strata-legend-exclude"),
    "redundant .strata-legend-exclude rule should be removed",
  );

  assert.match(
    clean,
    /\.strata-preview::highlight\(strata-current\)\s*\{[^}]*color:\s*#10161a\s*;/,
    ".strata-preview::highlight(strata-current) must set color: #10161a",
  );
  assert.match(
    clean,
    /\.strata-mark\s*\{[^}]*color:\s*var\(--strata-fg\b/,
    ".strata-mark must set color using var(--strata-fg)",
  );
  assert.doesNotMatch(
    clean,
    /\.strata-preview-counter\s*\{[^}]*(position:\s*sticky|float:\s*right)/,
    ".strata-preview-counter must sit in its own strip, not float or stick over content",
  );

  const moreIdx = selectors.indexOf(".strata-more-row");
  const selectedIdx = selectors.indexOf(".strata-row-selected");
  assert.ok(moreIdx !== -1 && selectedIdx !== -1, "expected .strata-more-row and .strata-row-selected");
  assert.ok(
    selectedIdx > moreIdx,
    ".strata-row-selected must appear after .strata-more-row so selection is visible on the load-more row",
  );
});

test("v0.7 §1.7.1: .strata-score-points right-aligns tabular numbers with min-width 5ch", async () => {
  const css = stripComments(await readFile(cssUrl, "utf8"));
  const rule = css.match(/\.strata-score-points\s*\{([^}]*)\}/)?.[1] || "";
  assert.ok(rule, "expected .strata-score-points rule");
  assert.match(rule, /text-align:\s*right\s*;/);
  assert.match(rule, /font-variant-numeric:\s*tabular-nums\s*;/);
  assert.match(rule, /min-width:\s*5ch\s*;/);
});

test("v0.7 §1.7.3: glyph band lines follow --strata-band-pitch and chips follow --strata-chip-height", async () => {
  const css = stripComments(await readFile(cssUrl, "utf8"));
  const glyphRule = css.match(/\.strata-score-glyph\s*\{([^}]*)\}/)?.[1] || "";
  assert.ok(glyphRule, "expected .strata-score-glyph rule");
  assert.match(glyphRule, /repeating-linear-gradient\([\s\S]*var\(--strata-band-pitch,\s*4px\)/);

  const chipRule = css.match(/\.strata-score-chip\s*\{([^}]*)\}/)?.[1] || "";
  assert.ok(chipRule, "expected .strata-score-chip rule");
  assert.match(chipRule, /height:\s*var\(--strata-chip-height,\s*3px\)\s*;/);
});

test("v0.7 §1.7.4: .strata-score-detail-label caps width at 14ch with ellipsis", async () => {
  const css = stripComments(await readFile(cssUrl, "utf8"));
  const rule = css.match(/\.strata-score-detail-label\s*\{([^}]*)\}/)?.[1] || "";
  assert.ok(rule, "expected .strata-score-detail-label rule");
  assert.match(rule, /max-width:\s*14ch\s*;/);
  assert.match(rule, /white-space:\s*nowrap\s*;/);
  assert.match(rule, /overflow:\s*hidden\s*;/);
  assert.match(rule, /text-overflow:\s*ellipsis\s*;/);
});
