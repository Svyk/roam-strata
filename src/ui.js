import {
  frecencyKey,
  loadFrecency,
  recordOpen as recordFrecencyOpen,
  saveFrecency,
} from "./frecency.js";
import { createSearchLogger, logKey } from "./log.js";
import { createPreviewController } from "./preview.js";
import { applySuggestions } from "./query.js";
import {
  buildSavedRows,
  canPin,
  countNew,
  formatSavedMeta,
  loadPinned,
  loadRecent,
  markPinnedOpened,
  PINNED_MAX,
  pinSearch,
  recentKey,
  recordRecent,
  SEEN_MAX,
  savePinned,
  unpinSearch,
} from "./saved.js";
import { formatPoints, formatScoreDetail, formatScoreSummary, glyphMetrics } from "./score.js";
import { isWeakForMeaning } from "./search.js";
import { highlightSegments, snippetWindow, truncatePath } from "./view.js";

const DEBOUNCE_MS = 200;
const MEANING_DELAY_MS = 600;
const REFRESH_DELAY_MS = 450;
const FLASH_STATUS_MS = 1500;
const PAGE_JUMP = 8;
const MAX_EVIDENCE_LINES = 3;
const TOP_STRATA_LIMIT = 10;
const MEANING_INITIAL_LIMIT = 10;
const NEAR_FIRST_TOP_LIMIT = 5;
const MEANING_WEAK_INITIAL_LIMIT = 5;
const MEANING_K = 25;
const PLACEHOLDER = "Words in a block or in the blocks under it";
const HINT_TEXT = '"phrase"  ·  -exclude  ·  [[page]]  ·  in:[[page]]  ·  ↵ open  ·  ⇧↵ sidebar  ·  ⌥↵ copy ref  ·  ⌥↓ next match  ·  ⌥P pin';

function insertAfter(parent, node, refEl) {
  if (refEl && typeof refEl.after === "function") {
    refEl.after(node);
    return;
  }
  if (refEl && typeof parent.insertBefore === "function") {
    parent.insertBefore(node, refEl.nextSibling ?? null);
    return;
  }
  if (refEl && Array.isArray(parent.children)) {
    const idx = parent.children.indexOf(refEl);
    if (idx !== -1) {
      node.parent = parent;
      parent.children.splice(idx + 1, 0, node);
      return;
    }
  }
  parent.append(node);
}

function insertBeforeNode(parent, node, refEl) {
  if (refEl && typeof parent.insertBefore === "function") {
    parent.insertBefore(node, refEl);
    return;
  }
  if (refEl && Array.isArray(parent.children)) {
    const idx = parent.children.indexOf(refEl);
    if (idx !== -1) {
      node.parent = parent;
      parent.children.splice(idx, 0, node);
      return;
    }
  }
  parent.append(node);
}

function isTransparent(color) {
  return !color || color === "transparent" || color === "rgba(0, 0, 0, 0)";
}

function sampleHostColors(doc, win) {
  let bg = "";
  let fg = "";
  try {
    const bodyStyle = win.getComputedStyle(doc.body);
    bg = bodyStyle.backgroundColor;
    fg = bodyStyle.color;
    if (isTransparent(bg) && doc.documentElement) {
      bg = win.getComputedStyle(doc.documentElement).backgroundColor;
    }
  } catch {
    // Fall back to readable defaults if computed style is unavailable.
  }
  return {
    bg: isTransparent(bg) ? "#ffffff" : bg,
    fg: isTransparent(fg) ? "#182026" : fg,
  };
}

function appendHighlighted(doc, container, text, terms) {
  const segments = highlightSegments(text, terms);
  for (const seg of segments) {
    if (seg.match) {
      const span = doc.createElement("span");
      span.className = `strata-mark strata-t${seg.term % 8}`;
      span.textContent = seg.text;
      container.append(span);
    } else {
      container.append(doc.createTextNode(seg.text));
    }
  }
}

async function copyText(doc, win, text, isClosed) {
  if (win?.navigator?.clipboard?.writeText) {
    try {
      await win.navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy execCommand copy.
    }
  }
  if (isClosed?.()) return false;
  let area = null;
  try {
    area = doc.createElement("textarea");
    area.value = text;
    area.className = "strata-clipboard";
    doc.body.append(area);
    area.select();
    return typeof doc.execCommand === "function" ? doc.execCommand("copy") : false;
  } catch {
    return false;
  } finally {
    area?.remove();
  }
}

function openTarget(roamApi, target, sidebar) {
  if (!roamApi?.ui || !target?.uid) return;
  if (sidebar) {
    const type = target.isPage ? "outline" : "block";
    Promise.resolve(
      roamApi.ui.rightSidebar?.addWindow?.({
        window: { type, "block-uid": target.uid },
      }),
    ).catch(() => {});
    return;
  }
  if (target.isPage) {
    Promise.resolve(
      roamApi.ui.mainWindow?.openPage?.({ page: { uid: target.uid } }),
    ).catch(() => {});
  } else {
    Promise.resolve(
      roamApi.ui.mainWindow?.openBlock?.({ block: { uid: target.uid } }),
    ).catch(() => {});
  }
}

export { applySuggestions };

export function createSearchWindow({
  doc = globalThis.document,
  win = globalThis.window,
  roamApi,
  searchSession,
  getSettings,
  onClose,
  storage = null,
  settingsApi = null,
  graphName = "",
  reveal = null,
  searchLogger = null,
  meaningDelayMs = MEANING_DELAY_MS,
}) {
  const settings = getSettings();
  const recentStorageKey = recentKey(graphName);
  const opensStorageKey = frecencyKey(graphName);
  const logger = searchLogger || createSearchLogger({
    storage,
    key: logKey(graphName),
    isEnabled: () => Boolean(getSettings().searchLog),
  });

  const dialog = doc.createElement("dialog");
  dialog.className = "strata-root";
  dialog.setAttribute("aria-label", "Strata search");

  const { bg, fg } = sampleHostColors(doc, win);
  dialog.style.setProperty("--strata-bg", bg);
  dialog.style.setProperty("--strata-fg", fg);

  const shell = doc.createElement("div");
  shell.className = "strata-shell";

  const header = doc.createElement("div");
  header.className = "strata-header";

  const input = doc.createElement("input");
  input.type = "search";
  input.className = "strata-input";
  input.placeholder = PLACEHOLDER;
  input.autocomplete = "off";
  input.spellcheck = false;

  const statusEl = doc.createElement("div");
  statusEl.className = "strata-hint";
  statusEl.textContent = HINT_TEXT;

  header.append(input, statusEl);

  const body = doc.createElement("div");
  body.className = settings.preview ? "strata-body" : "strata-body-no-preview";

  const listEl = doc.createElement("div");
  listEl.className = "strata-list";
  listEl.setAttribute("role", "listbox");

  const previewWrap = doc.createElement("div");
  previewWrap.className = settings.preview ? "strata-preview" : "strata-preview-hidden";

  const previewCounter = doc.createElement("div");
  previewCounter.className = "strata-preview-counter strata-preview-counter-hidden";

  const previewScroll = doc.createElement("div");
  previewScroll.className = "strata-preview-scroll";

  const previewMount = doc.createElement("div");
  previewMount.className = "strata-preview-mount";
  previewMount.inert = true;
  previewMount.setAttribute("inert", "");
  previewScroll.append(previewMount);
  previewWrap.append(previewCounter, previewScroll);

  body.append(listEl, previewWrap);
  shell.append(header, body);
  dialog.append(shell);

  const preview = settings.preview
    ? createPreviewController({
      roamApi,
      mountEl: previewMount,
      scrollEl: previewScroll,
      counterEl: previewCounter,
      previewEl: previewWrap,
      doc,
      win,
    })
    : null;

  let closed = false;
  let debounceTimer = null;
  let copyTimer = null;
  let inFlight = false;
  let searchRunId = 0;
  let loadingMore = false;
  let likelyResults = [];
  let likelyRowElements = [];
  let results = [];
  let rowElements = [];
  let groupResults = [];
  let groupRowElements = [];
  let firstGroupEl = null;
  let meaningAll = [];
  let meaningResults = [];
  let meaningRowElements = [];
  let meaningSectionEl = null;
  let meaningMoreRowEl = null;
  let isWeakSearch = false;
  let nearFirst = false;
  let selectableItems = [];
  let selectableByEl = new Map();
  let meaningTimer = null;
  let meaningToken = 0;
  let meaningOffNoted = false;
  let lastInputAt = 0;
  let emptyMessageEl = null;
  let activeTerms = [];
  let activeLevels = settings.levels ?? 4;
  let scoreDetailOpen = false;
  let scoreDetailEl = null;
  let scoreDetailRowEl = null;
  let hasMore = false;
  let loadMoreFn = null;
  let moreRowEl = null;
  let formsHeadingShown = false;
  let linksHeadingShown = false;
  let selectedIndex = -1;
  let statusState = { kind: "hint", text: HINT_TEXT };
  let mode = "results";
  let savedRows = [];
  let lastRendered = null;
  let pendingPinnedOpen = null;
  let suggestionItems = [];
  let autoApplied = null;
  let suppressAutoFix = false;
  let refreshTimer = null;
  let refreshToken = 0;
  let opening = false;

  function clearDebounce() {
    if (debounceTimer !== null) {
      globalThis.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  function clearCopyTimer() {
    if (copyTimer !== null) {
      globalThis.clearTimeout(copyTimer);
      copyTimer = null;
    }
  }

  function cancelRefresh() {
    if (refreshTimer !== null) {
      globalThis.clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    refreshToken += 1;
  }

  function cancelMeaning() {
    if (meaningTimer !== null) {
      globalThis.clearTimeout(meaningTimer);
      meaningTimer = null;
    }
    meaningToken += 1;
  }

  function clearMeaningState() {
    cancelMeaning();
    if (meaningSectionEl) {
      meaningSectionEl.remove();
      meaningSectionEl = null;
    }
    meaningAll = [];
    meaningResults = [];
    meaningRowElements = [];
    meaningMoreRowEl = null;
  }

  function renderStatus() {
    statusEl.replaceChildren();
    if (statusState.kind === "hint") {
      statusEl.className = "strata-hint";
      statusEl.textContent = statusState.text;
      return;
    }
    if (statusState.kind === "text") {
      statusEl.className = "strata-status";
      statusEl.textContent = statusState.text;
      return;
    }

    statusEl.className = "strata-status";
    statusEl.textContent = "";
    const {
      legend,
      exclude,
      scopes,
      windowLabel,
      hidden,
      ignored,
      total,
      formTotal,
      linkTotal,
      meaningTotal,
      meaningOff,
      closest,
      groupCount,
      suggestions,
      autoApplied: applied,
    } = statusState;

    let hasLead = false;
    if (applied && applied.items.length > 0) {
      hasLead = true;
      statusEl.append(doc.createTextNode("Showing results for "));
      for (let i = 0; i < applied.items.length; i += 1) {
        if (i > 0) statusEl.append(doc.createTextNode(" "));
        const item = applied.items[i];
        const span = doc.createElement("span");
        const colorIdx = typeof item.index === "number" && item.index >= 0 ? item.index : i;
        span.className = `strata-mark strata-t${colorIdx % 8}`;
        span.textContent = item.suggestion;
        statusEl.append(span);
      }
      statusEl.append(doc.createTextNode(" · "));
      const revert = doc.createElement("span");
      revert.className = "strata-revert";
      revert.setAttribute("title", "Shift+Tab or click to search as typed");
      const typedWords = applied.items.map((item) => item.term).join(" ");
      revert.textContent = `search "${typedWords}" as typed`;
      revert.addEventListener("click", (event) => {
        event.stopPropagation?.();
        revertAutoFix();
      });
      statusEl.append(revert);
    } else {
      for (let i = 0; i < legend.length; i += 1) {
        hasLead = true;
        if (i > 0) statusEl.append(doc.createTextNode(" "));
        const span = doc.createElement("span");
        span.className = `strata-mark strata-t${i % 8}`;
        span.textContent = legend[i];
        statusEl.append(span);
      }
    }

    const prefix = hasLead ? " · " : "";
    const exactTotal = total - formTotal - linkTotal;
    let countText = closest
      ? `${prefix}0 results · ${total} close`
      : `${prefix}${exactTotal} ${exactTotal === 1 ? "result" : "results"}`;
    if (!closest && formTotal > 0) countText += ` · ${formTotal} by word form`;
    if (!closest && linkTotal > 0) countText += ` · ${linkTotal} via page ${linkTotal === 1 ? "link" : "links"}`;
    if (!closest && groupCount > 0) countText += ` · ${groupCount} ${groupCount === 1 ? "group" : "groups"}`;
    if (meaningTotal > 0) countText += ` · ${meaningTotal} by meaning`;
    else if (meaningOff) countText += " · by meaning: off";
    statusEl.append(doc.createTextNode(countText));

    if (suggestions.length > 0) {
      const missing = suggestions.map((item) => (item.kind === "ref" ? `[[${item.term}]]` : `"${item.term}"`));
      const wanted = suggestions.map((item) => (item.kind === "ref" ? `[[${item.suggestion}]]` : item.suggestion));
      statusEl.append(doc.createTextNode(` · no ${missing.join(", ")} · `));
      const link = doc.createElement("span");
      link.className = "strata-suggest";
      link.setAttribute("title", "Tab or click to use");
      link.textContent = `did you mean ${wanted.join(", ")}?`;
      link.addEventListener("click", (event) => {
        event.stopPropagation?.();
        acceptSuggestions();
      });
      statusEl.append(link);
    }

    if (windowLabel) {
      statusEl.append(doc.createTextNode(` · ${windowLabel}`));
    }

    if (scopes.length > 0) {
      statusEl.append(doc.createTextNode(` · in ${scopes.map((title) => `[[${title}]]`).join(" ")}`));
    }

    if (exclude.length > 0) {
      statusEl.append(doc.createTextNode(` · ${exclude.join(" ")}`));
    }

    if (hidden.length > 0) {
      statusEl.append(doc.createTextNode(` · hidden: ${hidden.join(", ")}`));
    }

    if (ignored.length > 0) {
      statusEl.append(doc.createTextNode(` · ignored: ${ignored.join(", ")}`));
    }
  }

  function setStatus(text, isHint = false) {
    clearCopyTimer();
    statusState = { kind: isHint ? "hint" : "text", text };
    renderStatus();
  }

  function setQueryStatus({
    legend,
    exclude,
    scopes = [],
    windowLabel = "",
    hidden = [],
    ignored,
    total,
    formTotal = 0,
    linkTotal = 0,
    meaningTotal = 0,
    meaningOff = false,
    closest = false,
    groupCount = 0,
    autoApplied: applied = null,
  }) {
    clearCopyTimer();
    statusState = {
      kind: "query",
      legend: [...legend],
      exclude: [...exclude],
      scopes: [...scopes],
      windowLabel: String(windowLabel || ""),
      hidden: [...hidden],
      ignored: [...ignored],
      total,
      formTotal,
      linkTotal,
      meaningTotal,
      meaningOff: Boolean(meaningOff),
      closest: Boolean(closest),
      groupCount,
      autoApplied: applied,
      suggestions: [],
    };
    renderStatus();
  }

  function flashMessage(text) {
    clearCopyTimer();
    statusEl.className = "strata-status";
    statusEl.replaceChildren();
    statusEl.textContent = text;
    copyTimer = globalThis.setTimeout(() => {
      copyTimer = null;
      if (!closed) renderStatus();
    }, FLASH_STATUS_MS);
  }

  function noteOpen(uid) {
    if (!storage || typeof uid !== "string" || uid.length === 0) return;
    saveFrecency(storage, opensStorageKey, recordFrecencyOpen(loadFrecency(storage, opensStorageKey), uid, Date.now()));
  }

  function noteRecent() {
    if (!storage || !lastRendered) return;
    recordRecent(storage, recentStorageKey, {
      query: lastRendered.text,
      total: lastRendered.total,
      at: Date.now(),
    });
  }

  function hasMoreMeaning() {
    return meaningResults.length > 0 && meaningResults.length < meaningAll.length;
  }

  function rebuildSelectableItems() {
    selectableItems = [];
    selectableByEl = new Map();

    if (mode === "saved") {
      for (let i = 0; i < savedRows.length; i += 1) {
        const item = { kind: "saved", el: rowElements[i], row: savedRows[i] };
        selectableItems.push(item);
        if (item.el) selectableByEl.set(item.el, { index: i, item });
      }
      return;
    }

    const base = [];
    for (let i = 0; i < likelyResults.length; i += 1) {
      base.push({
        kind: "result",
        el: likelyRowElements[i],
        result: likelyResults[i],
        fromLikely: true,
        fromGroup: false,
        fromMeaning: false,
      });
    }
    for (let i = 0; i < results.length; i += 1) {
      base.push({
        kind: "result",
        el: rowElements[i],
        result: results[i],
        fromLikely: false,
        fromGroup: false,
        fromMeaning: false,
      });
    }
    if (hasMore && moreRowEl) {
      base.push({ kind: "more", el: moreRowEl });
    }
    for (let i = 0; i < groupResults.length; i += 1) {
      base.push({
        kind: "result",
        el: groupRowElements[i],
        result: groupResults[i],
        fromLikely: false,
        fromGroup: true,
        fromMeaning: false,
      });
    }

    const meaningItems = [];
    if (meaningSectionEl && meaningResults.length > 0) {
      for (let i = 0; i < meaningResults.length; i += 1) {
        meaningItems.push({
          kind: "result",
          el: meaningRowElements[i],
          result: meaningResults[i],
          fromLikely: false,
          fromGroup: false,
          fromMeaning: true,
        });
      }
      if (hasMoreMeaning() && meaningMoreRowEl) {
        meaningItems.push({ kind: "more-meaning", el: meaningMoreRowEl });
      }
    }

    let ordered;
    if (meaningItems.length === 0) {
      ordered = base;
    } else if (isWeakSearch && !nearFirst) {
      ordered = [...meaningItems, ...base];
    } else {
      const targetBefore = isWeakSearch ? NEAR_FIRST_TOP_LIMIT : TOP_STRATA_LIMIT;
      let insertAt = 0;
      let seenResults = 0;
      for (let i = 0; i < base.length; i += 1) {
        if (base[i].kind === "result") {
          seenResults += 1;
          insertAt = i + 1;
          if (seenResults >= targetBefore) break;
        }
      }
      if (seenResults === 0) insertAt = 0;
      ordered = [...base.slice(0, insertAt), ...meaningItems, ...base.slice(insertAt)];
    }

    let resultRank = 0;
    for (let i = 0; i < ordered.length; i += 1) {
      const item = ordered[i];
      if (item.kind === "result") {
        resultRank += 1;
        item.rank = resultRank;
      }
      selectableItems.push(item);
      if (item.el) selectableByEl.set(item.el, { index: i, item });
    }
  }

  function totalSelectableRows() {
    return selectableItems.length;
  }

  function selectableAt(index) {
    if (index < 0 || index >= selectableItems.length) return null;
    return selectableItems[index];
  }

  function showScoresEnabled() {
    return getSettings().showScores !== false;
  }

  function clearScoreDetailEl() {
    if (scoreDetailEl) {
      scoreDetailEl.remove();
      scoreDetailEl = null;
    }
    scoreDetailRowEl = null;
  }

  function createScoreDetailElement(result) {
    const detail = formatScoreDetail(result.score, { isPage: result.isPage });
    const box = doc.createElement("div");
    box.className = "strata-score-detail";

    const head = doc.createElement("div");
    head.className = "strata-score-detail-head";
    head.textContent = detail.header;
    box.append(head);

    const termsWrap = doc.createElement("div");
    termsWrap.className = "strata-score-detail-terms";
    for (const item of detail.rows) {
      const line = doc.createElement("div");
      line.className = "strata-score-detail-row";

      const chip = doc.createElement("span");
      chip.className = `strata-score-detail-chip strata-chip-t${item.index % 8}`;
      chip.setAttribute("aria-hidden", "true");

      const label = doc.createElement("span");
      label.className = "strata-score-detail-label";
      label.textContent = item.label;
      label.setAttribute("title", item.label);

      const pts = doc.createElement("span");
      pts.className = "strata-score-detail-pts";
      pts.textContent = item.pointsText;

      const where = doc.createElement("span");
      where.className = "strata-score-detail-where";
      where.textContent = item.where;

      line.append(chip, label, pts, where);
      termsWrap.append(line);
    }
    box.append(termsWrap);

    if (detail.tiesLine) {
      const ties = doc.createElement("div");
      ties.className = "strata-score-detail-ties";
      ties.textContent = detail.tiesLine;
      box.append(ties);
    }

    box.addEventListener("click", (event) => {
      event.stopPropagation();
    });
    return box;
  }

  function syncScoreDetail({ scroll = false } = {}) {
    if (!scoreDetailOpen || !showScoresEnabled() || mode !== "results") {
      clearScoreDetailEl();
      return;
    }
    const current = selectableAt(selectedIndex);
    const result = current?.kind === "result" ? current.result : null;
    const rowEl = current?.el || null;
    if (!rowEl || !result || result.byMeaning || !result.score) {
      clearScoreDetailEl();
      return;
    }
    if (scoreDetailRowEl === rowEl && scoreDetailEl) return;
    clearScoreDetailEl();
    scoreDetailEl = createScoreDetailElement(result);
    scoreDetailRowEl = rowEl;
    rowEl.append(scoreDetailEl);
    if (scroll && typeof rowEl.scrollIntoView === "function") {
      rowEl.scrollIntoView({ block: "nearest" });
    }
  }

  function createScoreElement(result, row) {
    const score = result.score;
    const scoreEl = doc.createElement("div");
    scoreEl.className = "strata-score";
    const summary = formatScoreSummary(score, { isPage: result.isPage });
    scoreEl.setAttribute("title", summary);
    scoreEl.setAttribute("aria-label", summary);

    const glyphEl = doc.createElement("span");
    glyphEl.className = "strata-score-glyph";
    glyphEl.setAttribute("aria-hidden", "true");
    const terms = (score.terms || []).slice(0, 8);
    const { levels, bandPitch, chipHeight, height } = glyphMetrics(activeLevels);
    glyphEl.style.setProperty("width", `${terms.length * 7}px`);
    glyphEl.style.setProperty("height", `${height}px`);
    glyphEl.style.setProperty("--strata-band-pitch", `${bandPitch}px`);
    glyphEl.style.setProperty("--strata-chip-height", `${chipHeight}px`);

    for (let col = 0; col < terms.length; col += 1) {
      const term = terms[col];
      if (term.mark === null || term.mark === undefined) continue;
      const band = Math.min(levels, Math.max(0, term.mark));
      const chip = doc.createElement("span");
      chip.className = `strata-score-chip strata-chip-t${term.index % 8}`;
      chip.setAttribute("data-band", String(band));
      chip.setAttribute("data-term", String(term.index));
      chip.style.setProperty("left", `${col * 7 + 1}px`);
      chip.style.setProperty("top", `${band * bandPitch}px`);
      chip.style.setProperty("height", `${chipHeight}px`);
      glyphEl.append(chip);
    }

    const ptsEl = doc.createElement("span");
    ptsEl.className = "strata-score-points";
    ptsEl.textContent = formatPoints(score.points);

    scoreEl.append(glyphEl, ptsEl);
    scoreEl.addEventListener("click", (event) => {
      event.stopPropagation();
      if (!showScoresEnabled()) return;
      scoreDetailOpen = !scoreDetailOpen;
      const entry = selectableByEl.get(row);
      if (entry && entry.index !== selectedIndex) {
        updateSelection(entry.index, { scroll: scoreDetailOpen });
      } else {
        syncScoreDetail({ scroll: scoreDetailOpen });
      }
    });
    return scoreEl;
  }

  function updateSelection(nextIndex, { scroll = false } = {}) {
    const count = totalSelectableRows();
    if (count === 0) {
      selectedIndex = -1;
      clearScoreDetailEl();
      preview?.clear();
      return;
    }
    const clamped = Math.max(0, Math.min(count - 1, nextIndex));
    if (clamped === selectedIndex) return;
    cancelRefresh();

    const prev = selectableAt(selectedIndex);
    if (prev?.el) {
      prev.el.classList.remove("strata-row-selected");
      prev.el.setAttribute("aria-selected", "false");
    }

    selectedIndex = clamped;
    const next = selectableAt(selectedIndex);
    if (next?.el) {
      next.el.classList.add("strata-row-selected");
      next.el.setAttribute("aria-selected", "true");
    }

    syncScoreDetail();

    if (scroll && next?.el && typeof next.el.scrollIntoView === "function") {
      next.el.scrollIntoView({ block: "nearest" });
    }

    if (next?.kind === "result") {
      preview?.show(next.result, next.result.terms || activeTerms);
    } else {
      preview?.clear();
    }
  }

  function revealEnabled() {
    return Boolean(reveal) && getSettings().reveal !== false;
  }

  function evidenceUidsOf(result) {
    const uids = [];
    if (!result.isPage && (result.byMeaning || (Array.isArray(result.marks) && result.marks.includes(0)))) {
      uids.push(result.uid);
    }
    const real = (result.evidence || []).filter((ev) => ev?.uid && !ev.viaRef && !ev.viaPageLink);
    real.sort((a, b) => (a.mark ?? 0) - (b.mark ?? 0));
    for (const ev of real) uids.push(ev.uid);
    return uids;
  }

  function openEvidence(ev, sidebar, rowTerms = activeTerms, meta = {}) {
    noteOpen(ev.uid);
    noteRecent();
    logger.noteOpen({
      rank: meta.rank ?? null,
      sidebar: Boolean(sidebar),
      fromGroup: Boolean(meta.fromGroup),
      fromLikely: Boolean(meta.fromLikely),
      fromMeaning: Boolean(meta.fromMeaning),
    });
    const terms = [...rowTerms];
    openTarget(roamApi, { uid: ev.uid, isPage: false }, sidebar);
    const flash = !sidebar && revealEnabled();
    close();
    if (flash) reveal.start({ resultUid: ev.uid, evidenceUids: [ev.uid], terms });
  }

  // Unfold plan and flash run only for the main window. The unfold path is computed
  // before close() because closing clears the outline caches it walks.
  async function openResult(result, sidebar, meta = {}) {
    if (opening) return;
    noteOpen(result.uid);
    noteRecent();
    logger.noteOpen({
      rank: meta.rank ?? null,
      sidebar: Boolean(sidebar),
      fromGroup: Boolean(meta.fromGroup),
      fromLikely: Boolean(meta.fromLikely),
      fromMeaning: Boolean(meta.fromMeaning),
    });
    const plan = !sidebar && revealEnabled()
      ? { resultUid: result.uid, evidenceUids: evidenceUidsOf(result), terms: [...(result.terms || activeTerms)] }
      : null;
    const needsUnfold = Boolean(plan)
      && typeof searchSession.revealPlan === "function"
      && (result.evidence || []).some((ev) => ev?.uid && !ev.viaRef && !ev.viaPageLink);
    if (needsUnfold) {
      opening = true;
      try {
        const path = await searchSession.revealPlan(result.uid, result.evidence, { isCancelled: () => closed });
        if (!closed && path.toExpand.length > 0) await searchSession.expandBlocks(path.toExpand);
      } catch {
        // Unfolding is a convenience; open the result either way.
      } finally {
        opening = false;
      }
      if (closed) return;
    }
    openTarget(roamApi, result, sidebar);
    close();
    if (plan) reveal.start(plan);
  }

  function createRowElement(result, { fromGroup = false, fromLikely = false, fromMeaning = false } = {}) {
    const row = doc.createElement("div");
    row.className = "strata-row";
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", "false");
    const resolveMeta = () => {
      const entry = selectableByEl.get(row);
      return {
        rank: entry?.item?.rank ?? null,
        fromGroup,
        fromLikely,
        fromMeaning,
      };
    };

    const hasScore = showScoresEnabled() && !result.byMeaning && Boolean(result.score);
    let headTarget = row;
    if (hasScore) {
      const headEl = doc.createElement("div");
      headEl.className = "strata-row-head";
      const mainEl = doc.createElement("div");
      mainEl.className = "strata-row-main";
      headEl.append(mainEl, createScoreElement(result, row));
      row.append(headEl);
      headTarget = mainEl;
    }

    const pathMax = result.without ? Math.max(24, 76 - result.without.length - 11) : 76;
    const pathText = result.path && result.path.length > 0 ? truncatePath(result.path, pathMax) : "";
    if (pathText || result.without) {
      const pathEl = doc.createElement("div");
      pathEl.className = "strata-path";
      if (pathText) {
        pathEl.append(doc.createTextNode(pathText));
      }
      if (result.without) {
        const withoutEl = doc.createElement("span");
        withoutEl.className = "strata-without";
        withoutEl.textContent = pathText ? ` · without ${result.without}` : `without ${result.without}`;
        pathEl.append(withoutEl);
      }
      headTarget.append(pathEl);
    }

    const rowTerms = result.terms || activeTerms;
    const lineMaxLen = settings.preview ? 156 : 280;
    const evMaxLen = settings.preview ? 72 : 120;

    const lineEl = doc.createElement("div");
    lineEl.className = "strata-line";
    if (result.byMeaning) {
      const marker = doc.createElement("span");
      marker.className = "strata-meaning-mark";
      marker.textContent = "≈";
      lineEl.append(marker);
    }
    const snippet = snippetWindow(result.text, rowTerms, lineMaxLen);
    appendHighlighted(doc, lineEl, snippet, rowTerms);
    headTarget.append(lineEl);

    if (result.evidence && result.evidence.length > 0) {
      const shown = result.evidence.slice(0, MAX_EVIDENCE_LINES);
      for (const ev of shown) {
        const depth = Math.min(4, Math.max(1, ev.mark));
        const evEl = doc.createElement("div");
        evEl.className = `strata-evidence strata-evidence-d${depth}`;

        const arrow = doc.createElement("span");
        arrow.className = "strata-evidence-arrow";
        arrow.textContent = ev.viaPageLink ? "⇢" : (ev.viaRef ? "↗" : "↳");

        const evText = doc.createElement("span");
        evText.className = "strata-evidence-text";
        const evSnippet = snippetWindow(ev.text, ev.terms, evMaxLen);
        appendHighlighted(doc, evText, evSnippet, rowTerms);

        evEl.append(arrow, evText);
        evEl.addEventListener("click", (event) => {
          event.stopPropagation();
          if (!ev?.uid) return;
          openEvidence(ev, event.shiftKey, rowTerms, resolveMeta());
        });
        row.append(evEl);
      }

      if (result.evidence.length > MAX_EVIDENCE_LINES) {
        const more = doc.createElement("div");
        more.className = "strata-evidence-more";
        more.textContent = `+${result.evidence.length - MAX_EVIDENCE_LINES} more`;
        row.append(more);
      }
    }

    row.addEventListener("mouseenter", () => {
      const entry = selectableByEl.get(row);
      if (entry) updateSelection(entry.index, { scroll: false });
    });

    row.addEventListener("click", (event) => {
      if (!result?.uid) return;
      void openResult(result, event.shiftKey, resolveMeta());
    });

    return row;
  }

  function createFormsHeading() {
    const heading = doc.createElement("div");
    heading.className = "strata-forms-heading";
    heading.textContent = "Other word forms:";
    return heading;
  }

  function createLinksHeading() {
    const heading = doc.createElement("div");
    heading.className = "strata-links-heading";
    heading.textContent = "Through page links:";
    return heading;
  }

  function createMeaningRowElement(item) {
    return createRowElement(item, { fromMeaning: true });
  }

  function createMeaningSection(items) {
    meaningAll = [...items];
    const initialLimit = isWeakSearch ? MEANING_WEAK_INITIAL_LIMIT : MEANING_INITIAL_LIMIT;
    const initial = meaningAll.slice(0, initialLimit);
    meaningResults = [...initial];
    meaningRowElements = [];
    meaningMoreRowEl = null;

    const section = doc.createElement("div");
    section.className = "strata-meaning-section";

    const heading = doc.createElement("div");
    heading.className = "strata-meaning-heading";
    heading.textContent = "By meaning:";
    section.append(heading);

    for (let i = 0; i < meaningResults.length; i += 1) {
      const rowEl = createMeaningRowElement(meaningResults[i]);
      meaningRowElements.push(rowEl);
      section.append(rowEl);
    }

    if (meaningAll.length > meaningResults.length) {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "strata-more-row";
      btn.textContent = "Show more by meaning";
      btn.addEventListener("mouseenter", () => {
        const entry = selectableByEl.get(btn);
        if (entry) updateSelection(entry.index, { scroll: false });
      });
      btn.addEventListener("click", () => {
        handleLoadMoreMeaning();
      });
      meaningMoreRowEl = btn;
      section.append(btn);
    }

    return section;
  }

  function handleLoadMoreMeaning() {
    if (closed || !meaningSectionEl || !hasMoreMeaning()) return;
    const prevCount = meaningResults.length;
    const prevMoreIdx = meaningMoreRowEl ? (selectableByEl.get(meaningMoreRowEl)?.index ?? -1) : -1;
    const onMoreMeaning = prevMoreIdx >= 0 && selectedIndex === prevMoreIdx;
    const prevSelectedEl = selectableAt(selectedIndex)?.el || null;
    const remaining = meaningAll.slice(prevCount);
    if (remaining.length === 0) return;

    if (meaningMoreRowEl) {
      meaningMoreRowEl.remove();
      meaningMoreRowEl = null;
    }

    const fragment = doc.createDocumentFragment();
    for (let i = 0; i < remaining.length; i += 1) {
      meaningResults.push(remaining[i]);
      const rowEl = createMeaningRowElement(remaining[i]);
      meaningRowElements.push(rowEl);
      fragment.append(rowEl);
    }
    meaningSectionEl.append(fragment);
    rebuildSelectableItems();

    if (onMoreMeaning) {
      selectedIndex = -1;
      updateSelection(prevMoreIdx, { scroll: true });
    } else if (prevSelectedEl) {
      const found = selectableByEl.get(prevSelectedEl);
      if (found) selectedIndex = found.index;
    }

    if (!closed) input.focus();
  }

  function renderMoreRow() {
    if (moreRowEl) {
      moreRowEl.remove();
      moreRowEl = null;
    }
    if (!hasMore) return;

    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "strata-more-row";
    btn.textContent = "Show 50 more";
    btn.addEventListener("mouseenter", () => {
      const entry = selectableByEl.get(btn);
      if (entry) updateSelection(entry.index, { scroll: false });
    });
    btn.addEventListener("click", () => {
      void handleLoadMore();
    });
    moreRowEl = btn;
    if (firstGroupEl) {
      insertBeforeNode(listEl, btn, firstGroupEl);
    } else {
      listEl.append(btn);
    }
  }

  async function handleLoadMore() {
    if (!loadMoreFn || !hasMore || closed || loadingMore) return;
    loadingMore = true;
    const myRunId = searchRunId;
    const prevCount = results.length;
    try {
      const next = await loadMoreFn();
      if (closed || myRunId !== searchRunId || next.cancelled || next.busy) return;

      const prevMoreIdx = moreRowEl ? (selectableByEl.get(moreRowEl)?.index ?? -1) : -1;
      const onMore = prevMoreIdx >= 0 && selectedIndex === prevMoreIdx;
      const prevSelectedEl = selectableAt(selectedIndex)?.el || null;
      if (moreRowEl) {
        moreRowEl.remove();
        moreRowEl = null;
      }

      const tailNodes = [];
      for (const item of next.results) {
        const idx = results.length;
        results.push(item);
        const rowEl = createRowElement(item);
        rowElements.push(rowEl);

        if (!isWeakSearch && meaningSectionEl && idx < TOP_STRATA_LIMIT) {
          if (item.wordForm && !formsHeadingShown) {
            formsHeadingShown = true;
            insertBeforeNode(listEl, createFormsHeading(), meaningSectionEl);
          }
          if (item.viaPageLink && !linksHeadingShown) {
            linksHeadingShown = true;
            insertBeforeNode(listEl, createLinksHeading(), meaningSectionEl);
          }
          insertBeforeNode(listEl, rowEl, meaningSectionEl);
        } else {
          if (item.wordForm && !formsHeadingShown) {
            formsHeadingShown = true;
            tailNodes.push(createFormsHeading());
          }
          if (item.viaPageLink && !linksHeadingShown) {
            linksHeadingShown = true;
            tailNodes.push(createLinksHeading());
          }
          tailNodes.push(rowEl);
        }
      }
      if (tailNodes.length > 0) {
        if (firstGroupEl) {
          for (let i = 0; i < tailNodes.length; i += 1) {
            insertBeforeNode(listEl, tailNodes[i], firstGroupEl);
          }
        } else {
          const fragment = doc.createDocumentFragment();
          for (let i = 0; i < tailNodes.length; i += 1) fragment.append(tailNodes[i]);
          listEl.append(fragment);
        }
      }
      hasMore = next.hasMore;
      if (typeof next.total === "number" && statusState.kind === "query") {
        statusState.total = statusState.closest ? next.total + likelyResults.length : next.total;
        if (typeof next.formTotal === "number") statusState.formTotal = next.formTotal;
        if (typeof next.linkTotal === "number") statusState.linkTotal = next.linkTotal;
        if (lastRendered) lastRendered.total = next.total;
        renderStatus();
      }
      renderMoreRow();
      rebuildSelectableItems();

      if (onMore) {
        const firstNewEl = rowElements[prevCount];
        const firstNewIdx = firstNewEl ? (selectableByEl.get(firstNewEl)?.index ?? -1) : -1;
        if (firstNewIdx >= 0) {
          selectedIndex = -1;
          updateSelection(firstNewIdx, { scroll: true });
        }
      } else if (prevSelectedEl) {
        const found = selectableByEl.get(prevSelectedEl);
        if (found) selectedIndex = found.index;
      } else if (selectedIndex >= totalSelectableRows() && totalSelectableRows() > 0) {
        selectedIndex = -1;
        updateSelection(totalSelectableRows() - 1, { scroll: true });
      }
    } catch (error) {
      if (!closed && myRunId === searchRunId) {
        setStatus(`Load failed: ${String(error?.message || error)}`);
      }
    } finally {
      if (myRunId === searchRunId) {
        loadingMore = false;
      }
      if (!closed) input.focus();
    }
  }

  function renderEmptyMessage(message) {
    clearScoreDetailEl();
    listEl.replaceChildren();
    likelyResults = [];
    likelyRowElements = [];
    rowElements = [];
    groupResults = [];
    groupRowElements = [];
    firstGroupEl = null;
    moreRowEl = null;
    emptyMessageEl = null;
    selectableItems = [];
    selectableByEl = new Map();
    selectedIndex = -1;
    preview?.clear();
    if (message) {
      const emptyEl = doc.createElement("div");
      emptyEl.className = "strata-empty";
      emptyEl.textContent = message;
      emptyMessageEl = emptyEl;
      listEl.append(emptyEl);
    }
  }

  function queryStatusFor(response, total, { closest = false, groupCount = 0 } = {}) {
    const query = response.query;
    return {
      legend: (query.terms || []).map((term) => (term.kind === "ref" ? term.raw : term.term)),
      exclude: [
        ...(query.exclude || []).map((word) => `-${word}`),
        ...(query.refExclude || []).map((title) => `-[[${title}]]`),
      ],
      scopes: query.scopes || [],
      windowLabel: response.window?.label || "",
      hidden: response.hidden || [],
      ignored: query.ignored || [],
      total,
      closest,
      groupCount,
    };
  }

  function createLikelyHeading(oddWord, fallbackTerm) {
    const heading = doc.createElement("div");
    heading.className = "strata-group-heading strata-likely-heading";
    heading.append(doc.createTextNode('Likely without "'));
    const dropped = doc.createElement("span");
    const idx = oddWord && typeof oddWord.index === "number" && oddWord.index >= 0 ? oddWord.index : -1;
    dropped.className = idx >= 0
      ? `strata-mark strata-t${idx % 8} strata-dropped`
      : "strata-dropped";
    dropped.textContent = oddWord?.term || fallbackTerm || "";
    heading.append(dropped, doc.createTextNode('":'));
    return heading;
  }

  function appendGroupsToFragment(fragment, response, groups) {
    const intro = doc.createElement("div");
    intro.className = "strata-groups-heading";
    intro.textContent = (response.missingTerms || []).length === 1
      ? `${missingReason(response)} Without it:`
      : "One word may be off. Each without one word:";
    firstGroupEl = intro;
    fragment.append(intro);

    for (const group of groups) {
      const heading = doc.createElement("div");
      heading.className = "strata-group-heading";
      heading.append(doc.createTextNode('Without "'));
      const dropped = doc.createElement("span");
      dropped.className = typeof group.termIndex === "number" && group.termIndex >= 0
        ? `strata-mark strata-t${group.termIndex % 8} strata-dropped`
        : "strata-dropped";
      dropped.textContent = group.without;
      heading.append(dropped, doc.createTextNode('":'));
      fragment.append(heading);

      for (const item of group.results || []) {
        groupResults.push(item);
        const rowEl = createRowElement(item, { fromGroup: true });
        groupRowElements.push(rowEl);
        fragment.append(rowEl);
      }
    }
  }

  function missingReason(response) {
    const first = (response.missing || [])[0];
    const term = first === undefined ? undefined : response.query.terms?.[first];
    if (term?.kind === "ref" && (response.unresolvedRefs || []).includes(term.title)) {
      return `No page named "${term.title}".`;
    }
    const word = (response.missingTerms || [])[0];
    if (first !== undefined && word !== undefined && (response.missingFiltered || []).includes(first)) {
      return (response.scopes || []).length > 0
        ? `No "${word}" inside the scope.`
        : `No "${word}" outside the excluded branches.`;
    }
    if ((response.missingTerms || []).length > 0) return `No block or page has "${response.missingTerms[0]}".`;
    if (response.window?.label) return `No results in ${response.window.label}.`;
    return `These words never meet within ${response.levels} levels.`;
  }

  function insertMeaningResults(items, total) {
    if (closed || mode !== "results") return;
    if (statusState.kind === "query") {
      statusState.meaningTotal = total;
      renderStatus();
    }
    if (!Array.isArray(items) || items.length === 0) return;

    const prevIndex = selectedIndex;
    const prevSelectedEl = selectableAt(selectedIndex)?.el || null;
    const beforeTop = typeof prevSelectedEl?.getBoundingClientRect === "function"
      ? prevSelectedEl.getBoundingClientRect().top
      : null;

    const section = createMeaningSection(items);
    meaningSectionEl = section;

    const nearRowEls = [...likelyRowElements, ...rowElements, ...groupRowElements];
    if (nearRowEls.length === 0) {
      if (emptyMessageEl) {
        emptyMessageEl.remove();
        emptyMessageEl = null;
      }
      listEl.append(section);
    } else if (isWeakSearch && !nearFirst) {
      const firstChild = listEl.firstChild ?? listEl.children?.[0] ?? null;
      if (firstChild) {
        insertBeforeNode(listEl, section, firstChild);
      } else {
        listEl.append(section);
      }
    } else if (isWeakSearch && nearFirst) {
      const anchor = nearRowEls[Math.min(nearRowEls.length, NEAR_FIRST_TOP_LIMIT) - 1];
      insertAfter(listEl, section, anchor);
    } else {
      const anchor = rowElements[Math.min(rowElements.length, TOP_STRATA_LIMIT) - 1];
      insertAfter(listEl, section, anchor);
    }

    rebuildSelectableItems();

    if (prevSelectedEl) {
      const found = selectableByEl.get(prevSelectedEl);
      if (found) {
        selectedIndex = found.index;
        if (found.index > prevIndex && beforeTop !== null && typeof prevSelectedEl.getBoundingClientRect === "function") {
          const afterTop = prevSelectedEl.getBoundingClientRect().top;
          if (Number.isFinite(afterTop) && afterTop !== beforeTop) {
            listEl.scrollTop = (Number(listEl.scrollTop) || 0) + (afterTop - beforeTop);
          }
        }
      }
    } else if (selectedIndex < 0 && meaningResults.length > 0) {
      updateSelection(0, { scroll: false });
    }
  }

  async function runMeaning(response, myRunId, myToken) {
    if (closed || myRunId !== searchRunId || myToken !== meaningToken) return;
    if (getSettings().searchByMeaning === false) return;
    if (typeof response?.searchMeaning !== "function") return;
    try {
      let skipUids;
      if (!isWeakSearch) {
        skipUids = results.slice(0, TOP_STRATA_LIMIT).map((item) => item.uid);
      } else if (nearFirst) {
        skipUids = [...likelyResults, ...results, ...groupResults]
          .slice(0, NEAR_FIRST_TOP_LIMIT)
          .map((item) => item.uid);
      } else {
        skipUids = [];
      }
      const out = await response.searchMeaning({
        k: MEANING_K,
        skipUids,
        isCancelled: () => closed || myRunId !== searchRunId || myToken !== meaningToken,
      });
      if (closed || myRunId !== searchRunId || myToken !== meaningToken || !out || out.cancelled) return;
      if (!out.available) {
        if (!meaningOffNoted) {
          meaningOffNoted = true;
          if (statusState.kind === "query") {
            statusState.meaningOff = true;
            renderStatus();
          }
        }
        return;
      }
      logger.noteMeaning(out.total);
      insertMeaningResults(out.results, out.total);
    } catch {
      if (closed || myRunId !== searchRunId || myToken !== meaningToken) return;
      if (!meaningOffNoted) {
        meaningOffNoted = true;
        if (statusState.kind === "query") {
          statusState.meaningOff = true;
          renderStatus();
        }
      }
    }
  }

  function scheduleMeaning(response, myRunId) {
    clearMeaningState();
    if (closed || getSettings().searchByMeaning === false) return;
    if (typeof response?.searchMeaning !== "function") return;
    const myToken = meaningToken;
    const elapsed = lastInputAt > 0 ? Date.now() - lastInputAt : 0;
    const delay = Math.max(0, meaningDelayMs - elapsed);
    meaningTimer = globalThis.setTimeout(() => {
      meaningTimer = null;
      void runMeaning(response, myRunId, myToken);
    }, delay);
  }

  function renderResults(response, queryText, { autoApplied: applied = null, runId = searchRunId } = {}) {
    mode = "results";
    cancelRefresh();
    clearMeaningState();
    isWeakSearch = isWeakForMeaning(response);
    nearFirst = Boolean(isWeakSearch && response.nearFirst);
    const responseLikely = Array.isArray(response.likely) ? response.likely : [];
    const responseGroups = (response.groups || []).filter((g) => g && (g.results || []).length > 0);
    likelyResults = [];
    likelyRowElements = [];
    results = [...response.results];
    groupResults = [];
    groupRowElements = [];
    firstGroupEl = null;
    activeTerms = (response.query.terms || []).map((term) => term.term);
    activeLevels = typeof response.levels === "number" ? response.levels : (getSettings().levels ?? 4);
    hasMore = response.hasMore;
    loadMoreFn = response.loadMore;
    suggestionItems = [];
    autoApplied = applied;
    lastRendered = { text: queryText, total: response.total, uids: results.slice(0, SEEN_MAX).map((item) => item.uid) };

    if ((response.missingScopes || []).length > 0) {
      lastRendered = null;
      setStatus(response.missingScopes.map((title) => `No page named "${title}"`).join(" · "));
      renderEmptyMessage("");
      return;
    }

    const ignoredSuffix = response.query.ignored.length > 0
      ? `ignored: ${response.query.ignored.join(", ")}`
      : "";

    if (activeTerms.length === 0) {
      lastRendered = null;
      if (
        response.query.exclude.length > 0
        || (response.query.refExclude || []).length > 0
        || (response.query.scopes || []).length > 0
        || Boolean(response.window)
      ) {
        setQueryStatus(queryStatusFor(response, 0));
      } else {
        setStatus(ignoredSuffix || HINT_TEXT, !ignoredSuffix);
      }
      renderEmptyMessage("");
      return;
    }

    if (response.total === 0 && responseGroups.length === 0 && responseLikely.length === 0) {
      logger.noteSearch({
        query: response.query,
        total: 0,
        exactTotal: 0,
        formTotal: 0,
        weak: Boolean(response.weak),
        nearFirst: false,
        corrected: Boolean(applied),
      });
      setQueryStatus({ ...queryStatusFor(response, 0), autoApplied: applied });
      renderEmptyMessage(missingReason(response));
      scheduleMeaning(response, runId);
      return;
    }

    const isClosest = Boolean(response.closest);
    const isCloseOnly = isClosest || (response.total === 0 && responseLikely.length > 0);
    logger.noteSearch({
      query: response.query,
      total: isCloseOnly ? 0 : response.total,
      exactTotal: isCloseOnly ? 0 : response.exactTotal,
      formTotal: isCloseOnly ? 0 : (response.formTotal || 0),
      weak: Boolean(response.weak),
      nearFirst,
      corrected: Boolean(applied),
    });

    setQueryStatus({
      ...queryStatusFor(response, isCloseOnly ? response.total + responseLikely.length : response.total, {
        closest: isCloseOnly,
        groupCount: isCloseOnly ? 0 : responseGroups.length,
      }),
      formTotal: isCloseOnly ? 0 : (response.formTotal || 0),
      linkTotal: isCloseOnly ? 0 : (response.linkTotal || 0),
      autoApplied: applied,
    });

    clearScoreDetailEl();
    listEl.replaceChildren();
    rowElements = [];
    moreRowEl = null;
    emptyMessageEl = null;
    formsHeadingShown = false;
    linksHeadingShown = false;
    selectedIndex = -1;

    const fragment = doc.createDocumentFragment();
    if (responseLikely.length > 0) {
      fragment.append(createLikelyHeading(response.oddWord, responseLikely[0]?.without));
      for (let i = 0; i < responseLikely.length; i += 1) {
        likelyResults.push(responseLikely[i]);
        const rowEl = createRowElement(responseLikely[i], { fromLikely: true });
        likelyRowElements.push(rowEl);
        fragment.append(rowEl);
      }
    }

    if (isClosest) {
      const heading = doc.createElement("div");
      heading.className = "strata-closest-heading";
      heading.textContent = (response.missingTerms || []).length === 1
        ? `${missingReason(response)} Without it:`
        : `No block gathers all ${activeTerms.length} words. Closest, each missing one:`;
      fragment.append(heading);
    }

    for (let i = 0; i < results.length; i += 1) {
      if (results[i].wordForm && !formsHeadingShown) {
        formsHeadingShown = true;
        fragment.append(createFormsHeading());
      }
      if (results[i].viaPageLink && !linksHeadingShown) {
        linksHeadingShown = true;
        fragment.append(createLinksHeading());
      }
      const rowEl = createRowElement(results[i]);
      rowElements.push(rowEl);
      fragment.append(rowEl);
    }
    listEl.append(fragment);
    renderMoreRow();

    if (!isClosest && responseGroups.length > 0) {
      const groupFrag = doc.createDocumentFragment();
      appendGroupsToFragment(groupFrag, response, responseGroups);
      listEl.append(groupFrag);
    }

    rebuildSelectableItems();
    updateSelection(0, { scroll: false });
    scheduleMeaning(response, runId);
  }

  function searchOptions(currentSettings) {
    return {
      maxLevels: currentSettings.levels,
      searchCode: currentSettings.searchCode,
      followRefs: currentSettings.followRefs,
      followPageLinks: currentSettings.followPageLinks ?? true,
      hiddenBranches: currentSettings.hiddenBranches ?? [],
      wordForms: currentSettings.wordForms ?? true,
      autocorrect: false,
    };
  }

  async function loadSuggestions(response, myRunId, queryText, { allowAutoApply = true } = {}) {
    if (typeof searchSession.suggest !== "function") return;
    try {
      const out = await searchSession.suggest(response.query, {
        isCancelled: () => closed || myRunId !== searchRunId,
      });
      if (closed || myRunId !== searchRunId || !out || out.cancelled) return;
      const items = (out.items || []).filter((item) => item && item.suggestion);
      if (items.length === 0 || statusState.kind !== "query") return;

      const autoItems = allowAutoApply && !suppressAutoFix
        ? items.filter((item) => item.kind === "word" && item.distance === 1)
        : [];
      if (autoItems.length > 0) {
        const correctedQuery = applySuggestions(queryText, autoItems);
        if (correctedQuery !== queryText) {
          const currentSettings = getSettings();
          const fixed = await searchSession.search(correctedQuery, searchOptions(currentSettings));
          if (closed || myRunId !== searchRunId || !fixed || fixed.cancelled) return;
          const applied = { items: autoItems, typedText: queryText.trim(), correctedQuery };
          renderResults(fixed, queryText.trim(), { autoApplied: applied, runId: myRunId });
          if ((fixed.missing || []).length > 0) {
            void loadSuggestions(fixed, myRunId, correctedQuery, { allowAutoApply: false });
          }
          return;
        }
      }

      suggestionItems = items;
      statusState.suggestions = items;
      renderStatus();
    } catch {
      // A failed suggestion lookup leaves the status line as it was.
    }
  }

  function acceptSuggestions() {
    const combined = [...(autoApplied?.items || []), ...suggestionItems];
    if (combined.length === 0) return false;
    const next = applySuggestions(input.value, combined);
    suggestionItems = [];
    autoApplied = null;
    suppressAutoFix = false;
    if (next === input.value) return true;
    lastInputAt = Date.now();
    input.value = next;
    void runSearch(next);
    input.focus();
    return true;
  }

  function revertAutoFix() {
    if (!autoApplied) return false;
    autoApplied = null;
    suppressAutoFix = true;
    lastInputAt = Date.now();
    void runSearch(input.value);
    input.focus();
    return true;
  }

  // Seen uids and refreshed uids are both ranked without frecency, so "N new" compares like with like.
  async function topUidsWithoutFrecency(text) {
    try {
      const out = await searchSession.search(text, {
        ...searchOptions(getSettings()),
        limit: SEEN_MAX,
        uidsOnly: true,
        frecency: false,
        standalone: true,
        isCancelled: () => closed,
      });
      if (!out || out.cancelled || !Array.isArray(out.topUids)) return null;
      return out.topUids;
    } catch {
      return null;
    }
  }

  async function completePinnedOpen(text, response) {
    if (pendingPinnedOpen === null || pendingPinnedOpen !== text) return;
    pendingPinnedOpen = null;
    if (!canPin(settingsApi)) return;
    const uids = await topUidsWithoutFrecency(text);
    if (closed || uids === null) return;
    const next = markPinnedOpened(loadPinned(settingsApi), text, {
      uids,
      total: response.total,
      now: Date.now(),
    });
    void savePinned(settingsApi, next);
  }

  async function runSearch(queryText) {
    clearDebounce();
    cancelRefresh();
    cancelMeaning();
    const myRunId = ++searchRunId;
    loadingMore = false;
    suggestionItems = [];
    autoApplied = null;
    const trimmed = queryText.trim();
    if (!trimmed) {
      searchSession.cancel();
      inFlight = false;
      showSaved();
      return;
    }

    inFlight = true;
    const currentSettings = getSettings();
    try {
      const response = await searchSession.search(queryText, searchOptions(currentSettings));
      if (closed || myRunId !== searchRunId || response.cancelled) return;
      inFlight = false;
      renderResults(response, trimmed, { runId: myRunId });
      void completePinnedOpen(trimmed, response);
      if ((response.missing || []).length > 0) void loadSuggestions(response, myRunId, queryText);
    } catch (error) {
      if (closed || myRunId !== searchRunId) return;
      inFlight = false;
      setStatus("Search failed");
      renderEmptyMessage(String(error?.message || error));
    }
  }

  function createSavedRow(row, index) {
    const el = doc.createElement("div");
    el.className = "strata-row strata-saved-row";
    el.setAttribute("role", "option");
    el.setAttribute("aria-selected", "false");

    const queryEl = doc.createElement("span");
    queryEl.className = "strata-saved-query";
    queryEl.textContent = row.query;
    const metaEl = doc.createElement("span");
    metaEl.className = "strata-saved-meta";
    metaEl.textContent = formatSavedMeta(row);
    row.metaEl = metaEl;
    el.append(queryEl, metaEl);

    el.addEventListener("mouseenter", () => {
      updateSelection(index, { scroll: false });
    });
    el.addEventListener("click", () => {
      runSavedRow(index);
    });
    return el;
  }

  function appendSavedHeading(fragment, text) {
    const heading = doc.createElement("div");
    heading.className = "strata-saved-heading";
    heading.textContent = text;
    fragment.append(heading);
  }

  // Empty input: pinned rows, then recent rows, with last-known counts. Pinned counts refresh later.
  function showSaved(keepIndex = 0) {
    cancelRefresh();
    clearMeaningState();
    isWeakSearch = false;
    nearFirst = false;
    mode = "saved";
    likelyResults = [];
    likelyRowElements = [];
    results = [];
    hasMore = false;
    loadMoreFn = null;
    activeTerms = [];
    lastRendered = null;
    suggestionItems = [];
    autoApplied = null;
    suppressAutoFix = false;
    savedRows = buildSavedRows(
      settingsApi ? loadPinned(settingsApi) : [],
      storage ? loadRecent(storage, recentStorageKey) : [],
    );
    setStatus(HINT_TEXT, true);
    renderEmptyMessage("");
    if (savedRows.length === 0) return;

    const fragment = doc.createDocumentFragment();
    let lastKind = null;
    savedRows.forEach((row, index) => {
      if (row.kind !== lastKind) {
        appendSavedHeading(fragment, row.kind === "pinned" ? "Pinned" : "Recent");
        lastKind = row.kind;
      }
      const el = createSavedRow(row, index);
      rowElements.push(el);
      fragment.append(el);
    });
    listEl.append(fragment);
    rebuildSelectableItems();
    updateSelection(Math.min(keepIndex, savedRows.length - 1), { scroll: false });
    scheduleRefresh();
  }

  function scheduleRefresh() {
    cancelRefresh();
    if (mode !== "saved" || !savedRows.some((row) => row.kind === "pinned")) return;
    const token = refreshToken;
    refreshTimer = globalThis.setTimeout(() => {
      refreshTimer = null;
      void runRefresh(token);
    }, REFRESH_DELAY_MS);
  }

  // Pinned rows refresh one by one. Only the uids of the top results are pulled.
  async function runRefresh(token) {
    const currentSettings = getSettings();
    for (const row of savedRows) {
      if (row.kind !== "pinned") continue;
      if (closed || token !== refreshToken) return;
      let response;
      try {
        response = await searchSession.search(row.query, {
          ...searchOptions(currentSettings),
          limit: SEEN_MAX,
          uidsOnly: true,
          frecency: false,
          isCancelled: () => closed || token !== refreshToken,
        });
      } catch {
        return;
      }
      if (closed || token !== refreshToken || !response || response.cancelled) return;
      row.total = response.total;
      row.newCount = countNew(row, response.topUids);
      if (row.metaEl) row.metaEl.textContent = formatSavedMeta(row);
    }
  }

  function runSavedRow(index) {
    const row = savedRows[index];
    if (!row) return;
    pendingPinnedOpen = row.kind === "pinned" ? row.query : null;
    suppressAutoFix = false;
    lastInputAt = Date.now();
    input.value = row.query;
    void runSearch(row.query);
    input.focus();
  }

  async function handlePinKey() {
    if (!canPin(settingsApi)) {
      flashMessage("Pinning is off for this graph");
      return;
    }
    const text = input.value.trim();
    if (!text) {
      const row = mode === "saved" ? savedRows[selectedIndex] : null;
      if (!row || row.kind !== "pinned") return;
      const index = selectedIndex;
      const removed = await savePinned(settingsApi, unpinSearch(loadPinned(settingsApi), row.query));
      if (closed) return;
      if (!input.value.trim()) showSaved(index);
      flashMessage(removed ? "Unpinned" : "Could not save");
      return;
    }
    if (mode !== "results" || !lastRendered || lastRendered.text !== text) {
      flashMessage("Search first, then pin");
      return;
    }
    const pinArgs = { query: text, uids: lastRendered.uids, total: lastRendered.total, now: Date.now() };
    const first = pinSearch(loadPinned(settingsApi), pinArgs);
    if (first.status === "full") {
      flashMessage(`Pinned searches are full (${PINNED_MAX})`);
      return;
    }
    if (first.status === "exists") {
      flashMessage("Already pinned");
      return;
    }
    const seeded = await topUidsWithoutFrecency(text);
    if (closed) return;
    const outcome = pinSearch(loadPinned(settingsApi), seeded === null ? pinArgs : { ...pinArgs, uids: seeded });
    if (outcome.status !== "pinned") {
      flashMessage(outcome.status === "full" ? `Pinned searches are full (${PINNED_MAX})` : "Already pinned");
      return;
    }
    const saved = await savePinned(settingsApi, outcome.list);
    if (!closed) flashMessage(saved ? "Pinned" : "Could not save the pin");
  }

  function scheduleSearch() {
    clearDebounce();
    cancelRefresh();
    cancelMeaning();
    lastInputAt = Date.now();
    pendingPinnedOpen = null;
    suppressAutoFix = false;
    const text = input.value;
    if (!text.trim()) {
      void runSearch("");
      return;
    }
    debounceTimer = globalThis.setTimeout(() => {
      debounceTimer = null;
      void runSearch(input.value);
    }, DEBOUNCE_MS);
  }

  function handleKeydown(event) {
    cancelRefresh();
    if (event.isComposing || event.keyCode === 229) return;

    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }

    if (event.altKey && event.code === "KeyP" && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      void handlePinKey();
      return;
    }

    if (event.altKey && event.code === "KeyS" && !event.ctrlKey && !event.metaKey) {
      if (!showScoresEnabled()) return;
      event.preventDefault();
      scoreDetailOpen = !scoreDetailOpen;
      syncScoreDetail({ scroll: scoreDetailOpen });
      return;
    }

    if (event.key === "Tab" && event.shiftKey && autoApplied) {
      event.preventDefault();
      revertAutoFix();
      return;
    }

    if (event.key === "Tab" && !event.shiftKey && (autoApplied || suggestionItems.length > 0)) {
      event.preventDefault();
      acceptSuggestions();
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (event.altKey) {
        preview?.nextFinding();
      } else {
        updateSelection(selectedIndex + 1, { scroll: true });
      }
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (event.altKey) {
        preview?.prevFinding();
      } else {
        updateSelection(selectedIndex - 1, { scroll: true });
      }
      return;
    }

    if (event.key === "PageDown") {
      event.preventDefault();
      updateSelection(selectedIndex + PAGE_JUMP, { scroll: true });
      return;
    }

    if (event.key === "PageUp") {
      event.preventDefault();
      updateSelection(selectedIndex - PAGE_JUMP, { scroll: true });
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      if (debounceTimer !== null) {
        void runSearch(input.value);
        return;
      }
      if (inFlight) return;

      if (mode === "saved") {
        if (!event.shiftKey && !event.altKey) runSavedRow(selectedIndex);
        return;
      }

      const chosen = selectableAt(selectedIndex);
      if (chosen?.kind === "more") {
        void handleLoadMore();
        return;
      }
      if (chosen?.kind === "more-meaning") {
        handleLoadMoreMeaning();
        return;
      }

      const selected = chosen?.kind === "result" ? chosen.result : null;
      if (!selected || !selected.uid) return;

      if (event.altKey) {
        const ref = selected.isPage ? `[[${selected.text}]]` : `((${selected.uid}))`;
        noteOpen(selected.uid);
        noteRecent();
        logger.noteCopy();
        void copyText(doc, win, ref, () => closed).then((ok) => {
          if (ok && !closed) flashMessage("Copied");
        });
        return;
      }

      void openResult(selected, event.shiftKey, {
        rank: chosen.rank,
        fromGroup: chosen.fromGroup,
        fromLikely: chosen.fromLikely,
        fromMeaning: chosen.fromMeaning,
      });
    }
  }

  function cleanupAfterClose() {
    if (closed) return;
    closed = true;
    searchRunId += 1;
    clearDebounce();
    clearCopyTimer();
    cancelRefresh();
    cancelMeaning();
    clearScoreDetailEl();
    logger.flush();
    searchSession.clearAllCaches();
    preview?.destroy();
    dialog.remove();
    onClose?.();
  }

  function close() {
    if (closed) return;
    if (dialog.open && typeof dialog.close === "function") {
      dialog.close();
    }
    cleanupAfterClose();
  }

  input.addEventListener("input", scheduleSearch);
  dialog.addEventListener("keydown", handleKeydown);
  dialog.addEventListener("click", (event) => {
    // Clicking the native ::backdrop targets the <dialog> element itself.
    if (event.target === dialog) close();
  });
  dialog.addEventListener("close", cleanupAfterClose);

  doc.body.append(dialog);
  if (typeof dialog.showModal === "function") {
    dialog.showModal();
  } else {
    dialog.setAttribute("open", "");
  }
  showSaved();
  input.focus();

  return {
    dialog,
    focus() {
      if (!closed) {
        input.focus();
        input.select?.();
      }
    },
    close,
  };
}
