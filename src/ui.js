import { createPreviewController } from "./preview.js";
import { highlightSegments, snippetWindow, truncatePath } from "./view.js";

const DEBOUNCE_MS = 200;
const PAGE_JUMP = 8;
const MAX_EVIDENCE_LINES = 3;
const PLACEHOLDER = "Words in a block or in the blocks under it";
const HINT_TEXT = '"exact phrase"  ·  -exclude  ·  ↵ open  ·  ⇧↵ sidebar  ·  ⌥↵ copy ref  ·  ⌥↓ next match';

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

export function createSearchWindow({
  doc = globalThis.document,
  win = globalThis.window,
  roamApi,
  searchSession,
  getSettings,
  onClose,
}) {
  const settings = getSettings();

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

  const previewMount = doc.createElement("div");
  previewMount.className = "strata-preview-mount";
  previewMount.inert = true;
  previewMount.setAttribute("inert", "");
  previewWrap.append(previewCounter, previewMount);

  body.append(listEl, previewWrap);
  shell.append(header, body);
  dialog.append(shell);

  const preview = settings.preview
    ? createPreviewController({
      roamApi,
      mountEl: previewMount,
      scrollEl: previewWrap,
      counterEl: previewCounter,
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
  let results = [];
  let rowElements = [];
  let activeTerms = [];
  let hasMore = false;
  let loadMoreFn = null;
  let moreRowEl = null;
  let selectedIndex = -1;
  let statusState = { kind: "hint", text: HINT_TEXT };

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
    const { include, exclude, ignored, total, closest } = statusState;

    for (let i = 0; i < include.length; i += 1) {
      if (i > 0) statusEl.append(doc.createTextNode(" "));
      const span = doc.createElement("span");
      span.className = `strata-mark strata-t${i % 8}`;
      span.textContent = include[i];
      statusEl.append(span);
    }

    const prefix = include.length > 0 ? " · " : "";
    const countText = closest
      ? `${prefix}0 results · ${total} close`
      : `${prefix}${total} ${total === 1 ? "result" : "results"}`;
    statusEl.append(doc.createTextNode(countText));

    if (exclude.length > 0) {
      statusEl.append(doc.createTextNode(" · "));
      for (let i = 0; i < exclude.length; i += 1) {
        if (i > 0) statusEl.append(doc.createTextNode(" "));
        const ex = doc.createElement("span");
        ex.className = "strata-legend-exclude";
        ex.textContent = `-${exclude[i]}`;
        statusEl.append(ex);
      }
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

  function setQueryStatus({ include, exclude, ignored, total, closest }) {
    clearCopyTimer();
    statusState = {
      kind: "query",
      include: [...include],
      exclude: [...exclude],
      ignored: [...ignored],
      total,
      closest: Boolean(closest),
    };
    renderStatus();
  }

  function flashCopied() {
    clearCopyTimer();
    statusEl.className = "strata-status";
    statusEl.replaceChildren();
    statusEl.textContent = "Copied";
    copyTimer = globalThis.setTimeout(() => {
      copyTimer = null;
      if (!closed) renderStatus();
    }, 1500);
  }

  function totalSelectableRows() {
    return results.length + (hasMore ? 1 : 0);
  }

  function updateSelection(nextIndex, { scroll = false } = {}) {
    const count = totalSelectableRows();
    if (count === 0) {
      selectedIndex = -1;
      preview?.clear();
      return;
    }
    const clamped = Math.max(0, Math.min(count - 1, nextIndex));
    if (clamped === selectedIndex) return;

    if (selectedIndex >= 0) {
      const prevEl = selectedIndex < rowElements.length ? rowElements[selectedIndex] : moreRowEl;
      if (prevEl) {
        prevEl.classList.remove("strata-row-selected");
        prevEl.setAttribute("aria-selected", "false");
      }
    }

    selectedIndex = clamped;
    const nextEl = selectedIndex < rowElements.length ? rowElements[selectedIndex] : moreRowEl;
    if (nextEl) {
      nextEl.classList.add("strata-row-selected");
      nextEl.setAttribute("aria-selected", "true");
      if (scroll && typeof nextEl.scrollIntoView === "function") {
        nextEl.scrollIntoView({ block: "nearest" });
      }
    }

    if (selectedIndex < results.length) {
      preview?.show(results[selectedIndex], activeTerms);
    } else {
      preview?.clear();
    }
  }

  function createRowElement(result, index) {
    const row = doc.createElement("div");
    row.className = "strata-row";
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", "false");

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
      row.append(pathEl);
    }

    const lineMaxLen = settings.preview ? 156 : 280;
    const evMaxLen = settings.preview ? 72 : 120;

    const lineEl = doc.createElement("div");
    lineEl.className = "strata-line";
    const snippet = snippetWindow(result.text, activeTerms, lineMaxLen);
    appendHighlighted(doc, lineEl, snippet, activeTerms);
    row.append(lineEl);

    if (result.evidence && result.evidence.length > 0) {
      const shown = result.evidence.slice(0, MAX_EVIDENCE_LINES);
      for (const ev of shown) {
        const depth = Math.min(4, Math.max(1, ev.mark));
        const evEl = doc.createElement("div");
        evEl.className = `strata-evidence strata-evidence-d${depth}`;

        const arrow = doc.createElement("span");
        arrow.className = "strata-evidence-arrow";
        arrow.textContent = ev.viaRef ? "↗" : "↳";

        const evText = doc.createElement("span");
        evText.className = "strata-evidence-text";
        const evSnippet = snippetWindow(ev.text, ev.terms, evMaxLen);
        appendHighlighted(doc, evText, evSnippet, activeTerms);

        evEl.append(arrow, evText);
        evEl.addEventListener("click", (event) => {
          event.stopPropagation();
          if (!ev?.uid) return;
          openTarget(roamApi, { uid: ev.uid, isPage: false }, event.shiftKey);
          close();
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
      updateSelection(index, { scroll: false });
    });

    row.addEventListener("click", (event) => {
      if (!result?.uid) return;
      openTarget(roamApi, result, event.shiftKey);
      close();
    });

    return row;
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
      updateSelection(results.length, { scroll: false });
    });
    btn.addEventListener("click", () => {
      void handleLoadMore();
    });
    moreRowEl = btn;
    listEl.append(btn);
  }

  async function handleLoadMore() {
    if (!loadMoreFn || !hasMore || closed || loadingMore) return;
    loadingMore = true;
    const myRunId = searchRunId;
    const prevCount = results.length;
    try {
      const next = await loadMoreFn();
      if (closed || myRunId !== searchRunId || next.cancelled || next.busy) return;

      const onMore = selectedIndex === prevCount;
      if (moreRowEl) {
        moreRowEl.remove();
        moreRowEl = null;
      }

      const fragment = doc.createDocumentFragment();
      for (const item of next.results) {
        const idx = results.length;
        results.push(item);
        const rowEl = createRowElement(item, idx);
        rowElements.push(rowEl);
        fragment.append(rowEl);
      }
      listEl.append(fragment);
      hasMore = next.hasMore;
      if (typeof next.total === "number" && statusState.kind === "query") {
        statusState.total = next.total;
        renderStatus();
      }
      renderMoreRow();

      if (onMore) {
        selectedIndex = -1;
        updateSelection(prevCount, { scroll: true });
      } else if (!hasMore && selectedIndex >= results.length && results.length > 0) {
        selectedIndex = -1;
        updateSelection(results.length - 1, { scroll: true });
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
    listEl.replaceChildren();
    rowElements = [];
    moreRowEl = null;
    selectedIndex = -1;
    preview?.clear();
    if (message) {
      const emptyEl = doc.createElement("div");
      emptyEl.className = "strata-empty";
      emptyEl.textContent = message;
      listEl.append(emptyEl);
    }
  }

  function renderResults(response) {
    results = [...response.results];
    activeTerms = response.query.include;
    hasMore = response.hasMore;
    loadMoreFn = response.loadMore;

    const ignoredSuffix = response.query.ignored.length > 0
      ? `ignored: ${response.query.ignored.join(", ")}`
      : "";

    if (response.query.include.length === 0) {
      if (response.query.exclude.length > 0) {
        setQueryStatus({
          include: [],
          exclude: response.query.exclude,
          ignored: response.query.ignored,
          total: 0,
          closest: false,
        });
      } else {
        setStatus(ignoredSuffix || HINT_TEXT, !ignoredSuffix);
      }
      renderEmptyMessage("");
      return;
    }

    if (response.total === 0) {
      const reason = response.missingTerms.length > 0
        ? `No block or page has "${response.missingTerms[0]}".`
        : `These words never meet within ${response.levels} levels.`;
      setQueryStatus({
        include: response.query.include,
        exclude: response.query.exclude,
        ignored: response.query.ignored,
        total: 0,
        closest: false,
      });
      renderEmptyMessage(reason);
      return;
    }

    setQueryStatus({
      include: response.query.include,
      exclude: response.query.exclude,
      ignored: response.query.ignored,
      total: response.total,
      closest: Boolean(response.closest),
    });

    listEl.replaceChildren();
    rowElements = [];
    moreRowEl = null;
    selectedIndex = -1;

    const fragment = doc.createDocumentFragment();
    if (response.closest) {
      const heading = doc.createElement("div");
      heading.className = "strata-closest-heading";
      heading.textContent = response.missingTerms.length === 1
        ? `No block or page has "${response.missingTerms[0]}". Without it:`
        : `No block gathers all ${response.query.include.length} words. Closest, each missing one:`;
      fragment.append(heading);
    }

    for (let i = 0; i < results.length; i += 1) {
      const rowEl = createRowElement(results[i], i);
      rowElements.push(rowEl);
      fragment.append(rowEl);
    }
    listEl.append(fragment);
    renderMoreRow();
    updateSelection(0, { scroll: false });
  }

  async function runSearch(queryText) {
    clearDebounce();
    const myRunId = ++searchRunId;
    loadingMore = false;
    const trimmed = queryText.trim();
    if (!trimmed) {
      searchSession.cancel();
      inFlight = false;
      results = [];
      hasMore = false;
      loadMoreFn = null;
      setStatus(HINT_TEXT, true);
      renderEmptyMessage("");
      return;
    }

    inFlight = true;
    const currentSettings = getSettings();
    try {
      const response = await searchSession.search(queryText, {
        maxLevels: currentSettings.levels,
        searchCode: currentSettings.searchCode,
        followRefs: currentSettings.followRefs,
      });
      if (closed || myRunId !== searchRunId || response.cancelled) return;
      inFlight = false;
      renderResults(response);
    } catch (error) {
      if (closed || myRunId !== searchRunId) return;
      inFlight = false;
      setStatus("Search failed");
      renderEmptyMessage(String(error?.message || error));
    }
  }

  function scheduleSearch() {
    clearDebounce();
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
    if (event.isComposing || event.keyCode === 229) return;

    if (event.key === "Escape") {
      event.preventDefault();
      close();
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

      if (selectedIndex === results.length && hasMore) {
        void handleLoadMore();
        return;
      }

      const selected = results[selectedIndex];
      if (!selected || !selected.uid) return;

      if (event.altKey) {
        const ref = selected.isPage ? `[[${selected.text}]]` : `((${selected.uid}))`;
        void copyText(doc, win, ref, () => closed).then((ok) => {
          if (ok && !closed) flashCopied();
        });
        return;
      }

      openTarget(roamApi, selected, event.shiftKey);
      close();
    }
  }

  function cleanupAfterClose() {
    if (closed) return;
    closed = true;
    searchRunId += 1;
    clearDebounce();
    clearCopyTimer();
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
