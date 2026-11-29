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
  }

  const moreIdx = selectors.indexOf(".strata-more-row");
  const selectedIdx = selectors.indexOf(".strata-row-selected");
  assert.ok(moreIdx !== -1 && selectedIdx !== -1, "expected .strata-more-row and .strata-row-selected");
  assert.ok(
    selectedIdx > moreIdx,
    ".strata-row-selected must appear after .strata-more-row so selection is visible on the load-more row",
  );
});
