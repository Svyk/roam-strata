import assert from "node:assert/strict";
import test from "node:test";

import { createSearchWindow, applySuggestions } from "../src/ui.js";
import { buildScoreModel } from "../src/score.js";
import { createSearchSession } from "../src/search.js";
import { SAVED_SETTING } from "../src/saved.js";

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

function makeQuery({ include = [], exclude = [], ignored = [] } = {}) {
  return {
    include,
    exclude,
    refInclude: [],
    refExclude: [],
    scopes: [],
    terms: include.map((term) => ({ kind: "word", term, quoted: false })),
    spans: [],
    ignored,
  };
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
        query: makeQuery({ include: ["pepper"], exclude: [], ignored: [] }),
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
        query: makeQuery({ include: ["pepper"], exclude: [], ignored: [] }),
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
        query: makeQuery({ include: ["dentist", "friday", "clinic"], exclude: ["canceled"], ignored: ["the"] }),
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

  // Variant 1: zero exact results -> v0.3.1 merged near misses (closest: true)
  nextResponse = {
    cancelled: false,
    query: makeQuery({ include: ["pepper", "salt", "steak", "garlic"], exclude: [], ignored: [] }),
    levels: 4,
    total: 2,
    exactTotal: 2,
    formTotal: 0,
    closest: true,
    weak: false,
    missing: [],
    missingTerms: [],
    results: [
      { ...makeItem("b1", "pepper salt garlic"), without: "steak" },
      { ...makeItem("b2", "pepper steak garlic"), path: [], without: "salt" },
    ],
    groups: [],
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
  assert.equal(findByClass(handle.dialog, "strata-groups-heading").length, 0);
  const paths1 = findByClass(handle.dialog, "strata-path");
  assert.equal(textOf(paths1[0]), "Notes · without steak");
  assert.equal(textOf(paths1[1]), "without salt");

  // Variant 2: one word absent everywhere -> v0.3.1 closest with missing-word sentence
  nextResponse = {
    cancelled: false,
    query: makeQuery({ include: ["pepper", "salt", "zzq"], exclude: [], ignored: [] }),
    levels: 4,
    total: 1,
    exactTotal: 1,
    formTotal: 0,
    closest: true,
    weak: false,
    missing: [2],
    missingTerms: ["zzq"],
    results: [
      { ...makeItem("b3", "pepper salt"), without: "zzq" },
    ],
    groups: [],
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

  // Variant 3: the word exists only outside the scope
  nextResponse = {
    ...nextResponse,
    query: makeQuery({ include: ["pepper", "salt", "statin"], exclude: [], ignored: [] }),
    missing: [2],
    missingTerms: ["statin"],
    missingFiltered: [2],
    scopes: ["Garden"],
    results: [{ ...makeItem("b3", "pepper salt"), without: "statin" }],
  };

  input.value = "pepper salt statin in:[[Garden]]";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();

  const heading3 = findByClass(handle.dialog, "strata-closest-heading")[0];
  assert.equal(heading3.textContent, 'No "statin" inside the scope. Without it:');

  // Variant 4: weak exact results (< 50 pts) + loadMore + per-word groups -> status shows both, loadMore pages exact before groups
  nextResponse = {
    cancelled: false,
    query: makeQuery({ include: ["alpha", "beta", "sauna"], exclude: [], ignored: [] }),
    levels: 4,
    total: 2,
    exactTotal: 2,
    formTotal: 0,
    closest: false,
    weak: true,
    missing: [],
    missingTerms: [],
    results: [makeItem("ex1", "alpha beta sauna weak 1", { points: 20 })],
    groups: [
      {
        without: "sauna",
        termIndex: 2,
        results: [{ ...makeItem("gr1", "alpha beta strong", { points: 2000 }), without: "sauna", terms: ["alpha", "beta", "sauna"] }],
      },
    ],
    hasMore: true,
    loadMore: async () => ({
      cancelled: false,
      results: [makeItem("ex2", "alpha beta sauna weak 2", { points: 10 })],
      hasMore: false,
      total: 2,
      exactTotal: 2,
      formTotal: 0,
    }),
  };

  input.value = "alpha beta sauna";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();

  const status4 = findByClass(handle.dialog, "strata-status")[0];
  assert.equal(textOf(status4), "alpha beta sauna · 2 results · 1 group");
  const groupsHeading4 = findByClass(handle.dialog, "strata-groups-heading")[0];
  assert.equal(groupsHeading4.textContent, "One word may be off. Each without one word:");
  const groupHeadings4 = findByClass(handle.dialog, "strata-group-heading");
  assert.deepEqual(groupHeadings4.map((h) => textOf(h)), ['Without "sauna":']);
  const dropped4 = findByClass(handle.dialog, "strata-dropped");
  assert.deepEqual(dropped4.map((d) => d.textContent), ["sauna"]);
  // ArrowDown moves to Show 50 more, Enter loads ex2 before the group row
  handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowDown" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();
  const rowsAfterLoad = findByClass(handle.dialog, "strata-row");
  assert.equal(rowsAfterLoad.length, 3);
  assert.ok(textOf(rowsAfterLoad[1]).includes("weak 2"), "loaded exact row sits before the groups section");
  assert.ok(textOf(rowsAfterLoad[2]).includes("without sauna"));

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
        query: makeQuery({ include: ["pepper", "salt"], exclude: [], ignored: [] }),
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
        query: makeQuery({ include: ["pepper", "steak"], exclude: [], ignored: [] }),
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

function makeResponse(terms, extra = {}) {
  const include = terms.filter((t) => t.kind === "word").map((t) => t.term);
  return {
    cancelled: false,
    query: {
      include,
      exclude: [],
      refInclude: terms.filter((t) => t.kind === "ref").map((t) => t.title),
      refExclude: [],
      scopes: [],
      terms,
      spans: [],
      ignored: [],
      ...(extra.query || {}),
    },
    levels: 4,
    total: 1,
    closest: false,
    missing: [],
    missingTerms: [],
    missingScopes: [],
    scopes: [],
    hidden: [],
    results: [makeItem("b1", "pepper and salt")],
    hasMore: false,
    loadMore: async () => ({ cancelled: false, results: [], hasMore: false, total: 1 }),
    ...extra,
    ...(extra.query ? { query: { ...makeQuery({ include }), terms, ...extra.query } } : {}),
  };
}

function words(...list) {
  return list.map((term) => ({ kind: "word", term, quoted: false }));
}

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function fakeSettingsApi({ canSet = true, pinned = null } = {}) {
  const store = new Map();
  if (pinned) store.set(SAVED_SETTING, pinned);
  return {
    canSet,
    store,
    get: (key) => store.get(key) ?? null,
    set: async (key, value) => {
      store.set(key, value);
    },
  };
}

function openWindow(overrides = {}) {
  const { doc, win } = createStubDom();
  const searches = [];
  const session = {
    cancel() {},
    clearAllCaches() {},
    async search(text, options) {
      searches.push({ text, options });
      return overrides.respond ? overrides.respond(text, options) : makeResponse(words(...text.split(/\s+/)));
    },
    ...(overrides.session || {}),
  };
  const roamCalls = [];
  const roamApi = {
    ui: {
      mainWindow: {
        openBlock: async (arg) => roamCalls.push(["block", arg.block.uid]),
        openPage: async (arg) => roamCalls.push(["page", arg.page.uid]),
      },
      rightSidebar: { addWindow: async (arg) => roamCalls.push(["sidebar", arg.window["block-uid"]]) },
    },
  };
  const handle = createSearchWindow({
    doc,
    win,
    roamApi,
    searchSession: session,
    getSettings: () => ({ levels: 4, searchCode: false, preview: false, followRefs: true, hiddenBranches: ["Private"], reveal: true, ...(overrides.settings || {}) }),
    storage: overrides.storage ?? null,
    settingsApi: overrides.settingsApi ?? null,
    graphName: "G",
    reveal: overrides.reveal ?? null,
  });
  const input = findByClass(handle.dialog, "strata-input")[0];
  const key = (event) => {
    const state = { prevented: false };
    handle.dialog.dispatchEvent({ type: "keydown", preventDefault() { state.prevented = true; }, ...event });
    return state;
  };
  const type = (value) => {
    input.value = value;
    input.dispatchEvent({ type: "input" });
  };
  const statusText = () => textOf(findByClass(handle.dialog, "strata-status")[0] ?? findByClass(handle.dialog, "strata-hint")[0]);
  return { handle, input, key, type, searches, roamCalls, statusText, session, doc };
}

async function runQuery(env, text) {
  env.type(text);
  env.key({ key: "Enter" });
  await flush();
}

test("status line shows ref terms as typed in their colors, scopes, excluded refs, hidden branches and ignored", async () => {
  const terms = [
    { kind: "word", term: "pepper", quoted: false },
    { kind: "ref", term: "Spices", title: "Spices", raw: "#Spices" },
    { kind: "ref", term: "Meal Plans", title: "Meal Plans", raw: "[[Meal Plans]]" },
  ];
  const env = openWindow({
    respond: () => makeResponse(terms, {
      query: { exclude: ["old"], refExclude: ["Draft"], scopes: ["Work"], ignored: ["the"] },
      hidden: ["Private", "Journal"],
    }),
  });
  await runQuery(env, "pepper #Spices [[Meal Plans]] in:[[Work]] -old -[[Draft]]");

  const statusEl = findByClass(env.handle.dialog, "strata-status")[0];
  assert.equal(
    textOf(statusEl),
    "pepper #Spices [[Meal Plans]] · 1 result · in [[Work]] · -old -[[Draft]] · hidden: Private, Journal · ignored: the",
  );
  assert.deepEqual(
    findByClass(statusEl, "strata-mark").map((el) => [el.className, el.textContent]),
    [["strata-mark strata-t0", "pepper"], ["strata-mark strata-t1", "#Spices"], ["strata-mark strata-t2", "[[Meal Plans]]"]],
  );
  assert.deepEqual(env.searches[0].options.hiddenBranches, ["Private"], "Hidden branches reach the search");
  env.handle.close();
});

test("a refs-only query has terms but no words: it still searches, colors the legend and highlights the title", async () => {
  const terms = [{ kind: "ref", term: "Spices", title: "Spices", raw: "[[Spices]]" }];
  const env = openWindow({
    respond: () => makeResponse(terms, { results: [makeItem("b1", "Add Spices to taste")], query: { include: [] } }),
  });
  await runQuery(env, "[[Spices]]");
  assert.equal(textOf(findByClass(env.handle.dialog, "strata-status")[0]), "[[Spices]] · 1 result");
  const marks = findByClass(findByClass(env.handle.dialog, "strata-line")[0], "strata-mark");
  assert.deepEqual(marks.map((el) => [el.className, el.textContent]), [["strata-mark strata-t0", "Spices"]]);
  env.handle.close();
});

test("an unresolved scope says No page named and an unresolved ref include names the page", async () => {
  const scoped = openWindow({
    respond: () => ({ ...makeResponse(words("pepper")), total: 0, results: [], missingScopes: ["Zed"], scopes: ["Zed"] }),
  });
  await runQuery(scoped, "pepper in:[[Zed]]");
  assert.equal(textOf(findByClass(scoped.handle.dialog, "strata-status")[0]), 'No page named "Zed"');
  scoped.handle.close();

  const terms = [{ kind: "ref", term: "Recipe", title: "Recipe", raw: "[[Recipe]]" }, ...words("stew")];
  const missing = openWindow({
    respond: () => ({ ...makeResponse(terms), total: 0, results: [], missing: [0], missingTerms: ["Recipe"], unresolvedRefs: ["Recipe"] }),
  });
  await runQuery(missing, "[[Recipe]] stew");
  assert.equal(findByClass(missing.handle.dialog, "strata-empty")[0].textContent, 'No page named "Recipe".');
  missing.handle.close();
});

test("a word or page that exists but is filtered out says so, and only an unresolved page says No page named", async () => {
  const empty = (extra) => ({ ...makeResponse(words("statin")), total: 0, results: [], missing: [0], missingTerms: ["statin"], ...extra });
  const scoped = openWindow({ respond: () => empty({ missingFiltered: [0], scopes: ["Peter Attia"] }) });
  await runQuery(scoped, "statin in:[[Peter Attia]]");
  assert.equal(findByClass(scoped.handle.dialog, "strata-empty")[0].textContent, 'No "statin" inside the scope.');
  scoped.handle.close();

  const excluded = openWindow({ respond: () => empty({ missingFiltered: [0] }) });
  await runQuery(excluded, "statin -[[Archive]]");
  assert.equal(findByClass(excluded.handle.dialog, "strata-empty")[0].textContent, 'No "statin" outside the excluded branches.');
  excluded.handle.close();

  const absent = openWindow({ respond: () => empty({ missingFiltered: [] }) });
  await runQuery(absent, "statin in:[[Peter Attia]]");
  assert.equal(findByClass(absent.handle.dialog, "strata-empty")[0].textContent, 'No block or page has "statin".');
  absent.handle.close();

  const terms = [{ kind: "ref", term: "Recipes", title: "recipes", raw: "[[recipes]]" }];
  const resolved = openWindow({
    respond: () => ({ ...makeResponse(terms), total: 0, results: [], missing: [0], missingTerms: ["Recipes"], missingFiltered: [0], scopes: ["Work"], unresolvedRefs: [] }),
  });
  await runQuery(resolved, "[[recipes]] in:[[Work]]");
  assert.equal(findByClass(resolved.handle.dialog, "strata-empty")[0].textContent, 'No "Recipes" inside the scope.');
  resolved.handle.close();
});

test("the hint names pinning and page syntax and stays one line", () => {
  const env = openWindow();
  const hint = findByClass(env.handle.dialog, "strata-hint")[0].textContent;
  assert.ok(hint.includes("⌥P pin"));
  assert.ok(hint.includes("[[page]]") && hint.includes("in:[[page]]"));
  assert.equal(hint.includes("\n"), false);
  env.handle.close();
});

test("applySuggestions replaces the exact span of every suggested token and nothing else", () => {
  assert.equal(
    applySuggestions('ezetimbe  "ezetimbe" -ezetimbe lowers', [{ term: "ezetimbe", suggestion: "ezetimibe", kind: "word" }]),
    'ezetimibe  "ezetimbe" -ezetimbe lowers',
    "quoted and excluded tokens stay",
  );
  assert.equal(
    applySuggestions("ezetimbe cholestrol", [
      { term: "ezetimbe", suggestion: "ezetimibe", kind: "word" },
      { term: "cholestrol", suggestion: "cholesterol", kind: "word" },
    ]),
    "ezetimibe cholesterol",
  );
  assert.equal(
    applySuggestions("ezetimbe a ezetimbe", [{ term: "ezetimbe", suggestion: "ezetimibe", kind: "word" }]),
    "ezetimibe a ezetimibe",
    "every occurrence",
  );
  assert.equal(
    applySuggestions("stew [[Recipe]] #Recipe #[[Recipe]]", [{ term: "Recipe", suggestion: "Recipes", kind: "ref" }]),
    "stew [[Recipes]] #Recipes #[[Recipes]]",
  );
  assert.equal(
    applySuggestions("[[Meal plan]] x", [{ term: "Meal plan", suggestion: "Meal Plans", kind: "ref" }]),
    "[[Meal Plans]] x",
  );
  assert.equal(
    applySuggestions("#Recipe", [{ term: "Recipe", suggestion: "Meal Plans", kind: "ref" }]),
    "#[[Meal Plans]]",
    "a hashtag cannot hold a space",
  );
  assert.equal(applySuggestions("pepper", []), "pepper");
  assert.equal(
    applySuggestions("[[recipe]] #Recipe", [{ term: "Recipe", suggestion: "Recipes", kind: "ref" }]),
    "[[Recipes]] #Recipes",
    "refs match whatever the case the page was typed in",
  );
  assert.equal(
    applySuggestions("#Recipe and #Meal", [
      { term: "Recipe", suggestion: "Recipes.", kind: "ref" },
      { term: "Meal", suggestion: "Meals)", kind: "ref" },
    ]),
    "#[[Recipes.]] and #[[Meals)]]",
    "a hashtag cannot end in punctuation",
  );
});

test("suggestions patch the status line, Tab (preventDefault) and a click replace the spans and search again", async () => {
  const items = [{ term: "ezetimbe", suggestion: "ezetimibe", kind: "word" }];
  const calls = [];
  const env = openWindow({
    respond: (text) => (text.includes("ezetimibe")
      ? makeResponse(words("ezetimibe", "lowers"))
      : { ...makeResponse(words("ezetimbe", "lowers")), total: 0, results: [], missing: [0], missingTerms: ["ezetimbe"] }),
    session: {
      async suggest(parsed, options) {
        calls.push([parsed, typeof options.isCancelled]);
        return { cancelled: false, suggestions: { ezetimbe: "ezetimibe" }, items };
      },
    },
  });
  await runQuery(env, "ezetimbe lowers");
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], "function");
  await flush();
  assert.equal(env.statusText(), 'ezetimbe lowers · 0 results · no "ezetimbe" · did you mean ezetimibe?');

  const tab = env.key({ key: "Tab" });
  assert.equal(tab.prevented, true);
  assert.equal(env.input.value, "ezetimibe lowers");
  await flush();
  assert.equal(env.searches.at(-1).text, "ezetimibe lowers");
  assert.equal(env.key({ key: "Tab" }).prevented, false, "no suggestion left: Tab keeps its default");

  // Click path
  const click = openWindow({
    respond: (text) => (text.includes("ezetimibe")
      ? makeResponse(words("ezetimibe"))
      : { ...makeResponse(words("ezetimbe")), total: 0, results: [], missing: [0], missingTerms: ["ezetimbe"] }),
    session: { suggest: async () => ({ cancelled: false, suggestions: { ezetimbe: "ezetimibe" }, items }) },
  });
  await runQuery(click, "ezetimbe");
  await flush();
  const link = findByClass(click.handle.dialog, "strata-suggest")[0];
  assert.equal(link.textContent, "did you mean ezetimibe?");
  link.dispatchEvent({ type: "click" });
  assert.equal(click.input.value, "ezetimibe");
  await flush();
  assert.equal(click.searches.at(-1).text, "ezetimibe");
  env.handle.close();
  click.handle.close();
});

test("a search that finds nothing missing never calls suggest, and a cancelled suggestion leaves the status alone", async () => {
  let suggestCalls = 0;
  const env = openWindow({ session: { suggest: async () => { suggestCalls += 1; return { cancelled: true }; } } });
  await runQuery(env, "pepper");
  assert.equal(suggestCalls, 0);

  const missing = openWindow({
    respond: () => ({ ...makeResponse(words("zzzz")), total: 0, results: [], missing: [0], missingTerms: ["zzzz"] }),
    session: { suggest: async () => ({ cancelled: true }) },
  });
  await runQuery(missing, "zzzz");
  await flush();
  assert.equal(findByClass(missing.handle.dialog, "strata-suggest").length, 0);
  assert.equal(missing.key({ key: "Tab" }).prevented, false);
  env.handle.close();
  missing.handle.close();
});

test("Alt+P (by event.code) pins the current query seeded from the top results; canSet false shows a notice", async () => {
  const settingsApi = fakeSettingsApi();
  const env = openWindow({ settingsApi, storage: fakeStorage() });
  await runQuery(env, "pepper salt");

  const pressed = env.key({ key: "π", code: "KeyP", altKey: true });
  assert.equal(pressed.prevented, true);
  await flush();
  const pinned = settingsApi.store.get(SAVED_SETTING);
  assert.equal(pinned.length, 1);
  assert.equal(pinned[0].query, "pepper salt");
  assert.deepEqual(pinned[0].seenUids, ["b1"]);
  assert.equal(pinned[0].total, 1);
  assert.equal(textOf(findByClass(env.handle.dialog, "strata-status")[0]), "Pinned");

  env.key({ key: "π", code: "KeyP", altKey: true });
  await flush();
  assert.equal(textOf(findByClass(env.handle.dialog, "strata-status")[0]), "Already pinned");
  assert.equal(settingsApi.store.get(SAVED_SETTING).length, 1);
  env.handle.close();

  const off = openWindow({ settingsApi: fakeSettingsApi({ canSet: false }), storage: fakeStorage() });
  await runQuery(off, "pepper salt");
  const blocked = off.key({ key: "π", code: "KeyP", altKey: true });
  assert.equal(blocked.prevented, true);
  assert.equal(textOf(findByClass(off.handle.dialog, "strata-status")[0]), "Pinning is off for this graph");
  off.handle.close();
});

test("Alt+P seeds the pin from a frecency-free uids pass, not from the displayed rows", async () => {
  const settingsApi = fakeSettingsApi();
  const env = openWindow({
    settingsApi,
    storage: fakeStorage(),
    respond: (text, options) => (options.uidsOnly
      ? { cancelled: false, total: 1, topUids: ["plain1", "b1"], results: [], hasMore: false }
      : makeResponse(words("pepper", "salt"))),
  });
  await runQuery(env, "pepper salt");
  env.key({ key: "π", code: "KeyP", altKey: true });
  await flush();
  await flush();
  const [entry] = settingsApi.store.get(SAVED_SETTING);
  assert.deepEqual(entry.seenUids, ["plain1", "b1"]);
  const seed = env.searches.find((item) => item.options.uidsOnly);
  assert.equal(seed.options.frecency, false);
  assert.equal(seed.options.limit, 50);
  assert.equal(textOf(findByClass(env.handle.dialog, "strata-status")[0]), "Pinned");
  env.handle.close();
});

test("empty input lists pinned rows then recent rows; Enter runs the query, Shift/Alt+Enter are ignored, preview is cleared", async () => {
  const settingsApi = fakeSettingsApi({
    pinned: [{ query: "pepper salt", pinnedAt: 1, seenUids: ["old"], total: 7, lastOpenedAt: 1 }],
  });
  const storage = fakeStorage({
    "strata:recent:G": JSON.stringify([{ query: "dentist friday", total: 3, at: 5 }, { query: "pepper salt", total: 7, at: 4 }]),
  });
  const env = openWindow({ settingsApi, storage, settings: { preview: false } });

  const rows = findByClass(env.handle.dialog, "strata-saved-row");
  assert.deepEqual(rows.map((row) => textOf(row)), ["pepper salt7 results", "dentist friday3 results", "pepper salt7 results"]);
  assert.deepEqual(findByClass(env.handle.dialog, "strata-saved-heading").map((el) => el.textContent), ["Pinned", "Recent"]);
  assert.equal(rows[0].classList.contains("strata-row-selected"), true);

  env.key({ key: "ArrowDown" });
  assert.equal(rows[1].classList.contains("strata-row-selected"), true);

  env.key({ key: "Enter", shiftKey: true });
  env.key({ key: "Enter", altKey: true });
  await flush();
  assert.equal(env.searches.length, 0, "modified Enter does nothing on a saved row");

  env.key({ key: "Enter" });
  await flush();
  assert.equal(env.input.value, "dentist friday");
  assert.equal(env.searches.length, 1);
  assert.equal(env.searches[0].text, "dentist friday");
  assert.equal(findByClass(env.handle.dialog, "strata-saved-row").length, 0, "results replace the saved rows");

  env.type("");
  await flush();
  assert.equal(findByClass(env.handle.dialog, "strata-saved-row").length, 3, "clearing the input brings them back");
  env.handle.close();
});

test("opening a pinned row updates seenUids, total and lastOpenedAt when its search completes", async () => {
  const settingsApi = fakeSettingsApi({
    pinned: [{ query: "pepper salt", pinnedAt: 1, seenUids: ["old"], total: 7, lastOpenedAt: 1 }],
  });
  const env = openWindow({
    settingsApi,
    storage: fakeStorage(),
    respond: (text, options) => (options.uidsOnly
      ? { cancelled: false, total: 1, topUids: ["plain1", "plain2"], results: [], hasMore: false }
      : makeResponse(words("pepper", "salt"))),
  });
  env.key({ key: "Enter" });
  await flush();
  await flush();
  const [entry] = settingsApi.store.get(SAVED_SETTING);
  assert.deepEqual(entry.seenUids, ["plain1", "plain2"], "seen uids come from the frecency-free pass, not the displayed rows");
  assert.equal(entry.total, 1);
  assert.ok(entry.lastOpenedAt > 1);
  const seed = env.searches.find((item) => item.options.uidsOnly);
  assert.equal(seed.options.frecency, false);
  assert.equal(seed.options.limit, 50);
  assert.equal(seed.options.standalone, true, "it must not cancel the loadMore of the displayed results");
  env.handle.close();
});

test("Alt+P on an empty input unpins the selected pinned row and ignores recent rows", async () => {
  const settingsApi = fakeSettingsApi({
    pinned: [
      { query: "a b", pinnedAt: 1, seenUids: [], total: 1, lastOpenedAt: 1 },
      { query: "c d", pinnedAt: 1, seenUids: [], total: 2, lastOpenedAt: 1 },
    ],
  });
  const storage = fakeStorage({ "strata:recent:G": JSON.stringify([{ query: "e f", total: 3, at: 1 }]) });
  const env = openWindow({ settingsApi, storage });
  env.key({ key: "ArrowDown" });
  env.key({ key: "p", code: "KeyP", altKey: true });
  await flush();
  assert.deepEqual(settingsApi.store.get(SAVED_SETTING).map((item) => item.query), ["a b"]);
  assert.deepEqual(findByClass(env.handle.dialog, "strata-saved-row").map((row) => textOf(row).slice(0, 3)), ["a b", "e f"]);

  env.key({ key: "ArrowDown" });
  env.key({ key: "p", code: "KeyP", altKey: true });
  await flush();
  assert.equal(settingsApi.store.get(SAVED_SETTING).length, 1, "a recent row cannot be unpinned");
  env.handle.close();
});

test("pinned rows refresh in the background with uids only, show N new, and any keystroke cancels it", async () => {
  const settingsApi = fakeSettingsApi({
    pinned: [
      { query: "one two", pinnedAt: 1, seenUids: ["a", "b"], total: 2, lastOpenedAt: 1 },
      { query: "three four", pinnedAt: 1, seenUids: ["a"], total: 1, lastOpenedAt: 1 },
    ],
  });
  const env = openWindow({
    settingsApi,
    storage: fakeStorage(),
    respond: (text, options) => (options.uidsOnly
      ? { cancelled: false, total: 3, topUids: ["a", "b", "c"], results: [], hasMore: false }
      : makeResponse(words("x"))),
  });
  assert.equal(env.searches.length, 0, "nothing runs at once");
  await new Promise((resolve) => setTimeout(resolve, 600));

  assert.equal(env.searches.length, 2);
  assert.deepEqual(env.searches.map((item) => item.options.uidsOnly), [true, true]);
  assert.equal(env.searches[0].options.limit, 50);
  assert.equal(env.searches[0].options.frecency, false);
  assert.equal(typeof env.searches[0].options.isCancelled, "function");
  assert.deepEqual(findByClass(env.handle.dialog, "strata-saved-meta").map((el) => el.textContent), ["3 results · 1 new", "3 results · 2 new"]);
  env.handle.close();

  const cancelled = openWindow({
    settingsApi,
    storage: fakeStorage(),
    respond: () => ({ cancelled: false, total: 3, topUids: ["a"], results: [], hasMore: false }),
  });
  await new Promise((resolve) => setTimeout(resolve, 150));
  cancelled.type("p");
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(cancelled.searches.every((item) => !item.options.uidsOnly), true, "no refresh ran after a keystroke");
  cancelled.handle.close();

  const moved = openWindow({
    settingsApi,
    storage: fakeStorage(),
    respond: () => ({ cancelled: false, total: 3, topUids: ["a"], results: [], hasMore: false }),
  });
  moved.key({ key: "ArrowDown" });
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(moved.searches.length, 0, "a selection change cancels the refresh");
  moved.handle.close();
});

test("closing the window cancels a pending refresh", async () => {
  const env = openWindow({
    settingsApi: fakeSettingsApi({ pinned: [{ query: "a b", pinnedAt: 1, seenUids: [], total: 1, lastOpenedAt: 1 }] }),
    storage: fakeStorage(),
  });
  env.handle.close();
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(env.searches.length, 0);
});

test("opening, copying and opening an evidence line record frecency and the recent query", async () => {
  const storage = fakeStorage();
  const withEvidence = {
    ...makeItem("res1", "Friday plan"),
    marks: [0, 1],
    evidence: [{ uid: "ev1", text: "dentist", mark: 1, terms: ["dentist"], viaRef: false }],
  };
  const env = openWindow({
    storage,
    respond: () => makeResponse(words("friday", "dentist"), { results: [withEvidence], total: 5 }),
  });
  await runQuery(env, "friday dentist");

  env.key({ key: "Enter", altKey: true });
  await flush();
  let opens = JSON.parse(storage.map.get("strata:opens:G"));
  assert.deepEqual(Object.keys(opens), ["res1"]);
  assert.equal(opens.res1.s, 1);
  assert.deepEqual(JSON.parse(storage.map.get("strata:recent:G")).map((item) => [item.query, item.total]), [["friday dentist", 5]]);

  findByClass(env.handle.dialog, "strata-evidence")[0].dispatchEvent({ type: "click" });
  opens = JSON.parse(storage.map.get("strata:opens:G"));
  assert.deepEqual(Object.keys(opens).sort(), ["ev1", "res1"]);
  assert.deepEqual(env.roamCalls, [["block", "ev1"]]);
});

test("a result opened with Enter unfolds closed ancestors first, then opens and starts the reveal", async () => {
  const order = [];
  const starts = [];
  const withEvidence = {
    ...makeItem("res1", "Friday plan"),
    marks: [0, 1, 2],
    evidence: [
      { uid: "ev1", text: "dentist", mark: 1, terms: ["dentist"], viaRef: false },
      { uid: "ev2", text: "clinic", mark: 2, terms: ["clinic"], viaRef: true },
    ],
  };
  const env = openWindow({
    reveal: { start: (plan) => { order.push("reveal"); starts.push(plan); }, clear() {} },
    respond: () => makeResponse(words("friday", "dentist", "clinic"), { results: [withEvidence] }),
    session: {
      async revealPlan(uid, evidence) {
        order.push(["plan", uid, evidence.map((ev) => ev.uid)]);
        return { ancestors: ["mid"], toExpand: ["mid"] };
      },
      async expandBlocks(uids) {
        order.push(["expand", uids]);
        return uids.length;
      },
    },
  });
  await runQuery(env, "friday dentist clinic");

  env.key({ key: "Enter" });
  await flush();
  assert.deepEqual(order[0], ["plan", "res1", ["ev1", "ev2"]]);
  assert.deepEqual(order[1], ["expand", ["mid"]]);
  assert.deepEqual(env.roamCalls, [["block", "res1"]]);
  assert.equal(order[2], "reveal");
  assert.deepEqual(starts[0], { resultUid: "res1", evidenceUids: ["res1", "ev1"], terms: ["friday", "dentist", "clinic"] });
});

test("reveal evidence is the mark-0 result first, then real evidence by mark, never a reference", async () => {
  const starts = [];
  const result = {
    ...makeItem("res1", "Friday plan"),
    marks: [0, 3, 1, 2],
    evidence: [
      { uid: "near", text: "a", mark: 1, terms: ["a"], viaRef: false },
      { uid: "ref", text: "b", mark: 1, terms: ["b"], viaRef: true },
      { uid: "far", text: "c", mark: 3, terms: ["c"], viaRef: false },
      { uid: "mid", text: "d", mark: 2, terms: ["d"], viaRef: false },
    ],
  };
  const env = openWindow({
    reveal: { start: (plan) => starts.push(plan), clear() {} },
    respond: () => makeResponse(words("a", "b", "c", "d"), { results: [result] }),
    session: { revealPlan: async () => ({ ancestors: [], toExpand: [] }), expandBlocks: async () => 0 },
  });
  await runQuery(env, "a b c d");
  env.key({ key: "Enter" });
  await flush();
  assert.deepEqual(starts[0].evidenceUids, ["res1", "near", "mid", "far"]);

  const refOnly = { ...makeItem("res2", "Only a reference"), marks: [1], evidence: [{ uid: "ref", text: "b", mark: 1, terms: ["b"], viaRef: true }] };
  const second = openWindow({
    reveal: { start: (plan) => starts.push(plan), clear() {} },
    respond: () => makeResponse(words("b"), { results: [refOnly] }),
    session: { revealPlan: async () => ({ ancestors: [], toExpand: [] }), expandBlocks: async () => 0 },
  });
  await runQuery(second, "b");
  const before = starts.length;
  second.key({ key: "Enter" });
  await flush();
  assert.equal(starts.length, before + 1);
  assert.deepEqual(starts.at(-1).evidenceUids, [], "a reference is never waited for, scrolled to or flashed");
});

test("Alt+P on a pinned row reports a failed save, and a keystroke during the save keeps the results on screen", async () => {
  const pinned = [{ query: "a b", pinnedAt: 1, seenUids: [], total: 1, lastOpenedAt: 1 }];
  const failing = fakeSettingsApi({ pinned });
  failing.set = async () => {
    throw new Error("no write");
  };
  const env = openWindow({ settingsApi: failing, storage: fakeStorage() });
  env.key({ key: "p", code: "KeyP", altKey: true });
  await flush();
  assert.equal(env.statusText(), "Could not save");
  assert.equal(findByClass(env.handle.dialog, "strata-saved-row").length, 1, "the row stays pinned");
  env.handle.close();

  const slow = fakeSettingsApi({ pinned });
  const gate = deferred();
  slow.set = async (key, value) => {
    await gate.promise;
    slow.store.set(key, value);
  };
  const typing = openWindow({ settingsApi: slow, storage: fakeStorage() });
  typing.key({ key: "p", code: "KeyP", altKey: true });
  typing.type("pepper");
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(findByClass(typing.handle.dialog, "strata-row").length, 1);
  gate.resolve();
  await flush();
  assert.equal(findByClass(typing.handle.dialog, "strata-saved-row").length, 0, "the saved list did not replace the results");
  assert.equal(findByClass(typing.handle.dialog, "strata-row").length, 1);
  typing.handle.close();
});

test("any key cancels the pending background refresh", async () => {
  const env = openWindow({
    settingsApi: fakeSettingsApi({ pinned: [{ query: "a b", pinnedAt: 1, seenUids: [], total: 1, lastOpenedAt: 1 }] }),
    storage: fakeStorage(),
    respond: () => ({ cancelled: false, total: 3, topUids: ["a"], results: [], hasMore: false }),
  });
  await new Promise((resolve) => setTimeout(resolve, 150));
  env.key({ key: "Shift" });
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(env.searches.length, 0);
  env.handle.close();
});

test("reveal is skipped for the sidebar, when the setting is off, and unfolds nothing for an evidence-line open", async () => {
  const starts = [];
  let plans = 0;
  const reveal = { start: (plan) => starts.push(plan), clear() {} };
  const withEvidence = {
    ...makeItem("res1", "Friday plan"),
    marks: [0, 1],
    evidence: [{ uid: "ev1", text: "dentist", mark: 1, terms: ["dentist"], viaRef: false }],
  };
  const respond = () => makeResponse(words("friday", "dentist"), { results: [withEvidence] });
  const session = { revealPlan: async () => { plans += 1; return { ancestors: [], toExpand: [] }; }, expandBlocks: async () => 0 };

  const side = openWindow({ reveal, respond, session });
  await runQuery(side, "friday dentist");
  side.key({ key: "Enter", shiftKey: true });
  await flush();
  assert.deepEqual(side.roamCalls, [["sidebar", "res1"]]);
  assert.equal(starts.length, 0);
  assert.equal(plans, 0);

  const off = openWindow({ reveal, respond, session, settings: { reveal: false } });
  await runQuery(off, "friday dentist");
  off.key({ key: "Enter" });
  await flush();
  assert.deepEqual(off.roamCalls, [["block", "res1"]]);
  assert.equal(starts.length, 0);
  assert.equal(plans, 0);

  const ev = openWindow({ reveal, respond, session });
  await runQuery(ev, "friday dentist");
  findByClass(ev.handle.dialog, "strata-evidence")[0].dispatchEvent({ type: "click" });
  assert.deepEqual(ev.roamCalls, [["block", "ev1"]]);
  assert.equal(plans, 0, "no unfolding for an evidence line");
  assert.deepEqual(starts, [{ resultUid: "ev1", evidenceUids: ["ev1"], terms: ["friday", "dentist"] }]);
});

function formItem(uid, text, extra = {}) {
  return { ...makeItem(uid, text), wordForm: true, ...extra };
}

test("v0.3.1 the forms heading appears once before the first forms-only row, also across loadMore", async () => {
  const exact = makeItem("b1", "she searches daily");
  const first = formItem("b2", "search only", { terms: ["search"] });
  const later = formItem("b3", "searching again", { terms: ["search"] });
  const env = openWindow({
    respond: () => makeResponse(words("searches"), {
      results: [exact, first],
      total: 3,
      exactTotal: 1,
      formTotal: 2,
      hasMore: true,
      loadMore: async () => ({
        cancelled: false,
        results: [later],
        hasMore: false,
        total: 3,
        exactTotal: 1,
        formTotal: 2,
      }),
    }),
  });
  await runQuery(env, "searches");

  const list = findByClass(env.handle.dialog, "strata-list")[0];
  const headings = findByClass(env.handle.dialog, "strata-forms-heading");
  assert.equal(headings.length, 1);
  assert.equal(headings[0].textContent, "Other word forms:");
  const order = list.children.map((child) => (child.classList.contains("strata-forms-heading") ? "heading" : (child.classList.contains("strata-row") ? "row" : "other")));
  assert.deepEqual(order, ["row", "heading", "row", "other"]);

  env.key({ key: "ArrowDown" });
  env.key({ key: "ArrowDown" });
  env.key({ key: "Enter" });
  await flush();
  assert.equal(findByClass(env.handle.dialog, "strata-forms-heading").length, 1, "loadMore adds no second heading");
  assert.equal(findByClass(env.handle.dialog, "strata-row").length, 3);
  env.handle.close();
});

test("v0.3.1 a loadMore batch that starts the forms part gets the heading, and none appears without forms rows", async () => {
  const env = openWindow({
    respond: () => makeResponse(words("searches"), {
      results: [makeItem("b1", "searches one")],
      total: 2,
      hasMore: true,
      loadMore: async () => ({ cancelled: false, results: [formItem("b2", "search two", { terms: ["search"] })], hasMore: false, total: 2, exactTotal: 1, formTotal: 1 }),
    }),
  });
  await runQuery(env, "searches");
  assert.equal(findByClass(env.handle.dialog, "strata-forms-heading").length, 0);
  env.key({ key: "ArrowDown" });
  env.key({ key: "Enter" });
  await flush();
  assert.equal(findByClass(env.handle.dialog, "strata-forms-heading").length, 1);
  assert.equal(env.statusText(), "searches · 1 result · 1 by word form");
  env.handle.close();
});

test("v0.3.1 the status line shows the exact count first, then the forms count", async () => {
  const cases = [
    [{ total: 17, exactTotal: 12, formTotal: 5 }, "searches · 12 results · 5 by word form"],
    [{ total: 5, exactTotal: 0, formTotal: 5 }, "searches · 0 results · 5 by word form"],
    [{ total: 2, exactTotal: 1, formTotal: 1 }, "searches · 1 result · 1 by word form"],
    [{ total: 3, exactTotal: 3, formTotal: 0 }, "searches · 3 results"],
    [{ total: 3 }, "searches · 3 results"],
  ];
  for (const [counts, expected] of cases) {
    const env = openWindow({ respond: () => makeResponse(words("searches"), counts) });
    await runQuery(env, "searches");
    assert.equal(env.statusText(), expected);
    env.handle.close();
  }
});

test("v0.3.1 forms-only rows highlight their own terms and evidence lines use them", async () => {
  const item = formItem("b2", "Searching the notes", {
    terms: ["notes", "search"],
    marks: [1, 0],
    evidence: [{ uid: "e1", text: "all the notes while searching", mark: 1, terms: ["notes"], viaRef: false }],
  });
  const env = openWindow({
    respond: () => makeResponse(words("notes", "searches"), { results: [item], total: 1, exactTotal: 0, formTotal: 1 }),
  });
  await runQuery(env, "notes searches");
  const lineMarks = findByClass(findByClass(env.handle.dialog, "strata-line")[0], "strata-mark");
  assert.deepEqual(lineMarks.map((el) => [el.className, el.textContent]), [
    ["strata-mark strata-t1", "Search"],
    ["strata-mark strata-t0", "notes"],
  ]);
  const evMarks = findByClass(findByClass(env.handle.dialog, "strata-evidence-text")[0], "strata-mark");
  assert.deepEqual(evMarks.map((el) => [el.className, el.textContent]), [
    ["strata-mark strata-t0", "notes"],
    ["strata-mark strata-t1", "search"],
  ]);
  env.handle.close();
});

test("v0.3.1 the preview highlights a forms-only row with its own terms", async () => {
  const { doc, win } = createStubDom();
  const highlights = new Map();
  class StubHighlight {
    constructor(...ranges) {
      this.ranges = ranges;
    }
  }
  win.CSS = { highlights };
  win.Highlight = StubHighlight;
  doc.createRange = () => {
    const range = { getBoundingClientRect: () => ({ top: 100, height: 20 }) };
    range.setStart = (node, offset) => { range.node = node; range.start = offset; };
    range.setEnd = (node, offset) => { range.end = offset; };
    return range;
  };
  const roamApi = {
    ui: {
      components: {
        renderBlock({ el }) {
          el.append({ nodeType: 3, data: "Searching the notes", textContent: "Searching the notes" });
          return Promise.resolve();
        },
        unmountNode() {},
      },
    },
  };
  const item = formItem("b2", "Searching the notes", { terms: ["search"], marks: [0] });
  const searchSession = {
    cancel() {},
    clearAllCaches() {},
    async search() {
      return makeResponse(words("searches"), { results: [item], total: 1, exactTotal: 0, formTotal: 1 });
    },
  };
  const handle = createSearchWindow({
    doc,
    win,
    roamApi,
    searchSession,
    getSettings: () => ({ levels: 4, searchCode: false, preview: true, followRefs: true }),
  });
  const input = findByClass(handle.dialog, "strata-input")[0];
  input.value = "searches";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await new Promise((resolve) => setTimeout(resolve, 180));
  const ranges = highlights.get("strata-t0")?.ranges ?? [];
  assert.deepEqual(ranges.map((r) => r.node.data.slice(r.start, r.end)), ["Search"]);
  handle.close();
});

test("v0.3.1 opening a forms-only result or its evidence line reveals with the item's terms", async () => {
  const starts = [];
  const item = formItem("res1", "Searching", {
    terms: ["search"],
    marks: [0],
    evidence: [{ uid: "ev1", text: "search more", mark: 1, terms: ["search"], viaRef: false }],
  });
  const reveal = { start: (plan) => starts.push(plan), clear() {} };
  const respond = () => makeResponse(words("searches"), { results: [item], total: 1, exactTotal: 0, formTotal: 1 });
  const session = { revealPlan: async () => ({ ancestors: [], toExpand: [] }), expandBlocks: async () => 0 };

  const env = openWindow({ reveal, respond, session });
  await runQuery(env, "searches");
  env.key({ key: "Enter" });
  await flush();
  assert.deepEqual(starts[0].terms, ["search"]);

  const ev = openWindow({ reveal, respond, session });
  await runQuery(ev, "searches");
  findByClass(ev.handle.dialog, "strata-evidence")[0].dispatchEvent({ type: "click" });
  assert.deepEqual(starts[1], { resultUid: "ev1", evidenceUids: ["ev1"], terms: ["search"] });
});

test("v0.3.1 the word-forms setting reaches the search options, the pinned refresh and its off state", async () => {
  const on = openWindow({ settings: { wordForms: true }, respond: () => makeResponse(words("x")) });
  await runQuery(on, "x");
  assert.equal(on.searches[0].options.wordForms, true);
  on.handle.close();

  const off = openWindow({ settings: { wordForms: false } });
  await runQuery(off, "x");
  assert.equal(off.searches[0].options.wordForms, false);
  off.handle.close();

  const unset = openWindow({});
  await runQuery(unset, "x");
  assert.equal(unset.searches[0].options.wordForms, true, "an old settings object counts as on");
  unset.handle.close();

  const settingsApi = fakeSettingsApi({ pinned: [{ query: "one two", pinnedAt: 1, seenUids: ["a"], total: 1, lastOpenedAt: 1 }] });
  const pinned = openWindow({
    settingsApi,
    storage: fakeStorage(),
    settings: { wordForms: false },
    respond: () => ({ cancelled: false, total: 1, topUids: ["a"], results: [], hasMore: false }),
  });
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(pinned.searches.length, 1);
  assert.equal(pinned.searches[0].options.uidsOnly, true);
  assert.equal(pinned.searches[0].options.wordForms, false);
  pinned.handle.close();
});

test("v0.4 auto-apply: distance-1 typo shows first response at once, replaces with corrected results without changing input, supports revert link/Shift+Tab, Tab, and records typed query", async () => {
  const storage = fakeStorage();
  const suggestGate = deferred();
  let suggestCount = 0;
  const env = openWindow({
    storage,
    respond: (text) => (text.includes("ezetimibe")
      ? makeResponse(words("lowers", "ezetimibe"), { results: [makeItem("b2", "ezetimibe lowers cholesterol")], total: 1, exactTotal: 1 })
      : { ...makeResponse(words("lowers", "ezetimbe")), total: 0, exactTotal: 0, results: [], missing: [1], missingTerms: ["ezetimbe"] }),
    session: {
      async suggest() {
        suggestCount += 1;
        if (suggestCount === 1) await suggestGate.promise;
        return {
          cancelled: false,
          suggestions: { ezetimbe: "ezetimibe" },
          items: [{ term: "ezetimbe", suggestion: "ezetimibe", kind: "word", distance: 1, index: 1 }],
        };
      },
    },
  });

  // First response is shown at once while word map / suggest is pending
  await runQuery(env, "lowers ezetimbe");
  assert.equal(env.searches[0].options.autocorrect, false, "UI runs first pass without blocking on word map");
  assert.equal(env.statusText(), "lowers ezetimbe · 0 results");
  assert.equal(env.input.value, "lowers ezetimbe");

  // Resolve suggest -> auto-apply re-runs with ezetimibe without modifying input
  suggestGate.resolve();
  await flush();
  await flush();
  assert.equal(env.input.value, "lowers ezetimbe", "input text is unchanged");
  assert.equal(env.searches.at(-1).text, "lowers ezetimibe");
  assert.equal(findByClass(env.handle.dialog, "strata-row").length, 1);
  assert.equal(
    env.statusText(),
    'Showing results for ezetimibe · search "ezetimbe" as typed · 1 result',
  );
  const replacedMark = findByClass(findByClass(env.handle.dialog, "strata-status")[0], "strata-mark")[0];
  assert.equal(replacedMark.textContent, "ezetimibe");
  assert.ok(replacedMark.classList.contains("strata-t1"), "replaced word uses its color index");

  // Copying ref records the typed query, not the corrected one
  env.key({ key: "Enter", altKey: true });
  await flush();
  const recentRaw = JSON.parse(storage.getItem("strata:recent:G") || "[]");
  assert.equal(recentRaw[0].query, "lowers ezetimbe");

  // Shift+Tab reverts to original query with auto-fix off until input changes
  const shiftTab = env.key({ key: "Tab", shiftKey: true });
  assert.equal(shiftTab.prevented, true);
  await flush();
  await flush();
  assert.equal(env.input.value, "lowers ezetimbe");
  assert.equal(env.searches.at(-1).text, "lowers ezetimbe");
  assert.equal(findByClass(env.handle.dialog, "strata-row").length, 0);
  assert.equal(findByClass(env.handle.dialog, "strata-revert").length, 0);

  // Editing input re-enables auto-fix; clicking revert link also reverts; Tab writes corrected into input
  env.input.value = "lowers ezetimbe ";
  env.input.dispatchEvent({ type: "input" });
  env.key({ key: "Enter" });
  await flush();
  await flush();
  assert.equal(findByClass(env.handle.dialog, "strata-revert").length, 1);

  const tab = env.key({ key: "Tab" });
  assert.equal(tab.prevented, true);
  assert.equal(env.input.value.trim(), "lowers ezetimibe");
  await flush();
  assert.equal(findByClass(env.handle.dialog, "strata-revert").length, 0);
  env.handle.close();
});

test("v0.4 auto-apply: distance-2 suggestions keep offer behavior and click on revert link restores as-typed search", async () => {
  const dist2 = openWindow({
    respond: (text) => (text.includes("ezetimibe")
      ? makeResponse(words("ezetimibe"))
      : { ...makeResponse(words("ezetmbe")), total: 0, exactTotal: 0, results: [], missing: [0], missingTerms: ["ezetmbe"] }),
    session: {
      suggest: async () => ({
        cancelled: false,
        suggestions: { ezetmbe: "ezetimibe" },
        items: [{ term: "ezetmbe", suggestion: "ezetimibe", kind: "word", distance: 2, index: 0 }],
      }),
    },
  });
  await runQuery(dist2, "ezetmbe");
  await flush();
  await flush();
  assert.equal(dist2.searches.length, 1, "distance-2 never auto-runs");
  assert.equal(dist2.statusText(), 'ezetmbe · 0 results · no "ezetmbe" · did you mean ezetimibe?');
  dist2.handle.close();

  // Click on revert link
  const clickRevert = openWindow({
    respond: (text) => (text.includes("ezetimibe")
      ? makeResponse(words("ezetimibe"))
      : { ...makeResponse(words("ezetimbe")), total: 0, exactTotal: 0, results: [], missing: [0], missingTerms: ["ezetimbe"] }),
    session: {
      suggest: async () => ({
        cancelled: false,
        suggestions: { ezetimbe: "ezetimibe" },
        items: [{ term: "ezetimbe", suggestion: "ezetimibe", kind: "word", distance: 1, index: 0 }],
      }),
    },
  });
  await runQuery(clickRevert, "ezetimbe");
  await flush();
  await flush();
  const link = findByClass(clickRevert.handle.dialog, "strata-revert")[0];
  assert.equal(link.textContent, 'search "ezetimbe" as typed');
  link.dispatchEvent({ type: "click" });
  await flush();
  await flush();
  assert.equal(clickRevert.searches.at(-1).text, "ezetimbe");
  assert.equal(findByClass(clickRevert.handle.dialog, "strata-revert").length, 0);
  clickRevert.handle.close();
});

test("v0.4 private log: UI records open rank, openedFromGroup, sidebar, copy and close without storing query text", async () => {
  const storage = fakeStorage();
  const env = openWindow({
    storage,
    settings: { searchLog: true },
    respond: () => ({
      cancelled: false,
      query: makeQuery({ include: ["alpha", "beta", "sauna"], exclude: [], ignored: [] }),
      levels: 4,
      total: 1,
      exactTotal: 1,
      formTotal: 0,
      weak: true,
      missing: [],
      missingTerms: [],
      results: [makeItem("ex1", "alpha beta sauna weak", { points: 20 })],
      groups: [
        {
          without: "sauna",
          termIndex: 2,
          results: [{ ...makeItem("gr1", "alpha beta strong", { points: 2000 }), without: "sauna", terms: ["alpha", "beta", "sauna"] }],
        },
      ],
      hasMore: false,
      loadMore: async () => ({ cancelled: false, results: [], hasMore: false, total: 1 }),
    }),
  });

  await runQuery(env, "alpha beta sauna");
  // Move to rank 2 (the group row) and open in sidebar
  env.key({ key: "ArrowDown" });
  env.key({ key: "Enter", shiftKey: true });
  await flush();

  const raw = storage.getItem("strata:log:G");
  assert.ok(raw, "log written on open");
  assert.equal(raw.includes("alpha"), false);
  assert.equal(raw.includes("sauna"), false);
  assert.equal(raw.includes("gr1"), false);
  const entries = JSON.parse(raw);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].opened, true);
  assert.equal(entries[0].openedRank, 2);
  assert.equal(entries[0].openedFromGroup, true);
  assert.equal(entries[0].sidebar, true);
  assert.equal(entries[0].weak, true);
  env.handle.close();
});

test("v0.4.1 UI + session: scoped miss keeps 'No \"statin\" inside the scope.' with no auto-apply or suggestion; unscoped typo still auto-applies", async () => {
  const nodes = [
    { id: 1, uid: "pg1", text: "Peter Attia", isPage: true },
    { id: 2, uid: "b2", text: "podcast notes", parentId: 1 },
    { id: 10, uid: "pg2", text: "Health", isPage: true },
    { id: 11, uid: "b11", text: "statin therapy and stain remover", parentId: 10 },
    { id: 12, uid: "b12", text: "ezetimibe lowers cholesterol", parentId: 10 },
  ];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const parents = new Map(nodes.filter((n) => n.parentId !== undefined).map((n) => [n.id, n.parentId]));
  const adapter = {
    async buildIndex() {
      return { parents: new Map(parents), referrers: new Map(), codeBlocks: new Set() };
    },
    async scanTerm(term) {
      const needle = String(term).toLowerCase();
      const out = { blocks: [], blockTexts: [], blockTimes: [], pages: [], pageTexts: [], pageTimes: [] };
      for (const n of nodes) {
        if (!n.text.toLowerCase().includes(needle)) continue;
        const side = n.isPage ? "page" : "block";
        out[`${side}s`].push(n.id);
        out[`${side}Texts`].push(n.text);
        out[`${side}Times`].push(0);
      }
      return out;
    },
    async scanRefs(pageId) {
      return { blocks: [], blockTimes: [], pages: [pageId], pageTimes: [0] };
    },
    async pageTitles() {
      const exact = new Map();
      const lower = new Map();
      for (const n of nodes) {
        if (!n.isPage) continue;
        exact.set(n.text, n.id);
        lower.set(n.text.toLowerCase(), n.id);
      }
      return { exact, lower };
    },
    async pageCount() {
      return nodes.filter((n) => n.isPage).length;
    },
    async allBlockStrings() {
      return nodes.filter((n) => !n.isPage).map((n) => n.text);
    },
    async pullNodes(ids) {
      const map = new Map();
      for (const id of ids) {
        const n = byId.get(id);
        if (!n) continue;
        let cur = id;
        while (parents.has(cur)) cur = parents.get(cur);
        const page = byId.get(cur);
        map.set(id, {
          id: n.id,
          uid: n.uid,
          isPage: Boolean(n.isPage),
          text: n.text,
          pageTitle: page?.text || "",
          pageUid: page?.uid || "",
        });
      }
      return map;
    },
  };

  let windowOpen = true;
  const searchSession = createSearchSession({
    adapter,
    yieldTurn: () => Promise.resolve(),
    isWindowOpen: () => windowOpen,
  });
  const { doc, win } = createStubDom();
  const handle = createSearchWindow({
    doc,
    win,
    roamApi: { ui: {} },
    searchSession,
    getSettings: () => ({ levels: 4, searchCode: false, preview: false, followRefs: true, hiddenBranches: [], wordForms: true }),
    onClose: () => { windowOpen = false; },
  });
  const input = findByClass(handle.dialog, "strata-input")[0];
  const triggerSearch = async (text) => {
    input.value = text;
    input.dispatchEvent({ type: "input" });
    handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
    for (let i = 0; i < 6; i += 1) await flush();
  };

  await triggerSearch("statin in:[[Peter Attia]]");
  assert.equal(findByClass(handle.dialog, "strata-empty")[0]?.textContent, 'No "statin" inside the scope.');
  assert.equal(findByClass(handle.dialog, "strata-revert").length, 0, "no auto-apply on scoped miss");
  assert.equal(findByClass(handle.dialog, "strata-suggest").length, 0, "no did-you-mean offer on scoped miss");

  await triggerSearch("ezetimbe");
  assert.equal(findByClass(handle.dialog, "strata-revert").length, 1, "unscoped typo still auto-applies");
  assert.equal(findByClass(handle.dialog, "strata-row").length, 1);
  assert.match(textOf(findByClass(handle.dialog, "strata-status")[0]), /^Showing results for ezetimibe/);
  handle.close();
});

test("v0.5 UI: Through page links heading across loadMore, ⇢ evidence arrow, muted time window, bad dates, and followPageLinks setting", async () => {
  const seenOptions = [];
  const revealStarts = [];
  const revealPlans = [];
  const loadMoreRow = {
    uid: "b-link-2",
    isPage: false,
    pageTitle: "Journal",
    pageUid: "pg-j",
    text: "consult [[Cardiology]] second",
    path: [{ uid: "pg-j", text: "Journal" }],
    points: 1010,
    marks: [0, 2],
    viaPageLink: true,
    evidence: [
      { uid: "b-ev-link", text: "statin note", mark: 2, terms: ["statin"], viaRef: false, viaPageLink: true },
    ],
  };

  const searchSession = {
    cancel() {},
    clearAllCaches() {},
    async revealPlan(uid, evidence) {
      revealPlans.push({ uid, evidence });
      return { ancestors: [], toExpand: [] };
    },
    async expandBlocks() { return 0; },
    async search(text, opts) {
      seenOptions.push({ text, opts });
      if (text.includes("emptywin")) {
        return {
          cancelled: false,
          query: {
            include: ["emptywin"],
            exclude: [],
            refInclude: [],
            refExclude: [],
            scopes: [],
            timeFilters: [{ kind: "during", precision: "month", year: 2026, month: 11, day: 1, raw: "during:2026-11" }],
            terms: [{ kind: "word", term: "emptywin", quoted: false }],
            ignored: ["after:2026-13"],
          },
          levels: 4,
          total: 0,
          exactTotal: 0,
          formTotal: 0,
          linkTotal: 0,
          window: { from: "2026-11-01", to: "2026-12-01", fromMs: 1, toMs: 2, label: "Nov 2026" },
          closest: false,
          weak: false,
          groups: [],
          missing: [],
          missingTerms: [],
          missingScopes: [],
          missingFiltered: [],
          unresolvedRefs: [],
          scopes: [],
          hidden: [],
          terms: ["emptywin"],
          results: [],
          hasMore: false,
          loadMore: async () => ({ cancelled: false, results: [], hasMore: false, total: 0, exactTotal: 0, formTotal: 0, linkTotal: 0 }),
        };
      }
      return {
        cancelled: false,
        query: {
          include: ["consult", "statin"],
          exclude: [],
          refInclude: [],
          refExclude: [],
          scopes: [],
          timeFilters: [{ kind: "last", amount: 30, unit: "d", raw: "last:30d" }],
          terms: [
            { kind: "word", term: "consult", quoted: false },
            { kind: "word", term: "statin", quoted: false },
          ],
          ignored: [],
        },
        levels: 4,
        total: 3,
        exactTotal: 1,
        formTotal: 0,
        linkTotal: 2,
        window: { from: "2026-11-01", to: "2026-12-02", fromMs: 1, toMs: 2, label: "last 30 days" },
        closest: false,
        weak: false,
        groups: [],
        missing: [],
        missingTerms: [],
        missingScopes: [],
        missingFiltered: [],
        unresolvedRefs: [],
        scopes: [],
        hidden: [],
        terms: ["consult", "statin"],
        results: [
          {
            uid: "b-exact",
            isPage: false,
            pageTitle: "Notes",
            pageUid: "pg-n",
            text: "consult statin",
            path: [{ uid: "pg-n", text: "Notes" }],
            points: 2000,
            marks: [0, 1],
            evidence: [
              { uid: "b-child", text: "child statin", mark: 1, terms: ["statin"], viaRef: false, viaPageLink: false },
            ],
          },
          {
            uid: "b-link-1",
            isPage: false,
            pageTitle: "Journal",
            pageUid: "pg-j",
            text: "consult [[Cardiology]] first",
            path: [{ uid: "pg-j", text: "Journal" }],
            points: 1010,
            marks: [0, 2],
            viaPageLink: true,
            evidence: [
              { uid: "b-ev-link", text: "statin note", mark: 2, terms: ["statin"], viaRef: false, viaPageLink: true },
              { uid: "b-ev-ref", text: "ref statin", mark: 1, terms: ["statin"], viaRef: true, viaPageLink: false },
            ],
          },
        ],
        hasMore: true,
        loadMore: async () => ({
          cancelled: false,
          results: [loadMoreRow],
          hasMore: false,
          total: 3,
          exactTotal: 1,
          formTotal: 0,
          linkTotal: 2,
        }),
      };
    },
  };

  let followPageLinks = true;
  const { doc, win } = createStubDom();
  const handle = createSearchWindow({
    doc,
    win,
    roamApi: { ui: { mainWindow: { openBlock() {} } } },
    searchSession,
    reveal: { start(plan) { revealStarts.push(plan); } },
    getSettings: () => ({
      levels: 4,
      searchCode: false,
      preview: false,
      followRefs: true,
      followPageLinks,
      hiddenBranches: [],
      wordForms: true,
      reveal: true,
    }),
  });

  const input = findByClass(handle.dialog, "strata-input")[0];
  input.value = "consult statin last:30d";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();
  await flush();

  assert.equal(seenOptions[0].opts.followPageLinks, true);
  const statusText = textOf(findByClass(handle.dialog, "strata-status")[0]);
  assert.ok(statusText.includes("1 result · 2 via page links"), `unexpected status: ${statusText}`);
  assert.ok(statusText.includes("last 30 days"), `status should show window: ${statusText}`);

  // Heading appears once before first link-only row and does not duplicate across loadMore.
  const headingsBefore = findByClass(handle.dialog, "strata-links-heading");
  assert.equal(headingsBefore.length, 1);
  assert.equal(headingsBefore[0].textContent, "Through page links:");

  // Evidence arrows: ↳ for real child, ⇢ for page link, ↗ for block ref.
  const arrows = findByClass(handle.dialog, "strata-evidence-arrow").map((el) => el.textContent);
  assert.deepEqual(arrows, ["↳", "⇢", "↗"]);

  // Click Show 50 more -> heading stays once, second link row appended.
  findByClass(handle.dialog, "strata-more-row")[0].dispatchEvent({ type: "click" });
  await flush();
  await flush();
  assert.equal(findByClass(handle.dialog, "strata-links-heading").length, 1);
  assert.equal(findByClass(handle.dialog, "strata-row").length, 3);

  // Empty result with window + bad date shows muted Nov 2026, ignored bad date, and clear empty message.
  followPageLinks = false;
  input.value = "emptywin during:2026-11 after:2026-13";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();
  await flush();
  assert.equal(seenOptions[1].opts.followPageLinks, false);
  const emptyStatus = textOf(findByClass(handle.dialog, "strata-status")[0]);
  assert.ok(emptyStatus.includes("Nov 2026"), emptyStatus);
  assert.ok(emptyStatus.includes("ignored: after:2026-13"), emptyStatus);
  assert.equal(findByClass(handle.dialog, "strata-empty")[0]?.textContent, "No results in Nov 2026.");

  // Re-run link search and open link-only row: reveal does NOT call revealPlan for viaPageLink-only evidence.
  followPageLinks = true;
  input.value = "consult statin last:30d";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();
  await flush();
  findByClass(handle.dialog, "strata-row")[1].dispatchEvent({ type: "click" });
  await flush();
  assert.equal(revealPlans.length, 0, "viaPageLink and viaRef evidence do not trigger revealPlan");
  assert.equal(revealStarts.length, 1);
  assert.deepEqual(revealStarts[0].evidenceUids, ["b-link-1"]);
});

test("v0.6 UI: By meaning inserts after first 10 Strata rows, preserves selection & scroll, supports Show more by meaning, ≈, reveal, copy, and log", async () => {
  const { doc, win } = createStubDom();
  const openedMain = [];
  const openedSidebar = [];
  const copied = [];
  win.navigator = {
    clipboard: {
      async writeText(text) { copied.push(text); },
    },
  };
  const roamApi = {
    ui: {
      mainWindow: {
        openBlock: (arg) => openedMain.push(arg),
        openPage: (arg) => openedMain.push(arg),
      },
      rightSidebar: {
        addWindow: (arg) => openedSidebar.push(arg),
      },
    },
  };
  const revealStarts = [];
  const reveal = { clear() {}, start(plan) { revealStarts.push(plan); } };
  const logEvents = { searches: [], meanings: [], opens: [], copies: [] };
  const fakeLogger = {
    noteSearch(arg) { logEvents.searches.push(arg); },
    noteMeaning(n) { logEvents.meanings.push(n); },
    noteOpen(arg) { logEvents.opens.push(arg); },
    noteCopy() { logEvents.copies.push(true); },
    flush() {},
    reset() {},
  };

  // 15 Strata rows: 1..10 exact, 11..15 word-form
  const strataRows = Array.from({ length: 15 }, (_, i) => ({
    uid: `s-${i + 1}`,
    isPage: false,
    pageTitle: "Notes",
    pageUid: "pg1",
    text: `sleep exact row ${i + 1}`,
    path: [{ uid: "pg1", text: "Notes" }],
    points: 1000 - i,
    marks: [0],
    evidence: [],
    ...(i >= 10 ? { wordForm: true } : {}),
  }));
  // 13 semantic hits (first 10 shown, then Show more by meaning loads remaining 3)
  const semRows = Array.from({ length: 13 }, (_, i) => ({
    uid: `m-${i + 1}`,
    isPage: i === 1,
    pageTitle: i === 1 ? "Circadian" : "Health",
    pageUid: i === 1 ? "m-2" : "pg-h",
    text: i === 0 ? "sleep wind-down habit" : (i === 1 ? "Circadian" : `semantic hit ${i + 1}`),
    path: i === 1 ? [] : [{ uid: "pg-h", text: "Health" }],
    points: null,
    marks: [],
    evidence: [],
    without: null,
    byMeaning: true,
  }));

  let semDeferred = deferred();
  const semSkipArgs = [];
  const searchSession = {
    cancel() {},
    clearAllCaches() {},
    async search(queryText) {
      return {
        cancelled: false,
        query: {
          include: ["sleep"],
          exclude: [],
          refInclude: [],
          refExclude: [],
          scopes: [],
          timeFilters: [],
          terms: [{ kind: "word", term: "sleep" }],
          ignored: [],
        },
        levels: 4,
        total: 15,
        exactTotal: 10,
        formTotal: 5,
        linkTotal: 0,
        window: null,
        closest: false,
        weak: false,
        groups: [],
        corrected: {},
        missing: [],
        missingTerms: [],
        missingScopes: [],
        missingFiltered: [],
        unresolvedRefs: [],
        scopes: [],
        hidden: [],
        terms: ["sleep"],
        results: strataRows,
        hasMore: false,
        loadMore: async () => ({ cancelled: false, results: [], hasMore: false }),
        async searchMeaning(opts) {
          semSkipArgs.push(opts.skipUids);
          return semDeferred.promise;
        },
      };
    },
  };

  const handle = createSearchWindow({
    doc,
    win,
    roamApi,
    searchSession,
    getSettings: () => ({
      levels: 4,
      searchCode: false,
      preview: false,
      followRefs: true,
      followPageLinks: true,
      searchByMeaning: true,
      reveal: true,
    }),
    reveal,
    searchLogger: fakeLogger,
    meaningDelayMs: 20,
  });

  const input = findByClass(handle.dialog, "strata-input")[0];
  const listEl = findByClass(handle.dialog, "strata-list")[0];
  listEl.scrollTop = 200;

  input.value = "sleep";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();
  await flush();

  // Before semantic arrives: 15 Strata rows rendered, row 1 selected; move selection down to row 12 (index 11)
  for (let i = 0; i < 11; i += 1) {
    handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowDown" });
  }
  const selectedBefore = findByClass(handle.dialog, "strata-row-selected")[0];
  assert.ok(textOf(selectedBefore).includes("sleep exact row 12"), "row 12 selected before semantic arrives");

  // Give row 12 a fake bounding rect that shifts down by 240 px when By meaning: is inserted above it
  let rectCalls = 0;
  selectedBefore.getBoundingClientRect = () => ({ top: rectCalls++ === 0 ? 100 : 340 });

  // Wait for 20 ms settle delay so searchMeaning starts, then resolve it
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(semSkipArgs.length, 1);
  assert.deepEqual(semSkipArgs[0], strataRows.slice(0, 10).map((r) => r.uid));

  semDeferred.resolve({ cancelled: false, available: true, results: semRows, total: 13 });
  await flush();
  await flush();

  // Status line updated with · 13 by meaning, log recorded meaningCount = 13
  assert.ok(textOf(findByClass(handle.dialog, "strata-status")[0]).includes("13 by meaning"));
  assert.deepEqual(logEvents.meanings, [13]);

  // DOM order: first 10 Strata rows, then By meaning: section (10 rows + Show more by meaning), then Other word forms: + Strata rows 11..15!
  const listChildren = listEl.children;
  assert.equal(listChildren[9].classList.contains("strata-row"), true);
  assert.ok(textOf(listChildren[9]).includes("sleep exact row 10"));
  assert.equal(listChildren[10].classList.contains("strata-meaning-section"), true);
  assert.equal(listChildren[11].classList.contains("strata-forms-heading"), true);
  assert.ok(textOf(listChildren[12]).includes("sleep exact row 11"));

  const meaningSection = listChildren[10];
  assert.equal(findByClass(meaningSection, "strata-meaning-heading")[0].textContent, "By meaning:");
  const meaningRows = findByClass(meaningSection, "strata-row");
  assert.equal(meaningRows.length, 10);
  // Rows are marked ≈ and highlight query word where it occurs
  assert.equal(findByClass(meaningRows[0], "strata-meaning-mark")[0].textContent, "≈");
  assert.equal(findByClass(meaningRows[0], "strata-mark")[0].textContent, "sleep");
  assert.equal(findByClass(meaningRows[2], "strata-mark").length, 0, "no highlight when query word absent");
  assert.equal(findByClass(meaningSection, "strata-more-row")[0].textContent, "Show more by meaning");

  // Selection stayed on row 12 without moving, and scrollTop compensated by +240 px!
  assert.equal(findByClass(handle.dialog, "strata-row-selected")[0], selectedBefore);
  assert.equal(listEl.scrollTop, 440);

  // Click Show more by meaning -> remaining 3 meaning rows load, button disappears, row 12 STILL selected!
  findByClass(meaningSection, "strata-more-row")[0].dispatchEvent({ type: "click" });
  await flush();
  assert.equal(findByClass(meaningSection, "strata-row").length, 13);
  assert.equal(findByClass(meaningSection, "strata-more-row").length, 0);
  assert.equal(findByClass(handle.dialog, "strata-row-selected")[0], selectedBefore);

  // Move up to meaning row 2 (page Circadian) and Alt+Enter copies [[Circadian]]
  for (let i = 0; i < 13; i += 1) {
    handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowUp" });
  }
  assert.ok(textOf(findByClass(handle.dialog, "strata-row-selected")[0]).includes("Circadian"));
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter", altKey: true });
  await flush();
  assert.deepEqual(copied, ["[[Circadian]]"]);

  // Move up to meaning row 1 (block m-1) and Enter opens in main window, starts reveal, and logs openedFromMeaning: true
  handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowUp" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();
  assert.deepEqual(openedMain, [{ block: { uid: "m-1" } }]);
  assert.equal(revealStarts.length, 1);
  assert.deepEqual(revealStarts[0].evidenceUids, ["m-1"]);
  assert.equal(logEvents.opens.at(-1).fromMeaning, true);
  assert.equal(logEvents.opens.at(-1).rank, 11);
});

test("v0.6 UI: 0 Strata rows shows By meaning, unavailable notes 'by meaning: off' once per window, setting off skips it, and input/close cancels", async () => {
  const { doc, win } = createStubDom();
  let semCalls = 0;
  let mode = "unavailable";
  let inflight = null;
  let searchByMeaning = true;

  const makeSession = () => ({
    cancel() {},
    clearAllCaches() {},
    async search(queryText) {
      return {
        cancelled: false,
        query: {
          include: [queryText.trim()],
          exclude: [],
          refInclude: [],
          refExclude: [],
          scopes: [],
          timeFilters: [],
          terms: [{ kind: "word", term: queryText.trim() }],
          ignored: [],
        },
        levels: 4,
        total: 0,
        exactTotal: 0,
        formTotal: 0,
        linkTotal: 0,
        window: null,
        closest: false,
        weak: false,
        groups: [],
        corrected: {},
        missing: [0],
        missingTerms: [queryText.trim()],
        missingScopes: [],
        missingFiltered: [],
        unresolvedRefs: [],
        scopes: [],
        hidden: [],
        terms: [queryText.trim()],
        results: [],
        hasMore: false,
        loadMore: async () => ({ cancelled: false, results: [], hasMore: false }),
        async searchMeaning() {
          semCalls += 1;
          if (mode === "unavailable") return { cancelled: false, available: false, results: [], total: 0 };
          if (mode === "pending") {
            inflight = deferred();
            return inflight.promise;
          }
          return {
            cancelled: false,
            available: true,
            total: 1,
            results: [{
              uid: "m-zero-1",
              isPage: false,
              pageTitle: "P",
              pageUid: "pg",
              text: "paraphrase match",
              path: [{ uid: "pg", text: "P" }],
              points: null,
              marks: [],
              evidence: [],
              without: null,
              byMeaning: true,
            }],
          };
        },
      };
    },
  });

  // 1. Unavailable shows muted 'by meaning: off' ONCE per window (not on 2nd search in same window)
  const h1 = createSearchWindow({
    doc,
    win,
    roamApi: { ui: {} },
    searchSession: makeSession(),
    getSettings: () => ({ levels: 4, searchCode: false, preview: false, followRefs: true, searchByMeaning }),
    meaningDelayMs: 15,
  });
  const input1 = findByClass(h1.dialog, "strata-input")[0];
  input1.value = "first";
  input1.dispatchEvent({ type: "input" });
  h1.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(textOf(findByClass(h1.dialog, "strata-status")[0]).includes("by meaning: off"));
  assert.equal(findByClass(h1.dialog, "strata-meaning-section").length, 0);

  // Second search in same window -> NO second 'by meaning: off'
  input1.value = "second";
  input1.dispatchEvent({ type: "input" });
  h1.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(textOf(findByClass(h1.dialog, "strata-status")[0]).includes("by meaning: off"), false);

  // 2. 0 Strata rows -> By meaning replaces empty message as first section and selects row 0
  mode = "hit";
  input1.value = "third";
  input1.dispatchEvent({ type: "input" });
  h1.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(findByClass(h1.dialog, "strata-empty").length, 0);
  const listEl1 = findByClass(h1.dialog, "strata-list")[0];
  assert.equal(listEl1.children[0].classList.contains("strata-meaning-section"), true);
  assert.equal(findByClass(h1.dialog, "strata-meaning-section").length, 1);
  assert.ok(textOf(findByClass(h1.dialog, "strata-status")[0]).includes("0 results · 1 by meaning"));
  assert.equal(findByClass(h1.dialog, "strata-row-selected").length, 1);

  // 3. In-flight semantic search cancelled by next input
  mode = "pending";
  input1.value = "fourth";
  input1.dispatchEvent({ type: "input" });
  h1.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(inflight, "semantic search started");
  const stale = inflight;
  input1.value = "fourthx";
  input1.dispatchEvent({ type: "input" });
  stale.resolve({
    cancelled: false,
    available: true,
    total: 1,
    results: [{ uid: "stale", isPage: false, pageTitle: "P", pageUid: "pg", text: "stale", path: [], points: null, marks: [], evidence: [], byMeaning: true }],
  });
  await flush();
  assert.equal(findByClass(h1.dialog, "strata-meaning-section").length, 0, "cancelled by new input");
  h1.close();

  // 4. Setting searchByMeaning: false skips semantic completely and never shows 'by meaning: off'
  searchByMeaning = false;
  mode = "unavailable";
  const callsBefore = semCalls;
  const h2 = createSearchWindow({
    doc,
    win,
    roamApi: { ui: {} },
    searchSession: makeSession(),
    getSettings: () => ({ levels: 4, searchCode: false, preview: false, followRefs: true, searchByMeaning }),
    meaningDelayMs: 15,
  });
  const input2 = findByClass(h2.dialog, "strata-input")[0];
  input2.value = "disabled";
  input2.dispatchEvent({ type: "input" });
  h2.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(semCalls, callsBefore);
  assert.equal(textOf(findByClass(h2.dialog, "strata-status")[0]).includes("by meaning: off"), false);
  h2.close();

  // 5. Closing window before settle delay cancels pending semantic timer
  searchByMeaning = true;
  mode = "hit";
  const callsBeforeClose = semCalls;
  const h3 = createSearchWindow({
    doc,
    win,
    roamApi: { ui: {} },
    searchSession: makeSession(),
    getSettings: () => ({ levels: 4, searchCode: false, preview: false, followRefs: true, searchByMeaning }),
    meaningDelayMs: 40,
  });
  const input3 = findByClass(h3.dialog, "strata-input")[0];
  input3.value = "closing";
  input3.dispatchEvent({ type: "input" });
  h3.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();
  h3.close();
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(semCalls, callsBeforeClose, "closing window cancelled pending semantic timer");
});

test("v0.6 UI §1.1: weak search inserts By meaning first (before Strata rows and weak groups), keeps moved selection and scroll position, and supports Show more by meaning and Shift+Enter sidebar", async () => {
  const { doc, win } = createStubDom();
  const openedSidebar = [];
  const roamApi = {
    ui: {
      rightSidebar: {
        addWindow: (arg) => openedSidebar.push(arg),
      },
    },
  };

  const strataBatch1 = [
    { uid: "s-1", isPage: false, pageTitle: "P", pageUid: "pg", text: "alpha beta gamma 1", path: [], points: 20, marks: [2], evidence: [] },
    { uid: "s-2", isPage: false, pageTitle: "P", pageUid: "pg", text: "alpha beta gamma 2", path: [], points: 10, marks: [2], evidence: [] },
  ];
  const groupRow = { uid: "g-1", isPage: false, pageTitle: "P", pageUid: "pg", text: "alpha beta only", path: [], points: 2000, marks: [0], evidence: [], without: "gamma" };
  const semRows = Array.from({ length: 12 }, (_, i) => ({
    uid: `m-${i + 1}`,
    isPage: false,
    pageTitle: "P",
    pageUid: "pg",
    text: `meaning item ${i + 1}`,
    path: [{ uid: "pg", text: "P" }],
    points: null,
    marks: [],
    evidence: [],
    byMeaning: true,
  }));

  const semDeferred = deferred();
  const skipArgs = [];
  const searchSession = {
    cancel() {},
    clearAllCaches() {},
    async search() {
      return {
        cancelled: false,
        query: {
          include: ["alpha", "beta", "gamma"],
          exclude: [],
          refInclude: [],
          refExclude: [],
          scopes: [],
          timeFilters: [],
          terms: [
            { kind: "word", term: "alpha" },
            { kind: "word", term: "beta" },
            { kind: "word", term: "gamma" },
          ],
          ignored: [],
        },
        levels: 4,
        total: 2,
        exactTotal: 2,
        formTotal: 0,
        linkTotal: 0,
        window: null,
        bestPoints: 20,
        closest: false,
        weak: true,
        groups: [{ without: "gamma", termIndex: 2, results: [groupRow] }],
        corrected: {},
        missing: [],
        missingTerms: [],
        missingScopes: [],
        missingFiltered: [],
        unresolvedRefs: [],
        scopes: [],
        hidden: [],
        terms: ["alpha", "beta", "gamma"],
        results: strataBatch1,
        hasMore: false,
        loadMore: async () => ({ cancelled: false, results: [], hasMore: false }),
        async searchMeaning(opts) {
          skipArgs.push(opts.skipUids);
          return semDeferred.promise;
        },
      };
    },
  };

  const handle = createSearchWindow({
    doc,
    win,
    roamApi,
    searchSession,
    getSettings: () => ({ levels: 4, searchCode: false, preview: false, followRefs: true, searchByMeaning: true }),
    meaningDelayMs: 15,
  });

  const input = findByClass(handle.dialog, "strata-input")[0];
  const listEl = findByClass(handle.dialog, "strata-list")[0];
  listEl.scrollTop = 120;

  input.value = "alpha beta gamma";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();
  await flush();

  // Move selection to second weak Strata row (s-2) before By meaning arrives
  handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowDown" });
  const selectedBefore = findByClass(handle.dialog, "strata-row-selected")[0];
  assert.ok(textOf(selectedBefore).includes("alpha beta gamma 2"));
  let rectCalls = 0;
  selectedBefore.getBoundingClientRect = () => ({ top: rectCalls++ === 0 ? 80 : 420 });

  await new Promise((r) => setTimeout(r, 35));
  assert.deepEqual(skipArgs, [[]], "weak search skips no Strata rows above By meaning");

  semDeferred.resolve({ cancelled: false, available: true, results: semRows, total: semRows.length });
  await flush();
  await flush();

  // Order in listEl: By meaning section FIRST (5 rows + Show more), then s-1, s-2, then flattened weak group headings & row
  assert.equal(listEl.children.length, 6);
  assert.equal(listEl.children[0].classList.contains("strata-meaning-section"), true);
  assert.equal(findByClass(listEl.children[0], "strata-row").length, 5);
  assert.ok(textOf(listEl.children[1]).includes("alpha beta gamma 1"));
  assert.ok(textOf(listEl.children[2]).includes("alpha beta gamma 2"));
  assert.equal(listEl.children[3].classList.contains("strata-groups-heading"), true);
  assert.equal(listEl.children[4].classList.contains("strata-group-heading"), true);
  assert.ok(textOf(listEl.children[5]).includes("alpha beta only"));

  // Moved selection stayed on s-2 and scrollTop compensated by +340 px
  assert.equal(findByClass(handle.dialog, "strata-row-selected")[0], selectedBefore);
  assert.equal(listEl.scrollTop, 460);

  // ArrowUp once -> s-1; ArrowUp again -> Show more by meaning (index 5)
  handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowUp" });
  assert.ok(textOf(findByClass(handle.dialog, "strata-row-selected")[0]).includes("alpha beta gamma 1"));
  handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowUp" });
  assert.equal(findByClass(handle.dialog, "strata-row-selected")[0]?.textContent, "Show more by meaning");

  // Press Enter on Show more by meaning -> expands to 12 meaning rows and selects meaning item 6
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();
  assert.equal(findByClass(listEl.children[0], "strata-row").length, 12);
  assert.ok(textOf(findByClass(handle.dialog, "strata-row-selected")[0]).includes("meaning item 6"));

  // Shift+Enter opens meaning item 6 in right sidebar
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter", shiftKey: true });
  await flush();
  assert.deepEqual(openedSidebar, [{ window: { type: "block", "block-uid": "m-6" } }]);
  handle.close();
});

test("v0.6 UI §1.1: near-miss (closest) inserts By meaning before closest heading, and strong search with < 10 rows inserts By meaning after Strata rows", async () => {
  const { doc, win } = createStubDom();
  const semRow = {
    uid: "m-1",
    isPage: false,
    pageTitle: "P",
    pageUid: "pg",
    text: "semantic first match",
    path: [{ uid: "pg", text: "P" }],
    points: null,
    marks: [],
    evidence: [],
    byMeaning: true,
  };

  let scenario = "closest";
  const skipArgs = [];
  const searchSession = {
    cancel() {},
    clearAllCaches() {},
    async search() {
      if (scenario === "closest") {
        return {
          cancelled: false,
          query: {
            include: ["alpha", "beta", "missing"],
            exclude: [],
            refInclude: [],
            refExclude: [],
            scopes: [],
            timeFilters: [],
            terms: [
              { kind: "word", term: "alpha" },
              { kind: "word", term: "beta" },
              { kind: "word", term: "missing" },
            ],
            ignored: [],
          },
          levels: 4,
          total: 1,
          exactTotal: 1,
          formTotal: 0,
          linkTotal: 0,
          window: null,
          bestPoints: 0,
          closest: true,
          weak: false,
          groups: [],
          corrected: {},
          missing: [2],
          missingTerms: ["missing"],
          missingScopes: [],
          missingFiltered: [],
          unresolvedRefs: [],
          scopes: [],
          hidden: [],
          terms: ["alpha", "beta", "missing"],
          results: [{
            uid: "c-1",
            isPage: false,
            pageTitle: "P",
            pageUid: "pg",
            text: "alpha beta near miss",
            path: [],
            points: 2000,
            marks: [0, 0],
            evidence: [],
            without: "missing",
          }],
          hasMore: false,
          loadMore: async () => ({ cancelled: false, results: [], hasMore: false }),
          async searchMeaning(opts) {
            skipArgs.push(opts.skipUids);
            return { cancelled: false, available: true, results: [semRow], total: 1 };
          },
        };
      }
      return {
        cancelled: false,
        query: {
          include: ["sleep"],
          exclude: [],
          refInclude: [],
          refExclude: [],
          scopes: [],
          timeFilters: [],
          terms: [{ kind: "word", term: "sleep" }],
          ignored: [],
        },
        levels: 4,
        total: 2,
        exactTotal: 2,
        formTotal: 0,
        linkTotal: 0,
        window: null,
        bestPoints: 1000,
        closest: false,
        weak: false,
        groups: [],
        corrected: {},
        missing: [],
        missingTerms: [],
        missingScopes: [],
        missingFiltered: [],
        unresolvedRefs: [],
        scopes: [],
        hidden: [],
        terms: ["sleep"],
        results: [
          { uid: "s-1", isPage: false, pageTitle: "P", pageUid: "pg", text: "strong one", path: [], points: 1000, marks: [0], evidence: [] },
          { uid: "s-2", isPage: false, pageTitle: "P", pageUid: "pg", text: "strong two", path: [], points: 100, marks: [1], evidence: [] },
        ],
        hasMore: false,
        loadMore: async () => ({ cancelled: false, results: [], hasMore: false }),
        async searchMeaning(opts) {
          skipArgs.push(opts.skipUids);
          return { cancelled: false, available: true, results: [semRow], total: 1 };
        },
      };
    },
  };

  const handle = createSearchWindow({
    doc,
    win,
    roamApi: { ui: {} },
    searchSession,
    getSettings: () => ({ levels: 4, searchCode: false, preview: false, followRefs: true, searchByMeaning: true }),
    meaningDelayMs: 15,
  });

  const input = findByClass(handle.dialog, "strata-input")[0];
  const listEl = findByClass(handle.dialog, "strata-list")[0];

  // 1. Near-miss (closest) -> By meaning BEFORE strata-closest-heading
  input.value = "alpha beta missing";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await new Promise((r) => setTimeout(r, 40));

  assert.deepEqual(skipArgs[0], []);
  assert.equal(listEl.children.length, 3);
  assert.equal(listEl.children[0].classList.contains("strata-meaning-section"), true);
  assert.equal(listEl.children[1].classList.contains("strata-closest-heading"), true);
  assert.ok(textOf(listEl.children[2]).includes("alpha beta near miss"));
  // Selection stayed on the near-miss row
  assert.ok(textOf(findByClass(handle.dialog, "strata-row-selected")[0]).includes("alpha beta near miss"));

  // 2. Strong search (< 10 rows) -> By meaning AFTER Strata rows
  scenario = "strong";
  input.value = "sleep";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await new Promise((r) => setTimeout(r, 40));

  assert.deepEqual(skipArgs[1], ["s-1", "s-2"]);
  assert.equal(listEl.children.length, 3);
  assert.ok(textOf(listEl.children[0]).includes("strong one"));
  assert.ok(textOf(listEl.children[1]).includes("strong two"));
  assert.equal(listEl.children[2].classList.contains("strata-meaning-section"), true);
  handle.close();
});

test("v0.6.1 §1 & §2 UI: weak search with nearFirst renders Likely without heading first, splits block at row 5 without repeating heading, shows 5 meaning rows, preserves selection/scroll and logs openedFromLikely/nearFirst", async () => {
  const { doc, win } = createStubDom();
  const storage = fakeStorage();
  const openedMain = [];
  const roamApi = {
    ui: {
      mainWindow: {
        openBlock: (arg) => openedMain.push(arg),
      },
    },
  };

  const leadRows = [1, 2, 3].map((i) => ({
    uid: `lead-${i}`,
    isPage: false,
    pageTitle: "P",
    pageUid: "pg",
    text: `alpha beta lead ${i}`,
    path: [{ uid: "pg", text: "P" }],
    points: 2000 - i,
    marks: [0, 0],
    evidence: [],
    without: "sauna",
    likely: true,
    terms: ["alpha", "beta", "sauna"],
  }));
  const weakResult = {
    uid: "weak-1",
    isPage: false,
    pageTitle: "P",
    pageUid: "pg",
    text: "alpha beta sauna weak match",
    path: [],
    points: 30,
    marks: [2, 2, 2],
    evidence: [],
  };
  const groupRowsA = [1, 2, 3].map((i) => ({
    uid: `ga-${i}`,
    isPage: false,
    pageTitle: "P",
    pageUid: "pg",
    text: `beta sauna group A ${i}`,
    path: [],
    points: 1000 - i,
    marks: [0, 0],
    evidence: [],
    without: "alpha",
    terms: ["alpha", "beta", "sauna"],
  }));
  const groupRowsB = [1, 2].map((i) => ({
    uid: `gb-${i}`,
    isPage: false,
    pageTitle: "P",
    pageUid: "pg",
    text: `alpha sauna group B ${i}`,
    path: [],
    points: 500 - i,
    marks: [0, 0],
    evidence: [],
    without: "beta",
    terms: ["alpha", "beta", "sauna"],
  }));
  const semRows = Array.from({ length: 8 }, (_, i) => ({
    uid: `m-${i + 1}`,
    isPage: false,
    pageTitle: "P",
    pageUid: "pg",
    text: `meaning item ${i + 1}`,
    path: [{ uid: "pg", text: "P" }],
    points: null,
    marks: [],
    evidence: [],
    byMeaning: true,
  }));

  const semDeferred = deferred();
  const skipArgs = [];
  const searchSession = {
    cancel() {},
    clearAllCaches() {},
    async search() {
      return {
        cancelled: false,
        query: {
          include: ["alpha", "beta", "sauna"],
          exclude: [],
          refInclude: [],
          refExclude: [],
          scopes: [],
          timeFilters: [],
          terms: [
            { kind: "word", term: "alpha" },
            { kind: "word", term: "beta" },
            { kind: "word", term: "sauna" },
          ],
          ignored: [],
        },
        levels: 4,
        total: 1,
        exactTotal: 1,
        formTotal: 0,
        linkTotal: 0,
        window: null,
        bestPoints: 30,
        closest: false,
        weak: true,
        oddWord: { index: 2, term: "sauna" },
        likely: leadRows,
        searchSurprise: 14.5,
        nearFirst: true,
        groups: [
          { without: "alpha", termIndex: 0, results: groupRowsA },
          { without: "beta", termIndex: 1, results: groupRowsB },
        ],
        corrected: {},
        missing: [],
        missingTerms: [],
        missingScopes: [],
        missingFiltered: [],
        unresolvedRefs: [],
        scopes: [],
        hidden: [],
        terms: ["alpha", "beta", "sauna"],
        results: [weakResult],
        hasMore: false,
        loadMore: async () => ({ cancelled: false, results: [], hasMore: false }),
        async searchMeaning(opts) {
          skipArgs.push(opts.skipUids);
          return semDeferred.promise;
        },
      };
    },
  };

  const handle = createSearchWindow({
    doc,
    win,
    roamApi,
    searchSession,
    storage,
    graphName: "TestG",
    getSettings: () => ({ levels: 4, searchCode: false, preview: false, followRefs: true, searchByMeaning: true, searchLog: true }),
    meaningDelayMs: 15,
  });

  const input = findByClass(handle.dialog, "strata-input")[0];
  const listEl = findByClass(handle.dialog, "strata-list")[0];
  listEl.scrollTop = 100;

  input.value = "alpha beta sauna";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();
  await flush();

  // Before meaning arrives: lead heading + 3 lead rows + weak result + groups intro + group A heading + 3 rows + group B heading + 2 rows
  const likelyHeading = listEl.children[0];
  assert.equal(textOf(likelyHeading), 'Likely without "sauna":');
  const droppedSpan = findByClass(likelyHeading, "strata-dropped")[0];
  assert.ok(droppedSpan, "odd word in lead heading is struck through");
  assert.equal(droppedSpan.textContent, "sauna");
  assert.equal(droppedSpan.classList.contains("strata-t2"), true);

  // Move selection to ga-2 (6th near-side row, index 5 — below the row-5 split point!)
  for (let i = 0; i < 5; i += 1) {
    handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowDown" });
  }
  const selectedBefore = findByClass(handle.dialog, "strata-row-selected")[0];
  assert.ok(textOf(selectedBefore).includes("beta sauna group A 2"));
  let rectCalls = 0;
  selectedBefore.getBoundingClientRect = () => ({ top: rectCalls++ === 0 ? 180 : 420 });

  await new Promise((r) => setTimeout(r, 35));
  assert.deepEqual(skipArgs, [["lead-1", "lead-2", "lead-3", "weak-1", "ga-1"]], "nearFirst skips top 5 near-side uids");

  semDeferred.resolve({ cancelled: false, available: true, results: semRows, total: semRows.length });
  await flush();
  await flush();

  // Check exact child order in listEl:
  // 0: Likely without "sauna":
  // 1..3: lead-1, lead-2, lead-3
  // 4: weak-1
  // 5: One word may be off. Each without one word:
  // 6: Without "alpha":
  // 7: ga-1   <-- 5th near-side row!
  // 8: strata-meaning-section (5 rows + Show more by meaning)
  // 9..10: ga-2, ga-3  <-- split block does NOT repeat Without "alpha":!
  // 11: Without "beta":
  // 12..13: gb-1, gb-2
  assert.equal(listEl.children.length, 14);
  assert.equal(textOf(listEl.children[0]), 'Likely without "sauna":');
  assert.ok(textOf(listEl.children[1]).includes("alpha beta lead 1"));
  assert.ok(textOf(listEl.children[4]).includes("alpha beta sauna weak match"));
  assert.equal(listEl.children[5].classList.contains("strata-groups-heading"), true);
  assert.equal(textOf(listEl.children[6]), 'Without "alpha":');
  assert.ok(textOf(listEl.children[7]).includes("beta sauna group A 1"));
  assert.equal(listEl.children[8].classList.contains("strata-meaning-section"), true);
  assert.equal(findByClass(listEl.children[8], "strata-row").length, 5, "weak search shows 5 meaning rows initially");
  assert.equal(findByClass(listEl.children[8], "strata-more-row")[0]?.textContent, "Show more by meaning");
  assert.ok(textOf(listEl.children[9]).includes("beta sauna group A 2"), "split block continues without repeating heading");
  assert.ok(textOf(listEl.children[10]).includes("beta sauna group A 3"));
  assert.equal(textOf(listEl.children[11]), 'Without "beta":');
  assert.ok(textOf(listEl.children[12]).includes("alpha sauna group B 1"));

  // Without "alpha": appears exactly ONCE (not repeated after split)
  const alphaHeadings = listEl.children.filter((el) => textOf(el) === 'Without "alpha":');
  assert.equal(alphaHeadings.length, 1);

  // Selection stayed on ga-2 and scrollTop compensated by +240 px
  assert.equal(findByClass(handle.dialog, "strata-row-selected")[0], selectedBefore);
  assert.equal(listEl.scrollTop, 340);

  // Navigate back to lead-1 (top) and press Enter -> opens lead-1 and logs openedFromLikely: true, nearFirst: true
  for (let i = 0; i < 11; i += 1) {
    handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowUp" });
  }
  assert.ok(textOf(findByClass(handle.dialog, "strata-row-selected")[0]).includes("alpha beta lead 1"));
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();
  assert.deepEqual(openedMain, [{ block: { uid: "lead-1" } }]);

  const logEntries = JSON.parse(storage.getItem("strata:log:TestG") || "[]");
  assert.equal(logEntries.length, 1);
  assert.equal(logEntries[0].openedFromLikely, true);
  assert.equal(logEntries[0].nearFirst, true);
  assert.equal(logEntries[0].openedFromGroup, false);
  assert.equal(logEntries[0].openedFromMeaning, false);
  assert.equal(storage.getItem("strata:log:TestG").includes("sauna"), false);
  handle.close();
});

test("v0.6.1 §2 UI: weak search with nearFirst:false puts 5 meaning rows first; non-weak layout stays byte-for-byte identical to 0.6.0", async () => {
  const serializeDom = (el) => {
    if (!el) return "";
    if (el.nodeType === 3 || el.tag === undefined) return String(el.textContent ?? "");
    const cls = el.className ? ` class="${el.className}"` : "";
    const role = el.getAttribute?.("role") ? ` role="${el.getAttribute("role")}"` : "";
    const sel = el.getAttribute?.("aria-selected") ? ` aria-selected="${el.getAttribute("aria-selected")}"` : "";
    const kids = (el.children || []).map(serializeDom).join("");
    const text = kids ? kids : String(el.textContent ?? "");
    return `<${el.tag.toLowerCase()}${cls}${role}${sel}>${text}</${el.tag.toLowerCase()}>`;
  };

  const { doc, win } = createStubDom();
  const strata12 = Array.from({ length: 12 }, (_, i) => ({
    uid: `s-${i + 1}`,
    isPage: false,
    pageTitle: "P",
    pageUid: "pg",
    text: `strong hit ${i + 1}`,
    path: [{ uid: "pg", text: "P" }],
    points: 2000 - i,
    marks: [0],
    evidence: [],
  }));
  const sem12 = Array.from({ length: 12 }, (_, i) => ({
    uid: `m-${i + 1}`,
    isPage: false,
    pageTitle: "P",
    pageUid: "pg",
    text: `meaning hit ${i + 1}`,
    path: [{ uid: "pg", text: "P" }],
    points: null,
    marks: [],
    evidence: [],
    byMeaning: true,
  }));

  let mode = "strong";
  const searchSession = {
    cancel() {},
    clearAllCaches() {},
    async search() {
      if (mode === "strong") {
        return {
          cancelled: false,
          query: {
            include: ["strong"],
            exclude: [],
            refInclude: [],
            refExclude: [],
            scopes: [],
            timeFilters: [],
            terms: [{ kind: "word", term: "strong" }],
            ignored: [],
          },
          levels: 4,
          total: 12,
          exactTotal: 12,
          formTotal: 0,
          linkTotal: 0,
          window: null,
          bestPoints: 2000,
          closest: false,
          weak: false,
          oddWord: null,
          likely: [],
          searchSurprise: 0,
          nearFirst: false,
          groups: [],
          corrected: {},
          missing: [],
          missingTerms: [],
          missingScopes: [],
          missingFiltered: [],
          unresolvedRefs: [],
          scopes: [],
          hidden: [],
          terms: ["strong"],
          results: strata12,
          hasMore: false,
          loadMore: async () => ({ cancelled: false, results: [], hasMore: false }),
          async searchMeaning() {
            return { cancelled: false, available: true, results: sem12, total: sem12.length };
          },
        };
      }
      return {
        cancelled: false,
        query: {
          include: ["alpha", "beta", "gamma"],
          exclude: [],
          refInclude: [],
          refExclude: [],
          scopes: [],
          timeFilters: [],
          terms: [
            { kind: "word", term: "alpha" },
            { kind: "word", term: "beta" },
            { kind: "word", term: "gamma" },
          ],
          ignored: [],
        },
        levels: 4,
        total: 2,
        exactTotal: 2,
        formTotal: 0,
        linkTotal: 0,
        window: null,
        bestPoints: 0,
        closest: true,
        weak: false,
        oddWord: { index: 2, term: "gamma" },
        likely: [{
          uid: "l-1",
          isPage: false,
          pageTitle: "P",
          pageUid: "pg",
          text: "alpha beta lead",
          path: [],
          points: 2000,
          marks: [0, 0],
          evidence: [],
          without: "gamma",
          likely: true,
          terms: ["alpha", "beta", "gamma"],
        }],
        searchSurprise: 4.2,
        nearFirst: false,
        groups: [],
        corrected: {},
        missing: [],
        missingTerms: [],
        missingScopes: [],
        missingFiltered: [],
        unresolvedRefs: [],
        scopes: [],
        hidden: [],
        terms: ["alpha", "beta", "gamma"],
        results: [{
          uid: "c-1",
          isPage: false,
          pageTitle: "P",
          pageUid: "pg",
          text: "alpha gamma close",
          path: [],
          points: 1000,
          marks: [0, 0],
          evidence: [],
          without: "beta",
        }],
        hasMore: false,
        loadMore: async () => ({ cancelled: false, results: [], hasMore: false }),
        async searchMeaning() {
          return { cancelled: false, available: true, results: sem12, total: sem12.length };
        },
      };
    },
  };

  const handle = createSearchWindow({
    doc,
    win,
    roamApi: { ui: {} },
    searchSession,
    getSettings: () => ({ levels: 4, searchCode: false, preview: false, followRefs: true, searchByMeaning: true }),
    meaningDelayMs: 15,
  });
  const input = findByClass(handle.dialog, "strata-input")[0];
  const listEl = findByClass(handle.dialog, "strata-list")[0];

  // 1. Non-weak search: exact 0.6.0 layout (10 Strata rows, By meaning with 10 rows + Show more, Strata rows 11-12)
  input.value = "strong";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await new Promise((r) => setTimeout(r, 40));

  const expectedNonWeak = [
    ...strata12.slice(0, 10).map((r, i) =>
      `<div class="strata-row${i === 0 ? " strata-row-selected" : ""}" role="option" aria-selected="${i === 0 ? "true" : "false"}"><div class="strata-path">P</div><div class="strata-line"><span class="strata-mark strata-t0">strong</span> hit ${i + 1}</div></div>`),
    `<div class="strata-meaning-section"><div class="strata-meaning-heading">By meaning:</div>${
      sem12.slice(0, 10).map((r, i) =>
        `<div class="strata-row" role="option" aria-selected="false"><div class="strata-path">P</div><div class="strata-line"><span class="strata-meaning-mark">≈</span>meaning hit ${i + 1}</div></div>`).join("")
    }<button class="strata-more-row">Show more by meaning</button></div>`,
    ...strata12.slice(10).map((r, i) =>
      `<div class="strata-row" role="option" aria-selected="false"><div class="strata-path">P</div><div class="strata-line"><span class="strata-mark strata-t0">strong</span> hit ${i + 11}</div></div>`),
  ].join("");
  assert.equal(listEl.children.map(serializeDom).join(""), expectedNonWeak, "non-weak layout is byte-for-byte identical to 0.6.0");

  // 2. Weak search with nearFirst: false -> 5 meaning rows + Show more FIRST, then lead group, then closest
  mode = "weakLow";
  input.value = "alpha beta gamma";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(listEl.children.length, 5);
  assert.equal(listEl.children[0].classList.contains("strata-meaning-section"), true);
  assert.equal(findByClass(listEl.children[0], "strata-row").length, 5, "weak meaning shows 5 rows initially");
  assert.equal(findByClass(listEl.children[0], "strata-more-row")[0]?.textContent, "Show more by meaning");
  assert.equal(textOf(listEl.children[1]), 'Likely without "gamma":');
  assert.ok(textOf(listEl.children[2]).includes("alpha beta lead"));
  assert.equal(listEl.children[3].classList.contains("strata-closest-heading"), true);
  assert.ok(textOf(listEl.children[4]).includes("alpha gamma close"));
  handle.close();
});

test("v0.6.1 §2 UI: nearFirst splits closest block at row 5 without repeating heading, and meaning off/empty leaves near side intact without reordering", async () => {
  const { doc, win } = createStubDom();
  const leadRows = [1, 2, 3].map((i) => ({
    uid: `l-${i}`,
    isPage: false,
    pageTitle: "P",
    pageUid: "pg",
    text: `alpha beta lead ${i}`,
    path: [],
    points: 2000 - i,
    marks: [0, 0],
    evidence: [],
    without: "sauna",
    likely: true,
    terms: ["alpha", "beta", "sauna"],
  }));
  const closestRows = [1, 2, 3, 4].map((i) => ({
    uid: `c-${i}`,
    isPage: false,
    pageTitle: "P",
    pageUid: "pg",
    text: `alpha sauna close ${i}`,
    path: [],
    points: 1000 - i,
    marks: [0, 0],
    evidence: [],
    without: "beta",
  }));
  const semRows = [1, 2, 3, 4, 5, 6].map((i) => ({
    uid: `m-${i}`,
    isPage: false,
    pageTitle: "P",
    pageUid: "pg",
    text: `meaning ${i}`,
    path: [],
    points: null,
    marks: [],
    evidence: [],
    byMeaning: true,
  }));

  let semMode = "available";
  let searchByMeaning = true;
  const searchSession = {
    cancel() {},
    clearAllCaches() {},
    async search() {
      return {
        cancelled: false,
        query: {
          include: ["alpha", "beta", "sauna"],
          exclude: [],
          refInclude: [],
          refExclude: [],
          scopes: [],
          timeFilters: [],
          terms: [
            { kind: "word", term: "alpha" },
            { kind: "word", term: "beta" },
            { kind: "word", term: "sauna" },
          ],
          ignored: [],
        },
        levels: 4,
        total: closestRows.length,
        exactTotal: closestRows.length,
        formTotal: 0,
        linkTotal: 0,
        window: null,
        bestPoints: 0,
        closest: true,
        weak: false,
        oddWord: { index: 2, term: "sauna" },
        likely: leadRows,
        searchSurprise: 13.5,
        nearFirst: true,
        groups: [],
        corrected: {},
        missing: [],
        missingTerms: [],
        missingScopes: [],
        missingFiltered: [],
        unresolvedRefs: [],
        scopes: [],
        hidden: [],
        terms: ["alpha", "beta", "sauna"],
        results: closestRows,
        hasMore: false,
        loadMore: async () => ({ cancelled: false, results: [], hasMore: false }),
        async searchMeaning() {
          if (semMode === "empty") return { cancelled: false, available: true, results: [], total: 0 };
          return { cancelled: false, available: true, results: semRows, total: semRows.length };
        },
      };
    },
  };

  const handle = createSearchWindow({
    doc,
    win,
    roamApi: { ui: {} },
    searchSession,
    getSettings: () => ({ levels: 4, searchCode: false, preview: false, followRefs: true, searchByMeaning }),
    meaningDelayMs: 15,
  });
  const input = findByClass(handle.dialog, "strata-input")[0];
  const listEl = findByClass(handle.dialog, "strata-list")[0];

  // 1. Closest split at row 5 (l-1, l-2, l-3, c-1, c-2 -> By meaning -> c-3, c-4) without repeating closest heading
  input.value = "alpha beta sauna";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await new Promise((r) => setTimeout(r, 40));

  const closestHeadings = listEl.children.filter((el) => el.classList.contains("strata-closest-heading"));
  assert.equal(closestHeadings.length, 1, "closest heading not repeated after meaning split");
  // Expected: [likelyH, l1, l2, l3, closestH, c1, c2, meaningSection, c3, c4]
  assert.equal(listEl.children.length, 10);
  assert.equal(listEl.children[4].classList.contains("strata-closest-heading"), true);
  assert.ok(textOf(listEl.children[6]).includes("alpha sauna close 2"));
  assert.equal(listEl.children[7].classList.contains("strata-meaning-section"), true);
  assert.equal(findByClass(listEl.children[7], "strata-row").length, 5);
  assert.ok(textOf(listEl.children[8]).includes("alpha sauna close 3"));
  assert.ok(textOf(listEl.children[9]).includes("alpha sauna close 4"));
  // Status shows total close count including lead rows (3 + 4 = 7)
  assert.ok(textOf(findByClass(handle.dialog, "strata-status")[0]).includes("0 results · 7 close"));

  // 2. Empty semantic response leaves near side in exact original order without meaning section
  semMode = "empty";
  input.value = "alpha beta sauna 2";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(findByClass(handle.dialog, "strata-meaning-section").length, 0);
  const nearOrder = findByClass(listEl, "strata-row").map((r) => textOf(r));
  assert.equal(nearOrder.length, 7);
  assert.ok(nearOrder[0].includes("alpha beta lead 1"));
  assert.ok(nearOrder[3].includes("alpha sauna close 1"));
  assert.ok(nearOrder[6].includes("alpha sauna close 4"));

  // 3. By meaning off -> near side alone, lead group first
  searchByMeaning = false;
  semMode = "available";
  input.value = "alpha beta sauna 3";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(findByClass(handle.dialog, "strata-meaning-section").length, 0);
  assert.equal(textOf(listEl.children[0]), 'Likely without "sauna":');
  handle.close();
});

test("v0.7 §1.2–§1.4 UI: score glyph, points, title/aria-label, Alt+S and click detail toggle, selection tracking, By meaning/saved exclusion, and Show scores off", async () => {
  const { doc, win } = createStubDom();
  const opened = [];
  const roamApi = {
    ui: {
      mainWindow: {
        openBlock: ({ block }) => opened.push(["block", block.uid]),
        openPage: ({ page }) => opened.push(["page", page.uid]),
      },
    },
  };
  const labels = ["pepper", "salt", "steak"];
  const row0 = {
    uid: "r0",
    isPage: false,
    pageTitle: "Kitchen",
    pageUid: "pg1",
    text: "Pepper Steak",
    path: [{ uid: "pg1", text: "Kitchen" }],
    points: 2100,
    marks: [0, 1, 0],
    evidence: [{ uid: "ev1", text: "Add Salt to it.", mark: 1, terms: ["salt"], viaRef: false }],
    without: null,
    score: buildScoreModel({
      points: 2100,
      marks: [0, 1, 0],
      qualities: [3, 3, 2],
      viaRef: [false, false, false],
      significance: 14.24,
      frecency: 1.5,
      recency: Date.UTC(2026, 10, 30, 12, 0, 0),
    }, labels),
  };
  const row1 = {
    uid: "r1",
    isPage: false,
    pageTitle: "Kitchen",
    pageUid: "pg1",
    text: "Pepper steak without salt",
    path: [{ uid: "pg1", text: "Kitchen" }],
    points: 2000,
    marks: [0, 0],
    evidence: [],
    without: "salt",
    score: buildScoreModel({
      points: 2000,
      marks: [0, 0],
      qualities: [3, 3],
      viaRef: [false, false],
      dropIndex: 1,
      without: "salt",
      wordForm: true,
    }, labels),
  };
  const meaningRow = {
    uid: "m0",
    isPage: false,
    pageTitle: "Cooking",
    pageUid: "pg2",
    text: "Seasoning guide",
    path: [{ uid: "pg2", text: "Cooking" }],
    points: null,
    marks: [],
    evidence: [],
    without: null,
    byMeaning: true,
    score: null,
  };

  const searchSession = {
    cancel() {},
    clearAllCaches() {},
    async search() {
      return {
        cancelled: false,
        query: makeQuery({ include: labels }),
        levels: 4,
        total: 2,
        exactTotal: 2,
        formTotal: 0,
        linkTotal: 0,
        bestPoints: 2100,
        closest: false,
        weak: false,
        likely: [],
        groups: [],
        missing: [],
        missingTerms: [],
        results: [row0, row1],
        hasMore: false,
        loadMore: async () => ({ cancelled: false, results: [], hasMore: false }),
        async searchMeaning() {
          return { cancelled: false, available: true, results: [meaningRow], total: 1 };
        },
      };
    },
  };

  let showScores = true;
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  storage.setItem("strata:recent:G", JSON.stringify([{ query: "pepper salt steak", total: 2, at: Date.now() }]));

  const handle = createSearchWindow({
    doc,
    win,
    roamApi,
    searchSession,
    storage,
    graphName: "G",
    getSettings: () => ({ levels: 4, searchCode: false, preview: false, searchByMeaning: true, showScores }),
    meaningDelayMs: 10,
  });

  // Saved rows on open have no .strata-score and no .strata-score-detail
  assert.equal(findByClass(handle.dialog, "strata-saved-row").length, 1);
  assert.equal(findByClass(handle.dialog, "strata-score").length, 0);
  assert.equal(findByClass(handle.dialog, "strata-score-detail").length, 0);

  const input = findByClass(handle.dialog, "strata-input")[0];
  input.value = "pepper salt steak";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await new Promise((r) => setTimeout(r, 35));

  const rows = findByClass(handle.dialog, "strata-row");
  assert.equal(rows.length, 3, "2 scored rows + 1 By meaning row");

  // Scored row 0: glyph geometry, chip count/classes/bands, points, title/aria-label
  const score0 = findByClass(rows[0], "strata-score")[0];
  assert.ok(score0);
  const expectedTitle0 = "2100 points: pepper 1000 (this block), salt 100 (1 level down), steak 1000 (this block)";
  assert.equal(score0.getAttribute("title"), expectedTitle0);
  assert.equal(score0.getAttribute("aria-label"), expectedTitle0);
  assert.equal(findByClass(score0, "strata-score-points")[0].textContent, "2100");
  const glyph0 = findByClass(score0, "strata-score-glyph")[0];
  assert.equal(glyph0.style.props.get("width"), "21px", "3 terms * 7px");
  assert.equal(glyph0.style.props.get("height"), "20px", "(4 + 1) bands * 4px");
  const chips0 = findByClass(glyph0, "strata-score-chip");
  assert.equal(chips0.length, 3);
  assert.equal(glyph0.children.length, 3, "no element per cell");
  assert.deepEqual(
    chips0.map((c) => [c.className, c.getAttribute("data-band"), c.style.props.get("left"), c.style.props.get("top")]),
    [
      ["strata-score-chip strata-chip-t0", "0", "1px", "0px"],
      ["strata-score-chip strata-chip-t1", "1", "8px", "4px"],
      ["strata-score-chip strata-chip-t2", "0", "15px", "0px"],
    ],
  );

  // Scored row 1 (dropped middle term salt): empty column 1, chip for steak keeps color t2 and col 2!
  const score1 = findByClass(rows[1], "strata-score")[0];
  assert.ok(score1);
  assert.equal(
    score1.getAttribute("title"),
    "2000 points: pepper 1000 (this block), salt not in this result, steak 1000 (this block)",
  );
  const glyph1 = findByClass(score1, "strata-score-glyph")[0];
  assert.equal(glyph1.style.props.get("width"), "21px");
  const chips1 = findByClass(glyph1, "strata-score-chip");
  assert.equal(chips1.length, 2, "dropped term has no chip");
  assert.deepEqual(
    chips1.map((c) => [c.className, c.getAttribute("data-band"), c.style.props.get("left"), c.style.props.get("top")]),
    [
      ["strata-score-chip strata-chip-t0", "0", "1px", "0px"],
      ["strata-score-chip strata-chip-t2", "0", "15px", "0px"],
    ],
  );

  // By meaning row has no .strata-score
  assert.equal(findByClass(rows[2], "strata-score").length, 0);

  // Detail mode starts off
  assert.equal(findByClass(handle.dialog, "strata-score-detail").length, 0);

  // Alt+S (macOS key "ß", code "KeyS") prevents default and opens detail inside selected row 0 after evidence
  let prevented = false;
  handle.dialog.dispatchEvent({
    type: "keydown",
    altKey: true,
    code: "KeyS",
    key: "ß",
    preventDefault() { prevented = true; },
  });
  assert.equal(prevented, true);
  assert.equal(findByClass(handle.dialog, "strata-score-detail").length, 1);
  assert.equal(findByClass(rows[0], "strata-score-detail").length, 1);
  assert.equal(rows[0].children[rows[0].children.length - 1].classList.contains("strata-score-detail"), true);
  const detail0Text = textOf(findByClass(rows[0], "strata-score-detail")[0]);
  assert.ok(detail0Text.includes("2100 points · 1000 per word, ÷10 for each level down"));
  assert.ok(detail0Text.includes("1 level down"));
  assert.ok(detail0Text.includes("start of a word"));
  assert.ok(detail0Text.includes("Among equal points: 2 of 3 whole words · rarity 14.2 · opened recently · edited "));

  // Moving selection down moves detail to row 1 (wordForm + dropped term) and removes it from row 0
  handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowDown" });
  assert.equal(findByClass(rows[0], "strata-score-detail").length, 0);
  assert.equal(findByClass(rows[1], "strata-score-detail").length, 1);
  const detail1Text = textOf(findByClass(rows[1], "strata-score-detail")[0]);
  assert.ok(detail1Text.includes("found by another word form"));
  assert.ok(detail1Text.includes("not in this result"));
  assert.ok(detail1Text.includes("—"));

  // Moving selection down to By meaning row shows no detail
  handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowDown" });
  assert.equal(findByClass(handle.dialog, "strata-score-detail").length, 0);

  // Moving back up restores detail because detail mode is still on
  handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowUp" });
  assert.equal(findByClass(rows[1], "strata-score-detail").length, 1);

  // Clicking .strata-score on row 0 selects row 0, toggles detail off, and does NOT open the result
  let stopped = false;
  score0.dispatchEvent({ type: "click", stopPropagation() { stopped = true; } });
  assert.equal(stopped, true);
  assert.equal(opened.length, 0, "clicking score must not open result");
  assert.equal(rows[0].classList.contains("strata-row-selected"), true);
  assert.equal(findByClass(handle.dialog, "strata-score-detail").length, 0);

  // Clicking .strata-score on row 1 selects row 1 and toggles detail back on without opening
  score1.dispatchEvent({ type: "click" });
  assert.equal(opened.length, 0);
  assert.equal(rows[1].classList.contains("strata-row-selected"), true);
  assert.equal(findByClass(rows[1], "strata-score-detail").length, 1);

  handle.close();

  // Reopening the window starts with detail mode off again
  const handle2 = createSearchWindow({
    doc,
    win,
    roamApi,
    searchSession,
    getSettings: () => ({ levels: 4, searchCode: false, preview: false, searchByMeaning: false, showScores: true }),
  });
  const input2 = findByClass(handle2.dialog, "strata-input")[0];
  input2.value = "pepper salt steak";
  input2.dispatchEvent({ type: "input" });
  handle2.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();
  assert.equal(findByClass(handle2.dialog, "strata-score-detail").length, 0, "detail mode resets on reopen");
  handle2.close();

  // Show scores off: no .strata-score, no detail, Alt+S does nothing
  showScores = false;
  const handleOff = createSearchWindow({
    doc,
    win,
    roamApi,
    searchSession,
    getSettings: () => ({ levels: 4, searchCode: false, preview: false, searchByMeaning: false, showScores: false }),
  });
  const inputOff = findByClass(handleOff.dialog, "strata-input")[0];
  inputOff.value = "pepper salt steak";
  inputOff.dispatchEvent({ type: "input" });
  handleOff.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();
  assert.equal(findByClass(handleOff.dialog, "strata-score").length, 0);
  let offPrevented = false;
  handleOff.dialog.dispatchEvent({
    type: "keydown",
    altKey: true,
    code: "KeyS",
    key: "ß",
    preventDefault() { offPrevented = true; },
  });
  assert.equal(offPrevented, false, "Alt+S does nothing when Show scores is off");
  assert.equal(findByClass(handleOff.dialog, "strata-score-detail").length, 0);
  handleOff.close();
});

test("v0.7 §1.2–§1.3 UI: 8 terms at Levels 8 geometry, no layout reads during row build, page result detail, and clicking inside detail does not open", async () => {
  const { doc, win } = createStubDom();
  let layoutReads = 0;
  const origCreate = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const el = origCreate(tag);
    el.getBoundingClientRect = () => {
      layoutReads += 1;
      return { top: 0, left: 0, width: 0, height: 0 };
    };
    return el;
  };
  let computedStyleCalls = 0;
  win.getComputedStyle = () => {
    computedStyleCalls += 1;
    return { backgroundColor: "#ffffff", color: "#182026" };
  };

  const opened = [];
  const roamApi = {
    ui: {
      mainWindow: {
        openBlock: ({ block }) => opened.push(block.uid),
        openPage: ({ page }) => opened.push(page.uid),
      },
    },
  };
  const eight = ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7"];
  const pageItem = {
    uid: "pg-eight",
    isPage: true,
    pageTitle: "t0 page",
    pageUid: "pg-eight",
    text: "t0 page",
    path: [],
    points: 1111.1111,
    marks: [0, 1, 2, 3, 4, 5, 6, 8],
    evidence: [],
    without: null,
    score: buildScoreModel({
      points: 1111.11101,
      marks: [0, 1, 2, 3, 4, 5, 6, 8],
      qualities: [3, 3, 3, 3, 3, 3, 3, 3],
      viaRef: [false, false, false, false, false, false, false, false],
    }, eight),
  };

  const searchSession = {
    cancel() {},
    clearAllCaches() {},
    async search() {
      return {
        cancelled: false,
        query: makeQuery({ include: eight }),
        levels: 8,
        total: 1,
        exactTotal: 1,
        formTotal: 0,
        linkTotal: 0,
        bestPoints: pageItem.score.points,
        closest: false,
        weak: false,
        likely: [],
        groups: [],
        missing: [],
        missingTerms: [],
        results: [pageItem],
        hasMore: false,
        loadMore: async () => ({ cancelled: false, results: [], hasMore: false }),
        searchMeaning: async () => ({ cancelled: false, available: true, results: [], total: 0 }),
      };
    },
  };

  const handle = createSearchWindow({
    doc,
    win,
    roamApi,
    searchSession,
    getSettings: () => ({ levels: 8, searchCode: false, preview: false, searchByMeaning: false, showScores: true }),
  });

  const beforeComputed = computedStyleCalls;
  layoutReads = 0;

  const input = findByClass(handle.dialog, "strata-input")[0];
  input.value = eight.join(" ");
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();

  assert.equal(layoutReads, 0, "building rows must not read layout");
  assert.equal(computedStyleCalls, beforeComputed, "building rows must not call getComputedStyle");

  const glyph = findByClass(handle.dialog, "strata-score-glyph")[0];
  assert.equal(glyph.style.props.get("width"), "56px", "8 terms * 7px");
  assert.equal(glyph.style.props.get("height"), "18px", "(8 + 1) bands * 2px");
  assert.equal(glyph.style.props.get("--strata-band-pitch"), "2px");
  const chips = findByClass(glyph, "strata-score-chip");
  assert.equal(chips.length, 8);
  assert.equal(chips[7].className, "strata-score-chip strata-chip-t7");
  assert.equal(chips[7].getAttribute("data-band"), "8");
  assert.equal(chips[7].style.props.get("left"), "50px");
  assert.equal(chips[7].style.props.get("top"), "16px");
  assert.equal(chips[7].style.props.get("height"), "2px");

  // Open detail and verify page-title phrasing and that clicking inside detail doesn't open page
  handle.dialog.dispatchEvent({ type: "keydown", altKey: true, code: "KeyS", key: "ß" });
  const detail = findByClass(handle.dialog, "strata-score-detail")[0];
  assert.ok(detail);
  assert.ok(textOf(detail).includes("in the page title"));
  assert.ok(textOf(detail).includes("<0.001"));
  assert.ok(textOf(detail).includes("8 levels down"));

  let stopped = false;
  detail.dispatchEvent({ type: "click", stopPropagation() { stopped = true; } });
  assert.equal(stopped, true);
  assert.equal(opened.length, 0);

  handle.close();
});

test("v0.7 §1.7.2: open detail scrolls row into view after attach on keyboard move and toggle on, never on mouse hover", async () => {
  const { doc, win } = createStubDom();
  const scrollCalls = [];
  const origCreate = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const el = origCreate(tag);
    el.scrollIntoView = (opts) => {
      scrollCalls.push({
        el,
        opts,
        hasDetail: findByClass(el, "strata-score-detail").length === 1,
      });
    };
    return el;
  };

  const labels = ["pepper", "salt"];
  const makeScoredRow = (uid, text, points) => ({
    uid,
    isPage: false,
    pageTitle: "Kitchen",
    pageUid: "pg1",
    text,
    path: [{ uid: "pg1", text: "Kitchen" }],
    points,
    marks: [0, 1],
    evidence: [],
    without: null,
    score: buildScoreModel({
      points,
      marks: [0, 1],
      qualities: [3, 3],
      viaRef: [false, false],
    }, labels),
  });
  const meaningRow = {
    uid: "m0",
    isPage: false,
    pageTitle: "Cooking",
    pageUid: "pg2",
    text: "Seasoning guide",
    path: [{ uid: "pg2", text: "Cooking" }],
    points: null,
    marks: [],
    evidence: [],
    without: null,
    byMeaning: true,
    score: null,
  };

  const searchSession = {
    cancel() {},
    clearAllCaches() {},
    async search() {
      return {
        cancelled: false,
        query: makeQuery({ include: labels }),
        levels: 4,
        total: 3,
        exactTotal: 3,
        formTotal: 0,
        linkTotal: 0,
        bestPoints: 1100,
        closest: false,
        weak: false,
        likely: [],
        groups: [],
        missing: [],
        missingTerms: [],
        results: [
          makeScoredRow("r0", "Pepper row 0", 1100),
          makeScoredRow("r1", "Pepper row 1", 1100),
          makeScoredRow("r2", "Pepper row 2", 1100),
        ],
        hasMore: false,
        loadMore: async () => ({ cancelled: false, results: [], hasMore: false }),
        async searchMeaning() {
          return { cancelled: false, available: true, results: [meaningRow], total: 1 };
        },
      };
    },
  };

  const handle = createSearchWindow({
    doc,
    win,
    roamApi: { ui: {} },
    searchSession,
    getSettings: () => ({ levels: 4, searchCode: false, preview: false, searchByMeaning: true, showScores: true }),
    meaningDelayMs: 10,
  });

  const input = findByClass(handle.dialog, "strata-input")[0];
  input.value = "pepper salt";
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await new Promise((r) => setTimeout(r, 35));

  const rows = findByClass(handle.dialog, "strata-row");
  assert.equal(rows.length, 4);
  scrollCalls.length = 0;

  // 1. Turning detail mode on via Alt+S scrolls selected row into view AFTER detail is attached
  handle.dialog.dispatchEvent({ type: "keydown", altKey: true, code: "KeyS", key: "ß" });
  assert.equal(scrollCalls.length, 1, "Alt+S turning detail on must scroll row into view");
  assert.equal(scrollCalls[0].el, rows[0]);
  assert.deepEqual(scrollCalls[0].opts, { block: "nearest" });
  assert.equal(scrollCalls[0].hasDetail, true, "detail must be attached before scrollIntoView");

  // 2. Keyboard ArrowDown with detail mode on scrolls row 1 AFTER detail is attached
  scrollCalls.length = 0;
  handle.dialog.dispatchEvent({ type: "keydown", key: "ArrowDown" });
  assert.equal(scrollCalls.length, 1, "keyboard move calls scrollIntoView once");
  assert.equal(scrollCalls[0].el, rows[1]);
  assert.deepEqual(scrollCalls[0].opts, { block: "nearest" });
  assert.equal(scrollCalls[0].hasDetail, true, "detail must be attached to row 1 before scrollIntoView");

  // 3. Mouse hover (mouseenter) moves selection and detail to row 2 WITHOUT scrolling
  scrollCalls.length = 0;
  rows[2].dispatchEvent({ type: "mouseenter" });
  assert.equal(rows[2].classList.contains("strata-row-selected"), true);
  assert.equal(findByClass(rows[2], "strata-score-detail").length, 1);
  assert.equal(scrollCalls.length, 0, "mouse hover must never scroll");

  // 4. Turning detail mode off via Alt+S does not scroll
  scrollCalls.length = 0;
  handle.dialog.dispatchEvent({ type: "keydown", altKey: true, code: "KeyS", key: "ß" });
  assert.equal(findByClass(handle.dialog, "strata-score-detail").length, 0);
  assert.equal(scrollCalls.length, 0, "turning detail off via Alt+S must not scroll");

  // 5. Clicking .strata-score on the already-selected row 2 turns detail ON and scrolls after attach
  const score2 = findByClass(rows[2], "strata-score")[0];
  scrollCalls.length = 0;
  score2.dispatchEvent({ type: "click" });
  assert.equal(scrollCalls.length, 1, "clicking score to turn detail on must scroll into view");
  assert.equal(scrollCalls[0].el, rows[2]);
  assert.deepEqual(scrollCalls[0].opts, { block: "nearest" });
  assert.equal(scrollCalls[0].hasDetail, true);

  // 6. Clicking .strata-score on another row (row 0) turns detail OFF without scrolling
  const score0 = findByClass(rows[0], "strata-score")[0];
  scrollCalls.length = 0;
  score0.dispatchEvent({ type: "click" });
  assert.equal(rows[0].classList.contains("strata-row-selected"), true);
  assert.equal(findByClass(handle.dialog, "strata-score-detail").length, 0);
  assert.equal(scrollCalls.length, 0, "clicking score to turn detail off must not scroll");

  // 7. Clicking .strata-score on an unselected row (row 1) turns detail ON and scrolls after attach
  const score1 = findByClass(rows[1], "strata-score")[0];
  scrollCalls.length = 0;
  score1.dispatchEvent({ type: "click" });
  assert.equal(rows[1].classList.contains("strata-row-selected"), true);
  assert.equal(scrollCalls.length, 1);
  assert.equal(scrollCalls[0].el, rows[1]);
  assert.deepEqual(scrollCalls[0].opts, { block: "nearest" });
  assert.equal(scrollCalls[0].hasDetail, true);

  // 8. Turning detail off and selecting By meaning row, then pressing Alt+S: no detail attached, no scroll
  handle.dialog.dispatchEvent({ type: "keydown", altKey: true, code: "KeyS", key: "ß" });
  rows[3].dispatchEvent({ type: "mouseenter" });
  scrollCalls.length = 0;
  handle.dialog.dispatchEvent({ type: "keydown", altKey: true, code: "KeyS", key: "ß" });
  assert.equal(findByClass(handle.dialog, "strata-score-detail").length, 0);
  assert.equal(scrollCalls.length, 0, "no scroll when selected row has no score detail");

  handle.close();
});

test("v0.7 §1.7.3: glyph height, band pitch, chip height, band lines variable, and data-band across Levels 2..8", async () => {
  const expectedByLevel = [
    { levels: 2, pitch: 4, chipHeight: 3, height: 12 },
    { levels: 3, pitch: 4, chipHeight: 3, height: 16 },
    { levels: 4, pitch: 4, chipHeight: 3, height: 20 },
    { levels: 5, pitch: 4, chipHeight: 3, height: 24 },
    { levels: 6, pitch: 3, chipHeight: 2, height: 21 },
    { levels: 7, pitch: 3, chipHeight: 2, height: 24 },
    { levels: 8, pitch: 2, chipHeight: 2, height: 18 },
  ];

  for (const spec of expectedByLevel) {
    const { doc, win } = createStubDom();
    const labels = ["alpha", "beta"];
    const row = {
      uid: `r-${spec.levels}`,
      isPage: false,
      pageTitle: "P",
      pageUid: "pg",
      text: "alpha",
      path: [],
      points: 1000,
      marks: [0, spec.levels],
      evidence: [],
      without: null,
      score: buildScoreModel({
        points: 1000,
        marks: [0, spec.levels],
        qualities: [3, 3],
        viaRef: [false, false],
      }, labels),
    };
    const searchSession = {
      cancel() {},
      clearAllCaches() {},
      async search() {
        return {
          cancelled: false,
          query: makeQuery({ include: labels }),
          levels: spec.levels,
          total: 1,
          exactTotal: 1,
          formTotal: 0,
          linkTotal: 0,
          bestPoints: 1000,
          closest: false,
          weak: false,
          likely: [],
          groups: [],
          missing: [],
          missingTerms: [],
          results: [row],
          hasMore: false,
          loadMore: async () => ({ cancelled: false, results: [], hasMore: false }),
          searchMeaning: async () => ({ cancelled: false, available: true, results: [], total: 0 }),
        };
      },
    };

    const handle = createSearchWindow({
      doc,
      win,
      roamApi: { ui: {} },
      searchSession,
      getSettings: () => ({ levels: spec.levels, searchCode: false, preview: false, searchByMeaning: false, showScores: true }),
    });
    const input = findByClass(handle.dialog, "strata-input")[0];
    input.value = "alpha beta";
    input.dispatchEvent({ type: "input" });
    handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
    await flush();

    const glyph = findByClass(handle.dialog, "strata-score-glyph")[0];
    assert.equal(glyph.style.props.get("height"), `${spec.height}px`, `Levels ${spec.levels} height`);
    assert.ok(spec.height <= 24, `Levels ${spec.levels} height <= 24`);
    assert.equal(glyph.style.props.get("--strata-band-pitch"), `${spec.pitch}px`, `Levels ${spec.levels} band pitch`);
    assert.equal(glyph.style.props.get("--strata-chip-height"), `${spec.chipHeight}px`, `Levels ${spec.levels} chip height var`);

    const chips = findByClass(glyph, "strata-score-chip");
    assert.equal(chips.length, 2);
    assert.equal(chips[0].getAttribute("data-band"), "0");
    assert.equal(chips[0].style.props.get("top"), "0px");
    assert.equal(chips[0].style.props.get("height"), `${spec.chipHeight}px`);
    assert.equal(chips[1].getAttribute("data-band"), String(spec.levels));
    assert.equal(chips[1].style.props.get("top"), `${spec.levels * spec.pitch}px`);
    assert.equal(chips[1].style.props.get("height"), `${spec.chipHeight}px`);

    handle.close();
  }
});

test("v0.7 §1.7.4: score detail labels carry full label in title attribute", async () => {
  const { doc, win } = createStubDom();
  const longLabel = "[[A Very Long Roam Page Title That Exceeds Fourteen Characters]]";
  const labels = [longLabel, "salt"];
  const row = {
    uid: "r-long",
    isPage: false,
    pageTitle: "Kitchen",
    pageUid: "pg1",
    text: "Pepper Steak",
    path: [],
    points: 2000,
    marks: [0, 0],
    evidence: [],
    without: null,
    score: buildScoreModel({
      points: 2000,
      marks: [0, 0],
      qualities: [3, 3],
      viaRef: [false, false],
    }, labels),
  };
  const searchSession = {
    cancel() {},
    clearAllCaches() {},
    async search() {
      return {
        cancelled: false,
        query: makeQuery({ include: labels }),
        levels: 4,
        total: 1,
        exactTotal: 1,
        formTotal: 0,
        linkTotal: 0,
        bestPoints: 2000,
        closest: false,
        weak: false,
        likely: [],
        groups: [],
        missing: [],
        missingTerms: [],
        results: [row],
        hasMore: false,
        loadMore: async () => ({ cancelled: false, results: [], hasMore: false }),
        searchMeaning: async () => ({ cancelled: false, available: true, results: [], total: 0 }),
      };
    },
  };

  const handle = createSearchWindow({
    doc,
    win,
    roamApi: { ui: {} },
    searchSession,
    getSettings: () => ({ levels: 4, searchCode: false, preview: false, searchByMeaning: false, showScores: true }),
  });
  const input = findByClass(handle.dialog, "strata-input")[0];
  input.value = `${longLabel} salt`;
  input.dispatchEvent({ type: "input" });
  handle.dialog.dispatchEvent({ type: "keydown", key: "Enter" });
  await flush();

  handle.dialog.dispatchEvent({ type: "keydown", altKey: true, code: "KeyS", key: "ß" });
  const labelEls = findByClass(handle.dialog, "strata-score-detail-label");
  assert.equal(labelEls.length, 2);
  assert.equal(labelEls[0].textContent, longLabel);
  assert.equal(labelEls[0].getAttribute("title"), longLabel);
  assert.equal(labelEls[1].textContent, "salt");
  assert.equal(labelEls[1].getAttribute("title"), "salt");

  handle.close();
});
