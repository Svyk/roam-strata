import { termKey } from "./query.js";
import { findTextMatches } from "./view.js";

export const PREVIEW_DELAY_MS = 150;
export const MAX_EXTRA_MOUNTS = 2;

// The reveal flash (strata-flash-*) belongs to the reveal controller.
const PREVIEW_HIGHLIGHT_NAME = /^strata-(?:t\d+|current)$/;

function clearChildren(el) {
  if (!el) return;
  if (typeof el.replaceChildren === "function") {
    el.replaceChildren();
    return;
  }
  while (el.firstChild) el.firstChild.remove();
}

function appendChild(parent, child) {
  if (typeof parent.append === "function") {
    parent.append(child);
  } else if (typeof parent.appendChild === "function") {
    parent.appendChild(child);
  }
}

function collectTextNodes(root, out = []) {
  if (!root) return out;
  if (root.nodeType === 3) {
    const text = typeof root.data === "string" ? root.data : String(root.textContent ?? "");
    if (text.length > 0) out.push(root);
    return out;
  }
  const kids = root.childNodes || root.children;
  if (!kids) return out;
  for (let i = 0; i < kids.length; i += 1) {
    collectTextNodes(kids[i], out);
  }
  return out;
}

function getNodeText(node) {
  return typeof node.data === "string" ? node.data : String(node.textContent ?? "");
}

function buildMatchedTermKeys(matches, terms) {
  const keys = new Set();
  for (let i = 0; i < matches.length; i += 1) {
    const key = termKey(terms[matches[i].term]);
    if (key) keys.add(key);
  }
  return keys;
}

function isTermPresentIn(term, texts, matchedKeys) {
  const key = termKey(term);
  if (!key) return true;
  if (matchedKeys.has(key)) return true;
  return findTextMatches(texts, [term], 1).length > 0;
}

function scrollRangeIntoView(scrollEl, range) {
  if (!scrollEl || !range) return;
  if (typeof range.getBoundingClientRect !== "function") return;
  if (typeof scrollEl.getBoundingClientRect !== "function") return;
  const rangeRect = range.getBoundingClientRect();
  const wrapRect = scrollEl.getBoundingClientRect();
  if (!rangeRect || !wrapRect) return;
  const currentTop = Number(scrollEl.scrollTop) || 0;
  const viewHeight = Number(scrollEl.clientHeight) || Number(wrapRect.height) || 0;
  const rangeOffset = rangeRect.top - wrapRect.top + currentTop;
  scrollEl.scrollTop = Math.max(0, Math.round(rangeOffset - viewHeight / 3));
}

export function createPreviewController({
  roamApi,
  mountEl,
  scrollEl = null,
  counterEl = null,
  previewEl = null,
  delayMs = PREVIEW_DELAY_MS,
  doc = null,
  win = null,
}) {
  let timerId = null;
  let mountedUid = null;
  let mountedTermsKey = "";
  let mountedHost = null;
  let mountedResult = null;
  let mountedTerms = [];
  let mainRenderSettled = false;
  let didInitialScroll = false;
  let extraHosts = [];
  let mountedExtraUids = new Set();
  let pendingUid = null;
  let pendingTermsKey = "";
  let generation = 0;
  let destroyed = false;

  let observer = null;
  let rafId = null;
  let rafUsesTimeout = false;
  let findings = [];
  let currentIndex = -1;

  if (mountEl) {
    mountEl.inert = true;
    mountEl.setAttribute?.("inert", "");
  }

  function resolveDoc() {
    return doc || mountEl?.ownerDocument || globalThis.document || null;
  }

  function resolveWin() {
    return win || globalThis.window || globalThis;
  }

  function getHighlightsRegistry() {
    const w = resolveWin();
    const cssObj = w?.CSS ?? globalThis.CSS;
    return cssObj?.highlights ?? null;
  }

  function getHighlightCtor() {
    const w = resolveWin();
    const ctor = w?.Highlight ?? globalThis.Highlight;
    return typeof ctor === "function" ? ctor : null;
  }

  function createElement(tag) {
    const ownerDoc = resolveDoc();
    if (!ownerDoc || typeof ownerDoc.createElement !== "function") return null;
    return ownerDoc.createElement(tag);
  }

  function updateCounter() {
    if (!counterEl) return;
    if (findings.length === 0 || currentIndex < 0) {
      counterEl.textContent = "";
      counterEl.className = "strata-preview-counter strata-preview-counter-hidden";
      return;
    }
    counterEl.className = "strata-preview-counter";
    counterEl.textContent = `${currentIndex + 1} / ${findings.length}`;
  }

  function deleteStrataHighlights() {
    const highlights = getHighlightsRegistry();
    if (!highlights || typeof highlights.keys !== "function" || typeof highlights.delete !== "function") {
      return;
    }
    const toDelete = [];
    for (const name of highlights.keys()) {
      if (typeof name === "string" && PREVIEW_HIGHLIGHT_NAME.test(name)) {
        toDelete.push(name);
      }
    }
    for (const name of toDelete) {
      highlights.delete(name);
    }
  }

  function clearHighlights() {
    findings = [];
    currentIndex = -1;
    updateCounter();
    deleteStrataHighlights();
  }

  function cancelScheduledRefresh() {
    if (rafId === null) return;
    const id = rafId;
    rafId = null;
    if (rafUsesTimeout) {
      globalThis.clearTimeout(id);
    } else {
      const w = resolveWin();
      const cancelFn = w?.cancelAnimationFrame ?? globalThis.cancelAnimationFrame;
      if (typeof cancelFn === "function") cancelFn.call(w, id);
    }
  }

  function disconnectObserver() {
    if (!observer) return;
    try {
      observer.disconnect();
    } catch {
      // Ignore observer disconnect errors during teardown.
    }
    observer = null;
  }

  function unmountHost(host) {
    if (!host) return;
    try {
      const res = roamApi?.ui?.components?.unmountNode?.({ el: host });
      if (res && typeof res.catch === "function") res.catch(() => {});
    } catch {
      // Ignore host unmount failures during teardown.
    }
    try {
      host.remove?.();
    } catch {
      // Ignore detach errors during teardown.
    }
  }

  function unmountCurrent() {
    cancelScheduledRefresh();
    disconnectObserver();
    clearHighlights();

    const host = mountedHost;
    mountedHost = null;
    mountedUid = null;
    mountedTermsKey = "";
    mountedResult = null;
    mountedTerms = [];
    mainRenderSettled = false;
    didInitialScroll = false;

    const extras = extraHosts;
    extraHosts = [];
    mountedExtraUids = new Set();

    if (host) unmountHost(host);
    for (const entry of extras) {
      entry.dropped = true;
      unmountHost(entry.host);
      try {
        entry.wrapper?.remove?.();
      } catch {
        // Ignore detach errors during teardown.
      }
    }
    clearChildren(mountEl);
    if (scrollEl) {
      scrollEl.scrollTop = 0;
    }
  }

  function cancelTimer() {
    if (timerId !== null) {
      globalThis.clearTimeout(timerId);
      timerId = null;
    }
    pendingUid = null;
    pendingTermsKey = "";
  }

  function applyCurrentHighlight({ scroll }) {
    const highlights = getHighlightsRegistry();
    const HighlightCtor = getHighlightCtor();
    if (!highlights || !HighlightCtor || currentIndex < 0 || currentIndex >= findings.length) {
      highlights?.delete?.("strata-current");
      updateCounter();
      return;
    }

    const active = findings[currentIndex];
    const currentHl = new HighlightCtor(active.range);
    try {
      currentHl.priority = 1;
    } catch {
      // Stub Highlight may not support priority assignment.
    }
    highlights.set("strata-current", currentHl);
    const highlightTarget = previewEl || scrollEl;
    highlightTarget?.style?.setProperty?.("--strata-current-bg", `var(--strata-cur-${active.term % 8})`);
    updateCounter();
    if (scroll) {
      scrollRangeIntoView(scrollEl, active.range);
    }
  }

  function dropExtraEntry(entry) {
    entry.dropped = true;
    const idx = extraHosts.indexOf(entry);
    if (idx !== -1) extraHosts.splice(idx, 1);
    mountedExtraUids.delete(entry.uid);
    unmountHost(entry.host);
    try {
      entry.wrapper?.remove?.();
    } catch {
      // Ignore detach errors during teardown.
    }
  }

  function mountExtraEvidence(ev, myGen) {
    const components = roamApi?.ui?.components;
    if (!components || typeof components.renderBlock !== "function") return false;
    const wrapper = createElement("div");
    const label = createElement("div");
    const extraHost = createElement("div");
    if (!wrapper || !label || !extraHost) return false;

    wrapper.className = "strata-preview-extra";
    label.className = "strata-preview-extra-label";
    label.textContent = ev.viaPageLink ? "on a linked page" : (ev.viaRef ? "in a referenced block" : "also under it");
    extraHost.className = "strata-preview-extra-host";

    appendChild(wrapper, label);
    appendChild(wrapper, extraHost);
    appendChild(mountEl, wrapper);

    const entry = {
      uid: ev.uid,
      host: extraHost,
      wrapper,
      terms: Array.isArray(ev.terms) ? [...ev.terms] : [],
      dropped: false,
    };
    mountedExtraUids.add(ev.uid);
    extraHosts.push(entry);

    let syncSettled = false;
    try {
      const renderPromise = components.renderBlock({
        uid: ev.uid,
        el: extraHost,
        "open?": true,
        "zoom-path?": true,
      });
      if (renderPromise && typeof renderPromise.then === "function") {
        renderPromise.then(() => {
          if (destroyed || myGen !== generation || entry.dropped) {
            unmountHost(extraHost);
            wrapper.remove?.();
            return;
          }
          refreshHighlights(myGen, { checkExtras: false });
        }, () => {
          if (!entry.dropped) dropExtraEntry(entry);
        }).catch(() => {});
      } else {
        syncSettled = true;
      }
    } catch {
      if (!entry.dropped) dropExtraEntry(entry);
    }
    return syncSettled;
  }

  function maybeMountMissingEvidence(texts, matches, myGen) {
    if (!mountedResult || mountedResult.isPage) return false;
    if (mountedTerms.length === 0 || extraHosts.length >= MAX_EXTRA_MOUNTS) return false;
    const evidenceList = mountedResult.evidence;
    if (!Array.isArray(evidenceList) || evidenceList.length === 0) return false;

    const matchedTermIndices = new Set();
    for (let i = 0; i < matches.length; i += 1) {
      matchedTermIndices.add(matches[i].term);
    }

    let mountedSync = false;
    for (let i = 0; i < mountedTerms.length; i += 1) {
      if (extraHosts.length >= MAX_EXTRA_MOUNTS) break;
      if (matchedTermIndices.has(i)) continue;
      const term = mountedTerms[i];
      const key = termKey(term);
      if (!key) continue;
      if (findTextMatches(texts, [term], 1).length > 0) continue;

      const ev = evidenceList.find(
        (item) => (
          item?.uid
          && item.uid !== mountedResult.uid
          && !mountedExtraUids.has(item.uid)
          && Array.isArray(item.terms)
          && item.terms.some((t) => termKey(t) === key)
        ),
      );
      if (!ev) continue;
      if (mountExtraEvidence(ev, myGen)) {
        mountedSync = true;
      }
    }
    return mountedSync;
  }

  function refreshHighlights(myGen, { checkExtras = false } = {}) {
    if (destroyed || myGen !== generation || !mountedHost) return;

    const mainNodes = [];
    collectTextNodes(mountedHost, mainNodes);
    const mainTexts = mainNodes.map(getNodeText);
    const mainMatches = findTextMatches(mainTexts, mountedTerms);

    if (extraHosts.length > 0) {
      const mainMatchedKeys = buildMatchedTermKeys(mainMatches, mountedTerms);
      for (let i = extraHosts.length - 1; i >= 0; i -= 1) {
        const entry = extraHosts[i];
        if (
          entry.terms.length > 0
          && entry.terms.every((term) => isTermPresentIn(term, mainTexts, mainMatchedKeys))
        ) {
          dropExtraEntry(entry);
        }
      }
    }

    const collectAll = () => {
      if (extraHosts.length === 0) {
        return { nodes: mainNodes, texts: mainTexts, matches: mainMatches };
      }
      const nodes = [...mainNodes];
      for (let i = 0; i < extraHosts.length; i += 1) {
        collectTextNodes(extraHosts[i].host, nodes);
      }
      const texts = nodes.map(getNodeText);
      const matches = findTextMatches(texts, mountedTerms);
      return { nodes, texts, matches };
    };

    let { nodes, texts, matches } = collectAll();

    if (checkExtras && maybeMountMissingEvidence(texts, matches, myGen)) {
      ({ nodes, texts, matches } = collectAll());
    }

    deleteStrataHighlights();

    const highlights = getHighlightsRegistry();
    const HighlightCtor = getHighlightCtor();
    const ownerDoc = resolveDoc();
    if (!highlights || !HighlightCtor || !ownerDoc || typeof ownerDoc.createRange !== "function") {
      findings = [];
      currentIndex = -1;
      updateCounter();
      return;
    }

    const rangesByTerm = new Map();
    const nextFindings = [];
    for (let i = 0; i < matches.length; i += 1) {
      const m = matches[i];
      const textNode = nodes[m.node];
      if (!textNode) continue;
      try {
        const range = ownerDoc.createRange();
        range.setStart(textNode, m.start);
        range.setEnd(textNode, m.end);
        const bucketIdx = m.term % 8;
        let list = rangesByTerm.get(bucketIdx);
        if (!list) {
          list = [];
          rangesByTerm.set(bucketIdx, list);
        }
        list.push(range);
        nextFindings.push({ range, term: m.term });
      } catch {
        // Skip ranges whose text node mutated mid-walk.
      }
    }

    for (const [termIdx, ranges] of rangesByTerm) {
      if (ranges.length > 0) {
        highlights.set(`strata-t${termIdx}`, new HighlightCtor(...ranges));
      }
    }

    findings = nextFindings;
    if (findings.length === 0) {
      currentIndex = -1;
      updateCounter();
      return;
    }

    if (!didInitialScroll) {
      didInitialScroll = true;
      currentIndex = 0;
      applyCurrentHighlight({ scroll: true });
    } else {
      currentIndex = Math.max(0, Math.min(findings.length - 1, currentIndex < 0 ? 0 : currentIndex));
      applyCurrentHighlight({ scroll: false });
    }
  }

  function scheduleRefresh(myGen) {
    if (destroyed || myGen !== generation || rafId !== null) return;
    const w = resolveWin();
    const rafFn = w?.requestAnimationFrame ?? globalThis.requestAnimationFrame;
    const run = () => {
      rafId = null;
      refreshHighlights(myGen, { checkExtras: mainRenderSettled });
    };
    if (typeof rafFn === "function") {
      rafUsesTimeout = false;
      rafId = rafFn.call(w, run);
    } else {
      rafUsesTimeout = true;
      rafId = globalThis.setTimeout(run, 0);
    }
  }

  function startObserver(myGen) {
    disconnectObserver();
    const w = resolveWin();
    const ObserverCtor = w?.MutationObserver ?? globalThis.MutationObserver;
    if (typeof ObserverCtor !== "function" || !mountEl) return;
    observer = new ObserverCtor(() => {
      scheduleRefresh(myGen);
    });
    observer.observe(mountEl, { childList: true, subtree: true, characterData: true });
  }

  function clear() {
    generation += 1;
    cancelTimer();
    unmountCurrent();
  }

  function show(result, terms = []) {
    if (destroyed || !mountEl) return;
    if (!result || !result.uid) {
      clear();
      return;
    }

    const nextTerms = Array.isArray(terms) ? [...terms] : [];
    const nextTermsKey = nextTerms.map(termKey).join("\0");

    if (result.uid === mountedUid && nextTermsKey === mountedTermsKey && timerId === null) return;
    if (result.uid === pendingUid && nextTermsKey === pendingTermsKey) return;

    cancelTimer();
    pendingUid = result.uid;
    pendingTermsKey = nextTermsKey;
    const myGen = ++generation;

    timerId = globalThis.setTimeout(() => {
      timerId = null;
      pendingUid = null;
      pendingTermsKey = "";
      if (destroyed || myGen !== generation) return;

      unmountCurrent();

      const components = roamApi?.ui?.components;
      if (!components) return;

      const host = createElement("div");
      if (!host) return;
      appendChild(mountEl, host);

      mountedUid = result.uid;
      mountedTermsKey = nextTermsKey;
      mountedHost = host;
      mountedResult = result;
      mountedTerms = nextTerms;
      mainRenderSettled = false;
      didInitialScroll = false;

      startObserver(myGen);

      try {
        const renderPromise = result.isPage
          ? components.renderPage({ uid: result.uid, el: host, "hide-mentions?": true })
          : components.renderBlock({
            uid: result.uid,
            el: host,
            "open?": true,
            "zoom-path?": true,
          });
        if (renderPromise && typeof renderPromise.then === "function") {
          renderPromise.then(() => {
            if (destroyed || myGen !== generation) {
              if (mountedHost === host) {
                unmountCurrent();
              } else {
                unmountHost(host);
              }
              return;
            }
            mainRenderSettled = true;
            refreshHighlights(myGen, { checkExtras: true });
          }, () => {
            if (mountedHost === host) {
              unmountCurrent();
            } else {
              unmountHost(host);
            }
          }).catch(() => {});
        } else {
          mainRenderSettled = true;
          refreshHighlights(myGen, { checkExtras: true });
        }
      } catch {
        if (mountedHost === host) {
          unmountCurrent();
        } else {
          unmountHost(host);
        }
      }
    }, delayMs);
  }

  function stepFinding(delta) {
    if (destroyed || findings.length === 0) return false;
    didInitialScroll = true;
    currentIndex = (currentIndex + delta + findings.length) % findings.length;
    applyCurrentHighlight({ scroll: true });
    return true;
  }

  function nextFinding() {
    return stepFinding(1);
  }

  function prevFinding() {
    return stepFinding(-1);
  }

  function destroy() {
    destroyed = true;
    clear();
  }

  return { show, clear, nextFinding, prevFinding, destroy };
}
