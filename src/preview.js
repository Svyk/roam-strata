export const PREVIEW_DELAY_MS = 150;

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

export function createPreviewController({
  roamApi,
  mountEl,
  delayMs = PREVIEW_DELAY_MS,
  doc = null,
}) {
  let timerId = null;
  let mountedUid = null;
  let mountedHost = null;
  let pendingUid = null;
  let generation = 0;
  let destroyed = false;

  if (mountEl) {
    mountEl.inert = true;
    mountEl.setAttribute?.("inert", "");
  }

  function createHost() {
    const ownerDoc = doc || mountEl?.ownerDocument || globalThis.document;
    if (!ownerDoc || typeof ownerDoc.createElement !== "function") return null;
    return ownerDoc.createElement("div");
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
    const host = mountedHost;
    mountedHost = null;
    mountedUid = null;
    if (host) unmountHost(host);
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

      const host = createHost();
      if (!host) return;
      appendChild(mountEl, host);

      mountedUid = result.uid;
      mountedHost = host;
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
                mountedHost = null;
                mountedUid = null;
              }
              unmountHost(host);
            }
          }, () => {
            if (mountedHost === host) {
              mountedHost = null;
              mountedUid = null;
            }
            unmountHost(host);
          }).catch(() => {});
        }
      } catch {
        if (mountedHost === host) {
          mountedHost = null;
          mountedUid = null;
        }
        unmountHost(host);
      }
    }, delayMs);
  }

  function destroy() {
    destroyed = true;
    clear();
  }

  return { show, clear, destroy };
}
