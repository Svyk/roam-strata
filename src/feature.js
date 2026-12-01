import { frecencyKey, frecencyScores, loadFrecency } from "./frecency.js";
import { createRevealController } from "./reveal.js";
import { createRoamDataAdapter } from "./roam-data.js";
import { createSearchSession } from "./search.js";
import { readSettings } from "./settings.js";
import { createSearchWindow } from "./ui.js";

export const SEARCH_COMMAND_LABEL = "Strata: Search across blocks";

export async function installStrataFeature({ extensionAPI, lifecycle, roamAlphaAPI } = {}) {
  let activeWindow = null;
  let session = null;
  const reveal = createRevealController();

  function resolveRoamApi() {
    return roamAlphaAPI ?? globalThis.window?.roamAlphaAPI ?? globalThis.roamAlphaAPI ?? null;
  }

  function graphName() {
    try {
      return String(resolveRoamApi()?.graph?.name ?? "");
    } catch {
      return "";
    }
  }

  function getStorage() {
    try {
      return globalThis.window?.localStorage ?? globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  }

  function getFrecency() {
    const storage = getStorage();
    if (!storage) return null;
    return frecencyScores(loadFrecency(storage, frecencyKey(graphName())), Date.now());
  }

  function getSession() {
    if (session) return session;
    const api = resolveRoamApi();
    if (!api?.data) {
      throw new Error("Roam data API is unavailable");
    }
    session = createSearchSession({
      adapter: createRoamDataAdapter(api),
      isWindowOpen: () => activeWindow !== null,
      getFrecency,
    });
    return session;
  }

  function closeWindow() {
    if (!activeWindow) return;
    const current = activeWindow;
    activeWindow = null;
    current.close();
  }

  function openWindow() {
    if (activeWindow) {
      activeWindow.focus();
      return activeWindow;
    }
    const api = resolveRoamApi();
    const searchSession = getSession();
    reveal.clear();
    activeWindow = createSearchWindow({
      roamApi: api,
      searchSession,
      getSettings: () => readSettings(extensionAPI),
      storage: getStorage(),
      settingsApi: extensionAPI.settings,
      graphName: graphName(),
      reveal,
      onClose: () => {
        activeWindow = null;
      },
    });
    return activeWindow;
  }

  await lifecycle.command(extensionAPI.ui.commandPalette, {
    label: SEARCH_COMMAND_LABEL,
    callback: () => {
      openWindow();
    },
  });

  lifecycle.add(() => {
    closeWindow();
    reveal.clear();
    if (session) {
      session.clearAllCaches();
      session = null;
    }
  });

  return {
    openWindow,
    closeWindow,
    getSession,
    getSettings: () => readSettings(extensionAPI),
  };
}
