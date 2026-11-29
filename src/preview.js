export const PREVIEW_DELAY_MS = 150;

function clearChildren(el) {
  if (!el) return;
  if (typeof el.replaceChildren === "function") {
    el.replaceChildren();
    return;
  }
  while (el.firstChild) el.firstChild.remove();
}

export function createPreviewController({ roamApi, mountEl, delayMs = PREVIEW_DELAY_MS }) {
  let timerId = null;
  let mountedUid = null;
  let pendingUid = null;
  let generation = 0;
  let destroyed = false;

  if (mountEl) {
    mountEl.inert = true;
    mountEl.setAttribute?.("inert", "");
  }

  function unmountCurrent() {
    if (mountedUid !== null && mountEl) {
      mountedUid = null;
      try {
        const res = roamApi?.ui?.components?.unmountNode?.({ el: mountEl });
        if (res && typeof res.catch === "function") res.catch(() => {});
      } catch {
        // Ignore host unmount failures during teardown.
      }
    }
    clearChildren(mountEl);
  }

  function cancelTimer() {
    if (timerId !== null) {
      globalThis.clearTimeout(timerId);
      timerId = null;
    }
    pendingUid = null;
  }

  function clear() {
    generation += 1;
    cancelTimer();
    unmountCurrent();
  }

  function show(result) {
    if (destroyed || !mountEl) return;
    if (!result || !result.uid) {
      clear();
      return;
    }
    if (result.uid === mountedUid && timerId === null) return;
    if (result.uid === pendingUid) return;

    cancelTimer();
    pendingUid = result.uid;
    const myGen = ++generation;

    timerId = globalThis.setTimeout(() => {
      timerId = null;
      pendingUid = null;
      if (destroyed || myGen !== generation) return;

      unmountCurrent();

      const components = roamApi?.ui?.components;
      if (!components) return;

      mountedUid = result.uid;
      try {
        const renderPromise = result.isPage
          ? components.renderPage({ uid: result.uid, el: mountEl, "hide-mentions?": true })
          : components.renderBlock({
            uid: result.uid,
            el: mountEl,
            "open?": true,
            "zoom-path?": true,
          });
        if (renderPromise && typeof renderPromise.then === "function") {
          renderPromise.then(() => {
            if (destroyed || myGen !== generation) {
              try {
                roamApi?.ui?.components?.unmountNode?.({ el: mountEl });
              } catch {
                // Ignore late cleanup errors.
              }
              if (destroyed) clearChildren(mountEl);
            }
          }).catch(() => {});
        }
      } catch {
        mountedUid = null;
      }
    }, delayMs);
  }

  function destroy() {
    destroyed = true;
    clear();
  }

  return { show, clear, destroy };
}
