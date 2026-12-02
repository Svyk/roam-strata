import assert from "node:assert/strict";
import test from "node:test";

import { makePatternStem } from "../src/query.js";
import { createRevealController, FLASH_MS, REVEAL_WAIT_MS } from "../src/reveal.js";

function createNode(tag, classes = []) {
  const set = new Set(classes);
  const node = {
    tag,
    nodeType: 1,
    parent: null,
    children: [],
    classList: {
      add: (...names) => names.forEach((name) => set.add(name)),
      remove: (...names) => names.forEach((name) => set.delete(name)),
      contains: (name) => set.has(name),
    },
    append(...kids) {
      for (const kid of kids) {
        kid.parent = node;
        node.children.push(kid);
      }
      return node;
    },
    scrollIntoView() {
      node.scrolled = (node.scrolled || 0) + 1;
    },
    attrs: new Map(),
    setAttribute(name, value) {
      node.attrs.set(name, value);
    },
  };
  Object.defineProperty(node, "parentElement", { get: () => node.parent });
  return node;
}

function textNode(text) {
  return { nodeType: 3, data: text, textContent: text };
}

function blockWithText(uid, text, { children = [] } = {}) {
  const block = createNode("div", ["rm-block"]);
  block.attrs.set("data-block-uid", uid);
  const main = createNode("div", ["rm-block-main"]);
  main.append(textNode(text));
  block.append(main);
  if (children.length > 0) {
    const kids = createNode("div", ["rm-block-children"]);
    kids.append(...children);
    block.append(kids);
  }
  return block;
}

// An article whose querySelector understands only .rm-block[data-block-uid="x"].
function createArticle(blocks = []) {
  const article = createNode("div", ["roam-article"]);
  const all = new Map();
  const index = (block) => {
    all.set(block.attrs.get("data-block-uid"), block);
    const kids = block.children.find((child) => child.classList.contains("rm-block-children"));
    for (const child of kids?.children || []) index(child);
  };
  for (const block of blocks) {
    article.append(block);
    index(block);
  }
  article.addBlock = (block) => {
    article.append(block);
    index(block);
  };
  article.querySelector = (selector) => {
    const match = /data-block-uid="((?:[^"\\]|\\.)*)"/.exec(selector);
    return match ? all.get(match[1].replace(/\\(.)/g, "$1")) ?? null : null;
  };
  return article;
}

function createEnv({ article = createArticle(), withHighlights = true } = {}) {
  const timers = [];
  const highlights = new Map();
  class FakeHighlight {
    constructor(...ranges) {
      this.ranges = ranges;
    }
  }
  const observers = [];
  class FakeObserver {
    constructor(cb) {
      this.cb = cb;
      this.connected = false;
      observers.push(this);
    }
    observe() {
      this.connected = true;
    }
    disconnect() {
      this.connected = false;
    }
  }
  const body = createNode("body");
  const doc = {
    body,
    article,
    querySelector: (selector) => (selector === ".roam-article" ? doc.article : null),
    createRange: () => ({
      setStart(node, offset) {
        this.start = [node, offset];
      },
      setEnd(node, offset) {
        this.end = [node, offset];
      },
    }),
  };
  const win = {
    getComputedStyle: () => ({ overflowY: "visible" }),
    ...(withHighlights ? { CSS: { highlights }, Highlight: FakeHighlight } : {}),
  };
  const controller = createRevealController({
    doc,
    win,
    MutationObserverCtor: FakeObserver,
    setTimer: (fn, ms) => {
      const timer = { fn, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer) => {
      if (timer) timer.cleared = true;
    },
  });
  const fire = (ms) => {
    for (const timer of timers) {
      if (!timer.cleared && timer.ms === ms) {
        timer.cleared = true;
        timer.fn();
      }
    }
  };
  return { controller, doc, article, highlights, timers, observers, fire };
}

test("flash colors every term inside the evidence blocks and removes everything after 3 s", () => {
  const article = createArticle([
    blockWithText("res", "Project", { children: [blockWithText("ev1", "Call the dentist"), blockWithText("ev2", "Friday and dentist")] }),
  ]);
  const env = createEnv({ article });
  env.highlights.set("user-other", { ranges: [] });
  env.highlights.set("strata-t0", { ranges: [] });

  env.controller.start({ resultUid: "res", evidenceUids: ["ev1", "ev2"], terms: ["dentist", "friday"] });

  assert.equal(article.classList.contains("strata-flash-host"), true);
  assert.equal(env.highlights.get("strata-flash-t0").ranges.length, 2, "dentist in both blocks");
  assert.equal(env.highlights.get("strata-flash-t1").ranges.length, 1);
  assert.equal(env.highlights.has("strata-t0"), true, "preview highlights are left alone");
  assert.equal(env.controller.active, true);

  env.fire(FLASH_MS);
  assert.equal(article.classList.contains("strata-flash-host"), false);
  assert.equal(env.highlights.has("strata-flash-t0"), false);
  assert.equal(env.highlights.has("strata-flash-t1"), false);
  assert.equal(env.highlights.has("user-other"), true);
  assert.equal(env.highlights.has("strata-t0"), true);
  assert.equal(env.controller.active, false);
});

test("text in child blocks and embedded references is not flashed", () => {
  const embedded = createNode("div", ["rm-reference-main"]);
  embedded.append(textNode("dentist inside an embed"));
  const evidence = blockWithText("ev1", "dentist here", { children: [blockWithText("kid", "dentist in a child block")] });
  evidence.children[0].append(embedded);
  const article = createArticle([
    blockWithText("res", "dentist parent", { children: [evidence, blockWithText("other", "dentist elsewhere")] }),
  ]);
  const env = createEnv({ article });

  env.controller.start({ resultUid: "res", evidenceUids: ["ev1"], terms: ["dentist"] });
  assert.equal(env.highlights.get("strata-flash-t0").ranges.length, 1, "only the evidence block's own text");
  assert.equal(env.highlights.get("strata-flash-t0").ranges[0].start[0].data, "dentist here");
});

test("it waits for the first evidence block with an observer, gives up after 1.5 s", () => {
  const article = createArticle([]);
  const env = createEnv({ article });
  env.controller.start({ resultUid: "res", evidenceUids: ["ev1"], terms: ["alpha"] });

  assert.equal(env.observers.length, 1);
  assert.equal(env.observers[0].connected, true);
  assert.equal(env.highlights.size, 0);
  assert.ok(env.timers.some((timer) => timer.ms === REVEAL_WAIT_MS && !timer.cleared));

  article.addBlock(blockWithText("ev1", "alpha beta"));
  env.observers[0].cb([]);
  assert.equal(env.highlights.get("strata-flash-t0").ranges.length, 1);
  assert.equal(env.observers[0].connected, false, "observer disconnects once found");
  assert.equal(article.classList.contains("strata-flash-host"), true);
  assert.equal(env.timers.find((timer) => timer.ms === REVEAL_WAIT_MS).cleared, true);

  const lost = createEnv({ article: createArticle([]) });
  lost.controller.start({ resultUid: "res", evidenceUids: ["nope"], terms: ["alpha"] });
  lost.fire(REVEAL_WAIT_MS);
  assert.equal(lost.observers[0].connected, false);
  assert.equal(lost.highlights.size, 0);
  assert.equal(lost.controller.active, false);
});

test("the next reveal, clear and a missing highlight registry clean up or skip quietly", () => {
  const article = createArticle([blockWithText("ev1", "alpha"), blockWithText("ev2", "beta")]);
  const env = createEnv({ article });
  env.controller.start({ resultUid: "ev1", evidenceUids: ["ev1"], terms: ["alpha", "beta"] });
  assert.equal(env.highlights.has("strata-flash-t0"), true);

  env.controller.start({ resultUid: "ev2", evidenceUids: ["ev2"], terms: ["alpha", "beta"] });
  assert.equal(env.highlights.has("strata-flash-t0"), false, "the earlier flash is gone");
  assert.equal(env.highlights.has("strata-flash-t1"), true);
  assert.equal(env.timers.filter((timer) => timer.ms === FLASH_MS && !timer.cleared).length, 1, "one live flash timer");

  env.controller.clear();
  assert.equal(env.highlights.size, 0);
  assert.equal(article.classList.contains("strata-flash-host"), false);

  const bare = createEnv({ article, withHighlights: false });
  bare.controller.start({ resultUid: "ev1", evidenceUids: ["ev1"], terms: ["alpha"] });
  assert.equal(bare.observers.length, 0);
  assert.equal(bare.article.classList.contains("strata-flash-host"), false);
});

test("a stale wait cannot flash after clear", () => {
  const article = createArticle([]);
  const env = createEnv({ article });
  env.controller.start({ resultUid: "res", evidenceUids: ["ev1"], terms: ["alpha"] });
  const observer = env.observers[0];
  env.controller.clear();
  assert.equal(observer.connected, false);
  article.addBlock(blockWithText("ev1", "alpha"));
  observer.cb([]);
  assert.equal(env.highlights.size, 0);
});

test("the first evidence block is scrolled to about a third from the top", () => {
  const article = createArticle([blockWithText("ev1", "alpha")]);
  const scroller = createNode("div");
  scroller.scrollTop = 100;
  scroller.scrollHeight = 5000;
  scroller.clientHeight = 900;
  scroller.getBoundingClientRect = () => ({ top: 50, height: 900 });
  scroller.append(article);
  const block = article.querySelector('.rm-block[data-block-uid="ev1"]');
  block.getBoundingClientRect = () => ({ top: 850 });

  const env = createEnv({ article });
  env.controller = createRevealController({
    doc: env.doc,
    win: {
      ...{ CSS: { highlights: env.highlights }, Highlight: class { constructor(...r) { this.ranges = r; } } },
      getComputedStyle: (node) => ({ overflowY: node === scroller ? "auto" : "visible" }),
    },
    MutationObserverCtor: class { observe() {} disconnect() {} },
    setTimer: () => 1,
    clearTimer: () => {},
  });
  env.controller.start({ resultUid: "ev1", evidenceUids: ["ev1"], terms: ["alpha"] });
  // 100 + (850 - 50) - 900 / 3 = 600
  assert.equal(scroller.scrollTop, 600);
});

test("the first uid that is on screen is the one waited for and scrolled to", () => {
  const article = createArticle([blockWithText("ev2", "alpha here")]);
  const block = article.querySelector('.rm-block[data-block-uid="ev2"]');
  const env = createEnv({ article });
  env.controller.start({ resultUid: "res", evidenceUids: ["res", "ev1", "ev2"], terms: ["alpha"] });
  assert.equal(env.observers.length, 0, "no wait: a later uid was already rendered");
  assert.equal(env.highlights.get("strata-flash-t0").ranges.length, 1);
  assert.equal(block.scrolled, 1, "scrolled to the rendered block");
});

test("v0.4: reveal flashes pattern stems in evidence blocks with the right color index", () => {
  const article = createArticle([
    blockWithText("ev1", "Clinical Study of sleep"),
    blockWithText("ev2", "Two studies on student habits"),
  ]);
  const env = createEnv({ article });
  const stud = makePatternStem("stud");

  env.controller.start({ resultUid: "res", evidenceUids: ["ev1", "ev2"], terms: ["sleep", stud] });
  assert.equal(env.highlights.get("strata-flash-t0").ranges.length, 1);
  assert.equal(env.highlights.get("strata-flash-t1").ranges.length, 2, "Study and studie match; student does not");
});
