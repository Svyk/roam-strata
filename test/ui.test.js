import assert from "node:assert/strict";
import test from "node:test";

import { createSearchWindow } from "../src/ui.js";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createStubElement(tag) {
  const classes = new Set();
  const listeners = new Map();
  const attrs = new Map();

  const el = {
    tag,
    parent: null,
    children: [],
    attrs,
    textContent: "",
    value: "",
    type: "",
    placeholder: "",
    autocomplete: "",
    spellcheck: false,
    inert: false,
    open: false,
    style: {
      props: new Map(),
      setProperty(name, value) {
        this.props.set(name, value);
      },
    },
    get className() {
      return [...classes].join(" ");
    },
    set className(val) {
      classes.clear();
      for (const token of String(val ?? "").split(/\s+/)) {
        if (token) classes.add(token);
      }
    },
    classList: {
      add(...names) {
        for (const n of names) classes.add(n);
      },
      remove(...names) {
        for (const n of names) classes.delete(n);
      },
      contains(name) {
        return classes.has(name);
      },
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    append(...nodes) {
      for (const node of nodes) {
        if (node && node.isFragment) {
          for (const child of node.children) {
            child.parent = this;
            this.children.push(child);
          }
          node.children.length = 0;
        } else if (node) {
          node.parent = this;
          this.children.push(node);
        }
      }
    },
    replaceChildren(...nodes) {
      for (const child of this.children) child.parent = null;
      this.children.length = 0;
      this.append(...nodes);
    },
    remove() {
      if (!this.parent) return;
      const idx = this.parent.children.indexOf(this);
      if (idx !== -1) this.parent.children.splice(idx, 1);
      this.parent = null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      const ev = {
        target: this,
        preventDefault() {},
        stopPropagation() {},
        ...event,
      };
      for (const fn of listeners.get(ev.type) || []) {
        fn(ev);
      }
    },
    focus() {},
    select() {},
    scrollIntoView() {},
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
    },
  };
  return el;
}

function createStubDom() {
  const body = createStubElement("body");
  const doc = {
    body,
    documentElement: createStubElement("html"),
    createElement(tag) {
      return createStubElement(tag);
    },
    createDocumentFragment() {
      return {
        isFragment: true,
        children: [],
        append(...nodes) {
          this.children.push(...nodes);
        },
      };
    },
    createTextNode(text) {
      return { nodeType: 3, textContent: String(text) };
    },
  };
  const win = {
    getComputedStyle() {
      return { backgroundColor: "#ffffff", color: "#182026" };
    },
  };
  return { doc, win };
}

function findByClass(root, className) {
  const out = [];
  const walk = (node) => {
    if (!node || !node.children) return;
    if (node.classList?.contains(className)) out.push(node);
    for (const child of node.children) walk(child);
  };
  walk(root);
  return out;
}

function findByTag(root, tag) {
  const out = [];
  const walk = (node) => {
    if (!node || !node.children) return;
    if (node.tag === tag) out.push(node);
    for (const child of node.children) walk(child);
  };
  walk(root);
  return out;
}

function textOf(node) {
  if (!node) return "";
  if (node.nodeType === 3) return node.textContent;
  if (node.children && node.children.length > 0) {
    return node.children.map(textOf).join("");
  }
  return node.textContent || "";
}

function makeItem(uid, text) {
  return {
    uid,
    isPage: false,
    pageTitle: "Notes",
    pageUid: "pg1",
    text,
    path: [{ uid: "pg1", text: "Notes" }],
    points: 1000,
    marks: [0],
    evidence: [],
  };
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

test("handleLoadMore keeps user's moved selection intact and does not leave two rows selected", async () => {
  const { doc, win } = createStubDom();
  const loadMoreDeferred = deferred();

  const searchSession = {
    cancel() {},
    clearAllCaches() {},
    async search() {
      return {
        cancelled: false,
        query: { include: ["pepper"], exclude: [], ignored: [] },
        levels: 4,
        total: 4,
        missing: [],
        missingTerms: [],
        results: [makeItem("b1", "pepper one"), makeItem("b2", "pepper two")],
        hasMore: true,
        loadMore: () => loadMoreDeferred.promise,
      };
    },
  };

  const handle = createSearchWindow({
    doc,
    win,
    roamApi: {},
    searchSession,
    getSettings: () => ({ levels: 4, searchCode: false, preview: false }),
  });

  const input = findByClass(handle.dialog, "strata-input")[0];
  input.value = "pepper";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();

  // Move selection from row 0 -> row 1 -> Show 50 more (index 2)
  handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowDown" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowDown" });
  assert.equal(findByClass(handle.dialog, "strata-row-selected").length, 1);
  assert.equal(findByClass(handle.dialog, "strata-more-row")[0].classList.contains("strata-row-selected"), true);

  // Trigger loadMore, then move selection back to row 0 while it is still pending
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowUp" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowUp" });

  const rowsBefore = findByClass(handle.dialog, "strata-row");
  assert.equal(rowsBefore[0].classList.contains("strata-row-selected"), true);

  loadMoreDeferred.resolve({
    cancelled: false,
    results: [makeItem("b3", "pepper three"), makeItem("b4", "pepper four")],
    hasMore: false,
    total: 4,
  });
  await flush();

  const rowsAfter = findByClass(handle.dialog, "strata-row");
  assert.equal(rowsAfter.length, 4);
  const selectedRows = findByClass(handle.dialog, "strata-row-selected");
  assert.equal(selectedRows.length, 1);
  assert.equal(selectedRows[0], rowsAfter[0]);
  assert.equal(rowsAfter[0].getAttribute("aria-selected"), "true");
  assert.equal(rowsAfter[2].getAttribute("aria-selected"), "false");

  handle.close();
});

test("handleLoadMore selects the first new row when selection stayed on Show 50 more", async () => {
  const { doc, win } = createStubDom();
  const loadMoreDeferred = deferred();

  const searchSession = {
    cancel() {},
    clearAllCaches() {},
    async search() {
      return {
        cancelled: false,
        query: { include: ["pepper"], exclude: [], ignored: [] },
        levels: 4,
        total: 4,
        missing: [],
        missingTerms: [],
        results: [makeItem("b1", "pepper one"), makeItem("b2", "pepper two")],
        hasMore: true,
        loadMore: () => loadMoreDeferred.promise,
      };
    },
  };

  const handle = createSearchWindow({
    doc,
    win,
    roamApi: {},
    searchSession,
    getSettings: () => ({ levels: 4, searchCode: false, preview: false }),
  });

  const input = findByClass(handle.dialog, "strata-input")[0];
  input.value = "pepper";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();

  handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowDown" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowDown" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });

  loadMoreDeferred.resolve({
    cancelled: false,
    results: [makeItem("b3", "pepper three"), makeItem("b4", "pepper four")],
    hasMore: false,
    total: 4,
  });
  await flush();

  const rowsAfter = findByClass(handle.dialog, "strata-row");
  assert.equal(rowsAfter.length, 4);
  const selectedRows = findByClass(handle.dialog, "strata-row-selected");
  assert.equal(selectedRows.length, 1);
  assert.equal(selectedRows[0], rowsAfter[2]);
  assert.equal(rowsAfter[2].getAttribute("aria-selected"), "true");

  handle.close();
});

test("rows use span marks with per-word colors, render status legend, and mark reference evidence with ↗", async () => {
  const { doc, win } = createStubDom();

  const searchSession = {
    cancel() {},
    clearAllCaches() {},
    async search() {
      return {
        cancelled: false,
        query: { include: ["dentist", "friday", "clinic"], exclude: ["canceled"], ignored: ["the"] },
        levels: 4,
        total: 1,
        closest: false,
        missing: [],
        missingTerms: [],
        results: [
          {
            uid: "b11",
            isPage: false,
            pageTitle: "Daily",
            pageUid: "pg1",
            text: "Friday plan",
            path: [{ uid: "pg1", text: "Daily" }],
            points: 1020,
            marks: [2, 0, 1],
            evidence: [
              { uid: "b12", text: "Downtown clinic", mark: 1, terms: ["clinic"], viaRef: false },
              { uid: "b2", text: "Call the dentist", mark: 2, terms: ["dentist"], viaRef: true },
            ],
            without: null,
          },
        ],
        hasMore: false,
        loadMore: async () => ({ cancelled: false, results: [], hasMore: false, total: 1 }),
      };
    },
  };

  const handle = createSearchWindow({
    doc,
    win,
    roamApi: {},
    searchSession,
    getSettings: () => ({ levels: 4, searchCode: false, preview: false, followRefs: true }),
  });

  const input = findByClass(handle.dialog, "strata-input")[0];
  input.value = "the dentist friday clinic -canceled";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();

  // Never uses <mark>
  assert.equal(findByTag(handle.dialog, "mark").length, 0);

  // Legend in status line
  const statusEl = findByClass(handle.dialog, "strata-status")[0];
  assert.equal(textOf(statusEl), "dentist friday clinic · 1 result · -canceled · ignored: the");
  const legendMarks = findByClass(statusEl, "strata-mark");
  assert.deepEqual(
    legendMarks.map((el) => [el.tag, el.className, el.textContent]),
    [
      ["span", "strata-mark strata-t0", "dentist"],
      ["span", "strata-mark strata-t1", "friday"],
      ["span", "strata-mark strata-t2", "clinic"],
    ],
  );
  assert.equal(findByClass(statusEl, "strata-legend-exclude").length, 0);

  // Row result line marks "Friday" as term 1 (strata-t1)
  const lineEl = findByClass(handle.dialog, "strata-line")[0];
  const lineMarks = findByClass(lineEl, "strata-mark");
  assert.deepEqual(
    lineMarks.map((el) => [el.tag, el.className, el.textContent]),
    [["span", "strata-mark strata-t1", "Friday"]],
  );

  // Evidence lines use ↳ for real child and ↗ for reference, with original query color indices
  const arrows = findByClass(handle.dialog, "strata-evidence-arrow");
  assert.deepEqual(arrows.map((el) => el.textContent), ["↳", "↗"]);

  const evTexts = findByClass(handle.dialog, "strata-evidence-text");
  assert.equal(findByClass(evTexts[0], "strata-t2")[0].textContent, "clinic");
  assert.equal(findByClass(evTexts[1], "strata-t0")[0].textContent, "dentist");

  handle.close();
});

test("near misses render the muted heading, · without word on path lines, and 0 results · N close in status", async () => {
  const { doc, win } = createStubDom();
  let nextResponse = null;

  const searchSession = {
    cancel() {},
    clearAllCaches() {},
    async search() {
      return nextResponse;
    },
  };

  const handle = createSearchWindow({
    doc,
    win,
    roamApi: {},
    searchSession,
    getSettings: () => ({ levels: 4, searchCode: false, preview: false, followRefs: true }),
  });

  const input = findByClass(handle.dialog, "strata-input")[0];

  // Variant 1: all words exist, none gathers all 4
  nextResponse = {
    cancelled: false,
    query: { include: ["pepper", "salt", "steak", "garlic"], exclude: [], ignored: [] },
    levels: 4,
    total: 2,
    closest: true,
    missing: [],
    missingTerms: [],
    results: [
      { ...makeItem("b1", "pepper salt garlic"), without: "steak" },
      { ...makeItem("b2", "pepper steak garlic"), path: [], without: "salt" },
    ],
    hasMore: false,
    loadMore: async () => ({ cancelled: false, results: [], hasMore: false, total: 2 }),
  };

  input.value = "pepper salt steak garlic";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();

  const status1 = findByClass(handle.dialog, "strata-status")[0];
  assert.equal(textOf(status1), "pepper salt steak garlic · 0 results · 2 close");
  const heading1 = findByClass(handle.dialog, "strata-closest-heading")[0];
  assert.equal(heading1.textContent, "No block gathers all 4 words. Closest, each missing one:");
  const paths1 = findByClass(handle.dialog, "strata-path");
  assert.equal(textOf(paths1[0]), "Notes · without steak");
  assert.equal(textOf(paths1[1]), "without salt");

  // Variant 2: one word absent everywhere
  nextResponse = {
    cancelled: false,
    query: { include: ["pepper", "salt", "zzq"], exclude: [], ignored: [] },
    levels: 4,
    total: 1,
    closest: true,
    missing: [2],
    missingTerms: ["zzq"],
    results: [
      { ...makeItem("b3", "pepper salt"), without: "zzq" },
    ],
    hasMore: false,
    loadMore: async () => ({ cancelled: false, results: [], hasMore: false, total: 1 }),
  };

  input.value = "pepper salt zzq";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();

  const status2 = findByClass(handle.dialog, "strata-status")[0];
  assert.equal(textOf(status2), "pepper salt zzq · 0 results · 1 close");
  const heading2 = findByClass(handle.dialog, "strata-closest-heading")[0];
  assert.equal(heading2.textContent, 'No block or page has "zzq". Without it:');
  const paths2 = findByClass(handle.dialog, "strata-path");
  assert.equal(textOf(paths2[0]), "Notes · without zzq");

  handle.close();
});

test("empty-input hint includes ⌥↓ next match and Alt+ArrowDown/Up jump preview findings without moving row selection", async () => {
  const { doc, win } = createStubDom();
  const highlights = new Map();
  class StubHighlight {
    constructor(...ranges) {
      this.ranges = ranges;
    }
  }
  win.CSS = { highlights };
  win.Highlight = StubHighlight;
  doc.createRange = () => ({
    setStart() {},
    setEnd() {},
    getBoundingClientRect: () => ({ top: 100, height: 20 }),
  });

  const roamApi = {
    ui: {
      components: {
        renderBlock({ el }) {
          el.append({ nodeType: 3, data: "pepper and salt and pepper", textContent: "pepper and salt and pepper" });
          return Promise.resolve();
        },
        unmountNode() {},
      },
    },
  };

  const searchSession = {
    cancel() {},
    clearAllCaches() {},
    async search() {
      return {
        cancelled: false,
        query: { include: ["pepper", "salt"], exclude: [], ignored: [] },
        levels: 4,
        total: 2,
        closest: false,
        missing: [],
        missingTerms: [],
        results: [
          makeItem("b1", "pepper and salt"),
          makeItem("b2", "pepper two"),
        ],
        hasMore: false,
        loadMore: async () => ({ cancelled: false, results: [], hasMore: false, total: 2 }),
      };
    },
  };

  const handle = createSearchWindow({
    doc,
    win,
    roamApi,
    searchSession,
    getSettings: () => ({ levels: 4, searchCode: false, preview: true, followRefs: true }),
  });

  const hintEl = findByClass(handle.dialog, "strata-hint")[0];
  assert.ok(hintEl.textContent.includes("⌥↓ next match"));

  const input = findByClass(handle.dialog, "strata-input")[0];
  input.value = "pepper salt";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await new Promise((resolve) => setTimeout(resolve, 180));

  const previewEl = findByClass(handle.dialog, "strata-preview")[0];
  const counterEl = findByClass(handle.dialog, "strata-preview-counter")[0];
  const previewScrollEl = findByClass(handle.dialog, "strata-preview-scroll")[0];
  const previewMountEl = findByClass(handle.dialog, "strata-preview-mount")[0];
  assert.deepEqual(previewEl.children, [counterEl, previewScrollEl]);
  assert.deepEqual(previewScrollEl.children, [previewMountEl]);
  assert.equal(counterEl.textContent, "1 / 3");
  assert.equal(previewEl.style.props.get("--strata-current-bg"), "var(--strata-cur-0)");

  let preventedDown = false;
  handle.dialog.dispatchEvent({
    type: "keydown",
    key: "ArrowDown",
    altKey: true,
    preventDefault() { preventedDown = true; },
  });
  assert.equal(preventedDown, true);
  assert.equal(counterEl.textContent, "2 / 3");

  // Row selection stayed on row 0
  const rows = findByClass(handle.dialog, "strata-row");
  assert.equal(rows[0].classList.contains("strata-row-selected"), true);
  assert.equal(rows[1].classList.contains("strata-row-selected"), false);

  let preventedUp = false;
  handle.dialog.dispatchEvent({
    type: "keydown",
    key: "ArrowUp",
    altKey: true,
    preventDefault() { preventedUp = true; },
  });
  assert.equal(preventedUp, true);
  assert.equal(counterEl.textContent, "1 / 3");

  // Plain ArrowDown still moves row selection
  handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowDown" });
  assert.equal(rows[1].classList.contains("strata-row-selected"), true);

  handle.close();
  assert.equal(highlights.size, 0);
});

test("result line uses the doubled budget (>78 chars) when preview is on and keeps strata-mark spans intact", async () => {
  const { doc, win } = createStubDom();
  const longBlock = "Freshly cracked pepper goes onto the cast iron skillet right before searing the thick ribeye steak with butter and thyme for dinner";
  assert.ok(longBlock.length > 78 && longBlock.length <= 156);

  const searchSession = {
    cancel() {},
    clearAllCaches() {},
    async search() {
      return {
        cancelled: false,
        query: { include: ["pepper", "steak"], exclude: [], ignored: [] },
        levels: 4,
        total: 1,
        closest: false,
        missing: [],
        missingTerms: [],
        results: [makeItem("b1", longBlock)],
        hasMore: false,
        loadMore: async () => ({ cancelled: false, results: [], hasMore: false, total: 1 }),
      };
    },
  };

  const handle = createSearchWindow({
    doc,
    win,
    roamApi: {},
    searchSession,
    getSettings: () => ({ levels: 4, searchCode: false, preview: true, followRefs: true }),
  });

  const input = findByClass(handle.dialog, "strata-input")[0];
  input.value = "pepper steak";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();

  const lineEl = findByClass(handle.dialog, "strata-line")[0];
  const renderedText = textOf(lineEl);
  assert.ok(renderedText.length > 78, `expected >78 chars with doubled budget, got ${renderedText.length}`);
  assert.equal(renderedText, longBlock);
  assert.equal(findByTag(lineEl, "mark").length, 0);
  const marks = findByClass(lineEl, "strata-mark");
  assert.deepEqual(
    marks.map((el) => [el.tag, el.className, el.textContent]),
    [
      ["span", "strata-mark strata-t0", "pepper"],
      ["span", "strata-mark strata-t1", "steak"],
    ],
  );

  handle.close();
});
