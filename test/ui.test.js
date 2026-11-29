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
