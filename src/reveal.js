import { isPatternTerm } from "./query.js";
import { findTextMatches } from "./view.js";

export const REVEAL_WAIT_MS = 1500;
export const FLASH_MS = 3000;
export const FLASH_HOST_CLASS = "strata-flash-host";
const FLASH_PREFIX = "strata-flash-";
const SKIP_CLASSES = ["rm-reference-main", "rm-block-children"];

function blockSelector(uid) {
  const safe = String(uid).replace(/["\\]/g, "\\$&");
  return `.rm-block[data-block-uid="${safe}"]`;
}

function textOf(node) {
  return typeof node.data === "string" ? node.data : String(node.textContent ?? "");
}

// Text nodes of one block, leaving out embedded references and the child blocks.
function collectBlockText(root, out = []) {
  if (!root) return out;
  if (root.nodeType === 3) {
    if (textOf(root).length > 0) out.push(root);
    return out;
  }
  const kids = root.childNodes || root.children;
  if (!kids) return out;
  for (let i = 0; i < kids.length; i += 1) {
    const kid = kids[i];
    if (kid && kid.nodeType !== 3 && SKIP_CLASSES.some((name) => kid.classList?.contains?.(name))) continue;
    collectBlockText(kid, out);
  }
  return out;
}

function scrollableParent(el, win) {
  let node = el.parentElement || el.parent || null;
  while (node) {
    let overflowY = "";
    try {
      overflowY = win?.getComputedStyle?.(node)?.overflowY ?? "";
    } catch {
      overflowY = "";
    }
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node;
    node = node.parentElement || node.parent || null;
  }
  return null;
}

// About a third from the top of the scrolling container.
function scrollToThird(el, doc, win) {
  const container = scrollableParent(el, win);
  if (container && typeof el.getBoundingClientRect === "function" && typeof container.getBoundingClientRect === "function") {
    const elRect = el.getBoundingClientRect();
    const boxRect = container.getBoundingClientRect();
    const view = Number(container.clientHeight) || Number(boxRect.height) || 0;
    container.scrollTop = Math.max(0, Math.round((Number(container.scrollTop) || 0) + elRect.top - boxRect.top - view / 3));
    return;
  }
  el.scrollIntoView?.({ block: "center" });
}

export function createRevealController({
  doc = null,
  win = null,
  MutationObserverCtor = null,
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimer = (id) => globalThis.clearTimeout(id),
} = {}) {
  let generation = 0;
  let waitTimer = null;
  let flashTimer = null;
  let observer = null;
  let host = null;
  let setNames = [];

  const resolveDoc = () => doc || globalThis.document || null;
  const resolveWin = () => win || globalThis.window || null;
  const registry = () => {
    const w = resolveWin();
    return (w?.CSS ?? globalThis.CSS)?.highlights ?? null;
  };
  const highlightCtor = () => {
    const ctor = resolveWin()?.Highlight ?? globalThis.Highlight;
    return typeof ctor === "function" ? ctor : null;
  };

  function stopWaiting() {
    if (waitTimer !== null) {
      clearTimer(waitTimer);
      waitTimer = null;
    }
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  }

  function clearFlash() {
    if (flashTimer !== null) {
      clearTimer(flashTimer);
      flashTimer = null;
    }
    if (host) {
      host.classList?.remove?.(FLASH_HOST_CLASS);
      host = null;
    }
    const highlights = registry();
    if (highlights && typeof highlights.delete === "function") {
      for (const name of setNames) highlights.delete(name);
      if (typeof highlights.keys === "function") {
        for (const name of [...highlights.keys()]) {
          if (typeof name === "string" && name.startsWith(FLASH_PREFIX)) highlights.delete(name);
        }
      }
    }
    setNames = [];
  }

  function clear() {
    generation += 1;
    stopWaiting();
    clearFlash();
  }

  function flash(article, plan, firstEl) {
    const ownerDoc = resolveDoc();
    const highlights = registry();
    const Ctor = highlightCtor();
    if (!ownerDoc || !highlights || !Ctor || typeof ownerDoc.createRange !== "function") return;

    scrollToThird(firstEl, ownerDoc, resolveWin());

    const nodes = [];
    const seenUids = new Set();
    for (const uid of plan.evidenceUids) {
      if (seenUids.has(uid)) continue;
      seenUids.add(uid);
      const blockEl = article.querySelector(blockSelector(uid));
      if (blockEl) collectBlockText(blockEl, nodes);
    }
    const matches = findTextMatches(nodes.map(textOf), plan.terms);

    const rangesByColor = new Map();
    for (const match of matches) {
      const textNode = nodes[match.node];
      if (!textNode) continue;
      try {
        const range = ownerDoc.createRange();
        range.setStart(textNode, match.start);
        range.setEnd(textNode, match.end);
        const color = match.term % 8;
        if (!rangesByColor.has(color)) rangesByColor.set(color, []);
        rangesByColor.get(color).push(range);
      } catch {
        // The text node changed while Roam was rendering; skip that range.
      }
    }
    if (rangesByColor.size === 0) return;

    host = article;
    host.classList?.add?.(FLASH_HOST_CLASS);
    for (const [color, ranges] of rangesByColor) {
      const name = `${FLASH_PREFIX}t${color}`;
      highlights.set(name, new Ctor(...ranges));
      setNames.push(name);
    }
    const myGen = generation;
    flashTimer = setTimer(() => {
      flashTimer = null;
      if (myGen === generation) clearFlash();
    }, FLASH_MS);
  }

  // plan: { resultUid, evidenceUids, terms }. Waits up to REVEAL_WAIT_MS for the first
  // evidence block to render, scrolls it into view and flashes every term for 3 s.
  function start(plan) {
    clear();
    const ownerDoc = resolveDoc();
    const highlights = registry();
    if (!ownerDoc || !highlights || !highlightCtor()) return;
    const uids = (plan?.evidenceUids || []).filter((uid) => typeof uid === "string" && uid.length > 0);
    const terms = (plan?.terms || []).filter((term) => typeof term === "string" || isPatternTerm(term));
    if (uids.length === 0 || terms.length === 0) return;
    const normalized = { resultUid: plan.resultUid, evidenceUids: uids, terms };
    const myGen = generation;

    const attempt = () => {
      if (myGen !== generation) return true;
      const article = ownerDoc.querySelector(".roam-article");
      if (!article) return false;
      let firstEl = null;
      for (const uid of uids) {
        firstEl = article.querySelector(blockSelector(uid));
        if (firstEl) break;
      }
      if (!firstEl) return false;
      stopWaiting();
      flash(article, normalized, firstEl);
      return true;
    };

    if (attempt()) return;

    const Observer = MutationObserverCtor || resolveWin()?.MutationObserver || globalThis.MutationObserver;
    if (typeof Observer === "function") {
      const target = ownerDoc.querySelector(".roam-article") || ownerDoc.body;
      if (target) {
        observer = new Observer(() => {
          attempt();
        });
        observer.observe(target, { childList: true, subtree: true });
      }
    }
    waitTimer = setTimer(() => {
      waitTimer = null;
      if (myGen === generation) stopWaiting();
    }, REVEAL_WAIT_MS);
  }

  return {
    start,
    clear,
    get active() {
      return waitTimer !== null || flashTimer !== null;
    },
  };
}
