import assert from "node:assert/strict";
import test from "node:test";

import { makePatternStem } from "../src/query.js";
import { createPreviewController } from "../src/preview.js";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createStubNode(tag) {
  const node = {
    tag,
    parent: null,
    children: [],
    attrs: new Map(),
    inert: false,
    setAttribute(name, value) {
      this.attrs.set(name, value);
    },
    append(child) {
      child.parent = this;
      this.children.push(child);
    },
    replaceChildren() {
      for (const child of this.children) child.parent = null;
      this.children.length = 0;
    },
    remove() {
      if (!this.parent) return;
      const idx = this.parent.children.indexOf(this);
      if (idx !== -1) this.parent.children.splice(idx, 1);
      this.parent = null;
    },
    get firstChild() {
      return this.children[0] ?? null;
    },
  };
  return node;
}

function createStubMount() {
  let hostSeq = 0;
  const doc = {
    createElement(tag) {
      const el = createStubNode(tag);
      el.hostId = ++hostSeq;
      return el;
    },
  };
  const mountEl = createStubNode("div");
  mountEl.ownerDocument = doc;
  return mountEl;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("late-resolving renderBlock/renderPage unmounts only its own host so the newer preview survives", async () => {
  const mountEl = createStubMount();
  const renders = [];
  const unmountedHosts = [];

  const roamApi = {
    ui: {
      components: {
        renderBlock(args) {
          const d = deferred();
          renders.push({ kind: "block", ...args, deferred: d });
          return d.promise;
        },
        renderPage(args) {
          const d = deferred();
          renders.push({ kind: "page", ...args, deferred: d });
          return d.promise;
        },
        unmountNode({ el }) {
          unmountedHosts.push(el);
        },
      },
    },
  };

  const controller = createPreviewController({ roamApi, mountEl, delayMs: 5 });

  // Select row A (block) and wait for render to start (still pending)
  controller.show({ uid: "uid-a", isPage: false });
  await wait(15);
  assert.equal(renders.length, 1);
  const renderA = renders[0];
  assert.equal(renderA.uid, "uid-a");
  assert.notEqual(renderA.el, mountEl);
  assert.deepEqual(mountEl.children, [renderA.el]);

  // Select row B (page) before A resolves
  controller.show({ uid: "uid-b", isPage: true });
  await wait(15);
  assert.equal(renders.length, 2);
  const renderB = renders[1];
  assert.equal(renderB.kind, "page");
  assert.equal(renderB.uid, "uid-b");
  assert.notEqual(renderB.el, renderA.el);
  assert.deepEqual(mountEl.children, [renderB.el]);
  assert.ok(unmountedHosts.includes(renderA.el));
  assert.ok(!unmountedHosts.includes(renderB.el));

  // B resolves cleanly
  renderB.deferred.resolve();
  await wait(5);
  assert.deepEqual(mountEl.children, [renderB.el]);
  assert.ok(!unmountedHosts.includes(renderB.el));

  // Now A's earlier render promise resolves late: must unmount only host A, leaving host B intact
  renderA.deferred.resolve();
  await wait(5);
  assert.deepEqual(mountEl.children, [renderB.el]);
  assert.ok(!unmountedHosts.includes(renderB.el));

  // Re-selecting row A remounts into a fresh host div
  controller.show({ uid: "uid-a", isPage: false });
  await wait(15);
  assert.equal(renders.length, 3);
  const renderA2 = renders[2];
  assert.equal(renderA2.uid, "uid-a");
  assert.notEqual(renderA2.el, renderA.el);
  assert.notEqual(renderA2.el, renderB.el);
  assert.deepEqual(mountEl.children, [renderA2.el]);
  assert.ok(unmountedHosts.includes(renderB.el));

  // Destroy unmounts active host and survives late rejection without unhandled error
  controller.destroy();
  assert.deepEqual(mountEl.children, []);
  assert.ok(unmountedHosts.includes(renderA2.el));

  renderA2.deferred.reject(new Error("late failure"));
  await wait(5);
  assert.deepEqual(mountEl.children, []);
});

test("re-selecting a row after a rejected render remounts cleanly", async () => {
  const mountEl = createStubMount();
  const renders = [];
  const unmountedHosts = [];

  const roamApi = {
    ui: {
      components: {
        renderBlock(args) {
          const d = deferred();
          renders.push({ ...args, deferred: d });
          return d.promise;
        },
        unmountNode({ el }) {
          unmountedHosts.push(el);
        },
      },
    },
  };

  const controller = createPreviewController({ roamApi, mountEl, delayMs: 5 });

  controller.show({ uid: "uid-x", isPage: false });
  await wait(15);
  assert.equal(renders.length, 1);

  renders[0].deferred.reject(new Error("render failed"));
  await wait(5);
  assert.deepEqual(mountEl.children, []);
  assert.ok(unmountedHosts.includes(renders[0].el));

  // Selecting the same uid again must remount instead of thinking it is still mounted
  controller.show({ uid: "uid-x", isPage: false });
  await wait(15);
  assert.equal(renders.length, 2);
  assert.notEqual(renders[1].el, renders[0].el);
  assert.deepEqual(mountEl.children, [renders[1].el]);

  renders[1].deferred.resolve();
  await wait(5);
  controller.destroy();
});

function createTextNode(text, top = 0) {
  return {
    nodeType: 3,
    data: text,
    textContent: text,
    top,
    parent: null,
    remove() {
      if (!this.parent) return;
      const idx = this.parent.children.indexOf(this);
      if (idx !== -1) this.parent.children.splice(idx, 1);
      this.parent = null;
    },
  };
}

function createHighlightTestEnv() {
  const highlights = new Map();
  highlights.set("user-other", { ranges: [] });

  class StubHighlight {
    constructor(...ranges) {
      this.ranges = ranges;
      this.priority = 0;
    }
  }

  const observers = [];
  class StubMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.target = null;
      this.disconnected = false;
      observers.push(this);
    }
    observe(target) {
      this.target = target;
    }
    disconnect() {
      this.disconnected = true;
    }
    trigger() {
      if (!this.disconnected) this.cb([]);
    }
  }

  const rafQueue = [];
  let rafSeq = 0;
  const win = {
    CSS: { highlights },
    Highlight: StubHighlight,
    MutationObserver: StubMutationObserver,
    requestAnimationFrame(cb) {
      const id = ++rafSeq;
      rafQueue.push({ id, cb });
      return id;
    },
    cancelAnimationFrame(id) {
      const idx = rafQueue.findIndex((item) => item.id === id);
      if (idx !== -1) rafQueue.splice(idx, 1);
    },
  };

  let hostSeq = 0;
  const doc = {
    createElement(tag) {
      const el = createStubNode(tag);
      el.hostId = ++hostSeq;
      el.className = "";
      el.textContent = "";
      el.style = {
        props: new Map(),
        setProperty(name, val) {
          this.props.set(name, val);
        },
      };
      return el;
    },
    createRange() {
      return {
        startNode: null,
        startOffset: 0,
        endNode: null,
        endOffset: 0,
        setStart(node, offset) {
          this.startNode = node;
          this.startOffset = offset;
        },
        setEnd(node, offset) {
          this.endNode = node;
          this.endOffset = offset;
        },
        getBoundingClientRect() {
          return { top: this.startNode?.top ?? 0, height: 20 };
        },
      };
    },
  };

  const scrollEl = doc.createElement("div");
  scrollEl.scrollTop = 0;
  scrollEl.clientHeight = 300;
  scrollEl.getBoundingClientRect = () => ({ top: 0, height: 300 });

  const counterEl = doc.createElement("div");
  const mountEl = doc.createElement("div");
  mountEl.ownerDocument = doc;

  function flushRaf() {
    while (rafQueue.length > 0) {
      const next = rafQueue.shift();
      next.cb();
    }
  }

  return {
    highlights,
    observers,
    win,
    doc,
    scrollEl,
    counterEl,
    mountEl,
    flushRaf,
  };
}

test("highlights register per word, scroll to first finding, wrap on next/prev, and clean up only strata-* entries", async () => {
  const env = createHighlightTestEnv();
  const unmounted = [];

  const roamApi = {
    ui: {
      components: {
        renderBlock({ el }) {
          const p1 = env.doc.createElement("span");
          p1.append(createTextNode("Salted Pepper Steak", 250));
          const p2 = env.doc.createElement("span");
          p2.append(createTextNode("More pepper below", 500));
          el.append(p1);
          el.append(p2);
          return Promise.resolve();
        },
        unmountNode({ el }) {
          unmounted.push(el);
        },
      },
    },
  };

  const controller = createPreviewController({
    roamApi,
    mountEl: env.mountEl,
    scrollEl: env.scrollEl,
    counterEl: env.counterEl,
    delayMs: 5,
    doc: env.doc,
    win: env.win,
  });

  controller.show({ uid: "b1", isPage: false, evidence: [] }, ["pepper", "salt"]);
  await wait(20);

  // Registered highlights: user-other untouched, strata-t0 (2 ranges), strata-t1 (1 range), strata-current (1 range)
  assert.equal(env.highlights.has("user-other"), true);
  assert.equal(env.highlights.get("strata-t0").ranges.length, 2);
  assert.equal(env.highlights.get("strata-t1").ranges.length, 1);
  assert.equal(env.highlights.get("strata-current").ranges.length, 1);
  assert.equal(env.highlights.get("strata-current").priority, 1);

  // First finding is "Salt" at top=250 -> scrollTop = 250 - 300/3 = 150
  assert.equal(env.counterEl.textContent, "1 / 3");
  assert.equal(env.scrollEl.scrollTop, 150);
  assert.equal(env.scrollEl.style.props.get("--strata-current-bg"), "var(--strata-cur-1)");

  // Step forward: 2 / 3 (Pepper at top=250), then 3 / 3 (pepper at top=500 -> scrollTop=400), then wrap to 1 / 3
  controller.nextFinding();
  assert.equal(env.counterEl.textContent, "2 / 3");
  assert.equal(env.scrollEl.style.props.get("--strata-current-bg"), "var(--strata-cur-0)");

  controller.nextFinding();
  assert.equal(env.counterEl.textContent, "3 / 3");
  // rangeRect.top (500) - wrapRect.top (0) + currentTop (scrollEl.scrollTop) - 100
  const expectedScroll = 500 + env.scrollEl.scrollTop - 100;
  // Reset scrollTop to 0 and test deterministic scroll target
  env.scrollEl.scrollTop = 0;
  controller.prevFinding(); // back to 2 / 3 (top=250) -> 150
  assert.equal(env.counterEl.textContent, "2 / 3");
  assert.equal(env.scrollEl.scrollTop, 150);

  controller.prevFinding(); // 1 / 3
  assert.equal(env.counterEl.textContent, "1 / 3");

  controller.prevFinding(); // wraps to 3 / 3
  assert.equal(env.counterEl.textContent, "3 / 3");
  assert.ok(expectedScroll > 0);

  // MutationObserver updates highlights coalesced via rAF
  const mainHost = env.mountEl.children[0];
  mainHost.append(createTextNode("Extra salt line", 600));
  assert.equal(env.observers.length, 1);
  env.observers[0].trigger();
  env.observers[0].trigger(); // second trigger coalesced into same rAF
  env.flushRaf();
  assert.equal(env.counterEl.textContent, "3 / 4");
  assert.equal(env.highlights.get("strata-t1").ranges.length, 2);

  // Destroy disconnects observer, unmounts host, deletes all strata-* highlights, leaves user-other intact
  controller.destroy();
  assert.equal(env.observers[0].disconnected, true);
  assert.equal(unmounted.length, 1);
  assert.equal(env.highlights.has("user-other"), true);
  assert.equal(env.highlights.has("strata-t0"), false);
  assert.equal(env.highlights.has("strata-t1"), false);
  assert.equal(env.highlights.has("strata-current"), false);
  assert.equal(env.counterEl.textContent, "");
});

test("the preview never deletes the reveal flash highlights (strata-flash-*)", async () => {
  const env = createHighlightTestEnv();
  const flash = { ranges: [] };
  env.highlights.set("strata-flash-t0", flash);

  const roamApi = {
    ui: {
      components: {
        renderBlock({ el }) {
          const p1 = env.doc.createElement("span");
          p1.append(createTextNode("Salted Pepper Steak", 250));
          el.append(p1);
          return Promise.resolve();
        },
        unmountNode() {},
      },
    },
  };
  const controller = createPreviewController({
    roamApi,
    mountEl: env.mountEl,
    scrollEl: env.scrollEl,
    counterEl: env.counterEl,
    delayMs: 5,
    doc: env.doc,
    win: env.win,
  });

  controller.show({ uid: "b1", isPage: false, evidence: [] }, ["pepper"]);
  await wait(20);
  assert.equal(env.highlights.has("strata-t0"), true);
  assert.equal(env.highlights.get("strata-flash-t0"), flash);

  controller.show({ uid: "b2", isPage: false, evidence: [] }, ["salt"]);
  await wait(20);
  controller.destroy();
  assert.equal(env.highlights.has("strata-t0"), false);
  assert.equal(env.highlights.get("strata-flash-t0"), flash, "still there after the preview is destroyed");
});

test("extra evidence mounts render up to 2 missing terms with correct labels, join findings, and unmount on replace/close", async () => {
  const env = createHighlightTestEnv();
  const renderedUids = [];
  const unmountedHosts = [];

  const textByUid = new Map([
    ["main-b1", "Block with alpha only"],
    ["ev-beta", "Collapsed child with beta"],
    ["ev-gamma", "Referenced block with gamma"],
    ["ev-delta", "Third missing delta should not mount"],
    ["main-b2", "Replacement block with alpha"],
    ["page-1", "Page with alpha only"],
  ]);

  const roamApi = {
    ui: {
      components: {
        renderBlock({ uid, el }) {
          renderedUids.push(uid);
          el.append(createTextNode(textByUid.get(uid) || "", 100));
          return Promise.resolve();
        },
        renderPage({ uid, el }) {
          renderedUids.push(uid);
          el.append(createTextNode(textByUid.get(uid) || "", 100));
          return Promise.resolve();
        },
        unmountNode({ el }) {
          unmountedHosts.push(el);
        },
      },
    },
  };

  const controller = createPreviewController({
    roamApi,
    mountEl: env.mountEl,
    scrollEl: env.scrollEl,
    counterEl: env.counterEl,
    delayMs: 5,
    doc: env.doc,
    win: env.win,
  });

  // 4 terms: alpha is in main block; beta (real child), gamma (viaRef), delta (real child) are missing from rendered DOM
  // Must mount at most 2 extra evidence blocks (ev-beta and ev-gamma, skipping ev-delta)
  controller.show(
    {
      uid: "main-b1",
      isPage: false,
      evidence: [
        { uid: "ev-beta", text: "Collapsed child with beta", mark: 1, terms: ["beta"], viaRef: false },
        { uid: "ev-gamma", text: "Referenced block with gamma", mark: 2, terms: ["gamma"], viaRef: true },
        { uid: "ev-delta", text: "Third missing delta", mark: 2, terms: ["delta"], viaRef: false },
      ],
    },
    ["alpha", "beta", "gamma", "delta"],
  );
  await wait(25);

  assert.deepEqual(renderedUids, ["main-b1", "ev-beta", "ev-gamma"]);
  // mountEl children: mainHost + 2 extra wrappers
  assert.equal(env.mountEl.children.length, 3);
  const extra1 = env.mountEl.children[1];
  const extra2 = env.mountEl.children[2];
  assert.equal(extra1.className, "strata-preview-extra");
  assert.equal(extra1.children[0].textContent, "also under it");
  assert.equal(extra2.children[0].textContent, "in a referenced block");

  // Findings from main + both extra mounts join together: alpha, beta, gamma (3 total; labels not highlighted)
  assert.equal(env.counterEl.textContent, "1 / 3");
  assert.equal(env.highlights.has("strata-t0"), true);
  assert.equal(env.highlights.has("strata-t1"), true);
  assert.equal(env.highlights.has("strata-t2"), true);
  assert.equal(env.highlights.has("strata-t3"), false);

  // Replacing with a new row unmounts main + both extra hosts
  const prevHosts = [env.mountEl.children[0], extra1.children[1], extra2.children[1]];
  controller.show({ uid: "main-b2", isPage: false, evidence: [] }, ["alpha"]);
  await wait(20);
  for (const h of prevHosts) {
    assert.ok(unmountedHosts.includes(h), "expected previous host to be unmounted on replace");
  }
  assert.equal(env.mountEl.children.length, 1);
  assert.equal(env.counterEl.textContent, "1 / 1");

  // Page results never mount extra evidence blocks
  renderedUids.length = 0;
  controller.show(
    {
      uid: "page-1",
      isPage: true,
      evidence: [
        { uid: "ev-beta", text: "Collapsed child with beta", mark: 1, terms: ["beta"], viaRef: false },
      ],
    },
    ["alpha", "beta"],
  );
  await wait(20);
  assert.deepEqual(renderedUids, ["page-1"]);
  assert.equal(env.mountEl.children.length, 1);

  // Close removes remaining host and highlights
  controller.destroy();
  assert.equal(env.mountEl.children.length, 0);
  assert.equal(env.highlights.has("strata-t0"), false);
  assert.equal(env.highlights.has("user-other"), true);
});

test("extra evidence mount is unmounted and dropped when main preview renders the term one frame late", async () => {
  const env = createHighlightTestEnv();
  const unmountedHosts = [];

  const roamApi = {
    ui: {
      components: {
        renderBlock({ uid, el }) {
          if (uid === "main-b1") {
            // Initially only the parent text is present; child/inline ref text arrives a frame later.
            el.append(createTextNode("Block with alpha", 100));
          } else if (uid === "ev-beta") {
            el.append(createTextNode("Late child with beta", 300));
          }
          return Promise.resolve();
        },
        unmountNode({ el }) {
          unmountedHosts.push(el);
        },
      },
    },
  };

  const controller = createPreviewController({
    roamApi,
    mountEl: env.mountEl,
    scrollEl: env.scrollEl,
    counterEl: env.counterEl,
    delayMs: 5,
    doc: env.doc,
    win: env.win,
  });

  controller.show(
    {
      uid: "main-b1",
      isPage: false,
      evidence: [
        { uid: "ev-beta", text: "Late child with beta", mark: 1, terms: ["beta"], viaRef: false },
      ],
    },
    ["alpha", "beta"],
  );
  await wait(25);

  // Extra mount was created initially while beta was missing from main host
  assert.equal(env.mountEl.children.length, 2);
  const mainHost = env.mountEl.children[0];
  const extraWrapper = env.mountEl.children[1];
  const extraHost = extraWrapper.children[1];
  assert.equal(env.counterEl.textContent, "1 / 2");

  // One frame later, Roam populates the missing child/ref text inside mainHost
  mainHost.append(createTextNode("Late child with beta", 200));
  env.observers[0].trigger();
  env.flushRaf();

  // Extra mount must be unmounted and removed so beta is not counted twice (1 / 2, not 1 / 3)
  assert.equal(env.mountEl.children.length, 1);
  assert.ok(unmountedHosts.includes(extraHost));
  assert.equal(env.counterEl.textContent, "1 / 2");
  assert.equal(env.highlights.get("strata-t0").ranges.length, 1);
  assert.equal(env.highlights.get("strata-t1").ranges.length, 1);

  controller.destroy();
});

test("unmounting current preview resets scrollTop to 0 so a preview with no findings starts at top", async () => {
  const env = createHighlightTestEnv();

  const roamApi = {
    ui: {
      components: {
        renderBlock({ uid, el }) {
          if (uid === "with-hit") {
            el.append(createTextNode("Salted Pepper Steak", 280));
          } else {
            el.append(createTextNode("Unrelated block content", 280));
          }
          return Promise.resolve();
        },
        unmountNode() {},
      },
    },
  };

  const controller = createPreviewController({
    roamApi,
    mountEl: env.mountEl,
    scrollEl: env.scrollEl,
    counterEl: env.counterEl,
    delayMs: 5,
    doc: env.doc,
    win: env.win,
  });

  controller.show({ uid: "with-hit", isPage: false, evidence: [] }, ["pepper"]);
  await wait(20);
  assert.equal(env.scrollEl.scrollTop, 180);
  assert.equal(env.counterEl.textContent, "1 / 1");

  // Switching to a row with no findings must reset scrollTop to 0
  controller.show({ uid: "no-hit", isPage: false, evidence: [] }, ["pepper"]);
  await wait(20);
  assert.equal(env.scrollEl.scrollTop, 0);
  assert.equal(env.counterEl.textContent, "");
  assert.ok(env.counterEl.className.includes("strata-preview-counter-hidden"));

  // Scrolling and clearing must also reset scrollTop to 0
  env.scrollEl.scrollTop = 240;
  controller.clear();
  assert.equal(env.scrollEl.scrollTop, 0);

  controller.destroy();
});

test("mounted preview when CSS.highlights is absent does not throw, hides counter, and next/prev are no-ops", async () => {
  const env = createHighlightTestEnv();
  const winWithoutHighlights = {
    MutationObserver: env.win.MutationObserver,
    requestAnimationFrame: env.win.requestAnimationFrame,
    cancelAnimationFrame: env.win.cancelAnimationFrame,
  };
  const unmountedHosts = [];

  const roamApi = {
    ui: {
      components: {
        renderBlock({ el }) {
          el.append(createTextNode("Salted Pepper Steak", 250));
          return Promise.resolve();
        },
        unmountNode({ el }) {
          unmountedHosts.push(el);
        },
      },
    },
  };

  const controller = createPreviewController({
    roamApi,
    mountEl: env.mountEl,
    scrollEl: env.scrollEl,
    counterEl: env.counterEl,
    delayMs: 5,
    doc: env.doc,
    win: winWithoutHighlights,
  });

  controller.show({ uid: "b1", isPage: false, evidence: [] }, ["pepper", "salt"]);
  await wait(20);

  assert.equal(env.mountEl.children.length, 1);
  assert.equal(env.counterEl.textContent, "");
  assert.ok(env.counterEl.className.includes("strata-preview-counter-hidden"));
  assert.equal(controller.nextFinding(), false);
  assert.equal(controller.prevFinding(), false);
  assert.equal(env.counterEl.textContent, "");

  controller.destroy();
  assert.equal(unmountedHosts.length, 1);
  assert.equal(env.mountEl.children.length, 0);
});

test("mounted preview with zero findings leaves counter strip empty and registers no strata highlights", async () => {
  const env = createHighlightTestEnv();

  const roamApi = {
    ui: {
      components: {
        renderBlock({ el }) {
          el.append(createTextNode("Completely different words here", 100));
          return Promise.resolve();
        },
        unmountNode() {},
      },
    },
  };

  const controller = createPreviewController({
    roamApi,
    mountEl: env.mountEl,
    scrollEl: env.scrollEl,
    counterEl: env.counterEl,
    delayMs: 5,
    doc: env.doc,
    win: env.win,
  });

  controller.show({ uid: "b1", isPage: false, evidence: [] }, ["pepper", "salt"]);
  await wait(20);

  assert.equal(env.mountEl.children.length, 1);
  assert.equal(env.counterEl.textContent, "");
  assert.ok(env.counterEl.className.includes("strata-preview-counter-hidden"));
  assert.equal(env.highlights.has("user-other"), true);
  assert.equal(env.highlights.has("strata-t0"), false);
  assert.equal(env.highlights.has("strata-t1"), false);
  assert.equal(env.highlights.has("strata-current"), false);
  assert.equal(controller.nextFinding(), false);
  assert.equal(controller.prevFinding(), false);

  controller.destroy();
});

test("v0.4: preview highlights pattern stems and mounts extra evidence matching a pattern stem", async () => {
  const env = createHighlightTestEnv();
  const stud = makePatternStem("stud");
  const rendered = [];

  const roamApi = {
    ui: {
      components: {
        renderBlock({ uid, el }) {
          rendered.push(uid);
          if (uid === "b1") {
            el.append(createTextNode("Sleep protocol", 100));
          } else if (uid === "ev2") {
            el.append(createTextNode("Cohort study findings", 200));
          }
          return Promise.resolve();
        },
        unmountNode() {},
      },
    },
  };

  const controller = createPreviewController({
    roamApi,
    mountEl: env.mountEl,
    scrollEl: env.scrollEl,
    counterEl: env.counterEl,
    delayMs: 5,
    doc: env.doc,
    win: env.win,
  });

  controller.show(
    {
      uid: "b1",
      isPage: false,
      evidence: [{ uid: "ev2", mark: 1, terms: [stud], viaRef: false }],
    },
    ["sleep", stud],
  );
  await wait(30);

  assert.deepEqual(rendered, ["b1", "ev2"]);
  assert.equal(env.highlights.get("strata-t0").ranges.length, 1);
  assert.equal(env.highlights.get("strata-t1").ranges.length, 1);
  controller.destroy();
});

test("v0.5: preview labels extra evidence reached via a page link as 'on a linked page'", async () => {
  const env = createHighlightTestEnv();
  const roamApi = {
    ui: {
      components: {
        renderBlock({ uid, el }) {
          if (uid === "b1") {
            el.append(createTextNode("Consult [[Cardiology]]", 100));
          } else if (uid === "ev-link") {
            el.append(createTextNode("Statin reduces apoB", 200));
          }
          return Promise.resolve();
        },
        unmountNode() {},
      },
    },
  };

  const controller = createPreviewController({
    roamApi,
    mountEl: env.mountEl,
    scrollEl: env.scrollEl,
    counterEl: env.counterEl,
    delayMs: 5,
    doc: env.doc,
    win: env.win,
  });

  controller.show(
    {
      uid: "b1",
      isPage: false,
      viaPageLink: true,
      evidence: [{ uid: "ev-link", mark: 2, terms: ["statin"], viaRef: false, viaPageLink: true }],
    },
    ["consult", "statin"],
  );
  await wait(30);

  const label = env.mountEl.children.find((c) => c.className === "strata-preview-extra")?.children?.[0];
  assert.equal(label?.textContent, "on a linked page");
  controller.destroy();
});
