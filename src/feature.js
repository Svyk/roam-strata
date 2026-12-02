import { frecencyKey, frecencyScores, loadFrecency } from "./frecency.js";
import { clearLog, createSearchLogger, loadLog, logKey, summarizeLog } from "./log.js";
import { createRevealController } from "./reveal.js";
import { createRoamDataAdapter } from "./roam-data.js";
import { createSearchSession } from "./search.js";
import { readSettings } from "./settings.js";
import { createSearchWindow } from "./ui.js";

export const SEARCH_COMMAND_LABEL = "Strata: Search across blocks";
export const COPY_STATS_COMMAND_LABEL = "Strata: Copy search stats";
export const CLEAR_LOG_COMMAND_LABEL = "Strata: Clear search log";

async function copyStatsText(text) {
  const win = globalThis.window;
  if (win?.navigator?.clipboard?.writeText) {
    try {
      await win.navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy execCommand copy.
    }
  }
  const doc = globalThis.document;
  if (!doc?.createElement || !doc.body) return false;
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

  const searchLogger = createSearchLogger({
    getStorage,
    getKey: () => logKey(graphName()),
    isEnabled: () => Boolean(readSettings(extensionAPI).searchLog),
  });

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
      searchLogger,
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

  await lifecycle.command(extensionAPI.ui.commandPalette, {
    label: COPY_STATS_COMMAND_LABEL,
    callback: async () => {
      searchLogger.flush();
      const entries = loadLog(getStorage(), logKey(graphName()));
      await copyStatsText(JSON.stringify(summarizeLog(entries), null, 2));
    },
  });

  await lifecycle.command(extensionAPI.ui.commandPalette, {
    label: CLEAR_LOG_COMMAND_LABEL,
    callback: () => {
      searchLogger.reset();
      clearLog(getStorage(), logKey(graphName()));
    },
  });

  lifecycle.add(() => {
    closeWindow();
    searchLogger.reset();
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
