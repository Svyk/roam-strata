import assert from "node:assert/strict";
import test from "node:test";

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
