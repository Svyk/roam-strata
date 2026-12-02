import { createStrataExtensionTools, installStrataExtensionTools } from "./ai-tools.js";
import { installStrataFeature } from "./feature.js";
import { createLifecycle } from "./lifecycle.js";
import { createSettingsPanel, initializeSettings } from "./settings.js";

/* global __STRATA_VERSION__ */
const BUILD_VERSION = typeof __STRATA_VERSION__ === "string" ? __STRATA_VERSION__ : null;

let activeLifecycle = null;

function resolveVersion(extension) {
  return BUILD_VERSION || extension?.version || "development";
}

function installVersionFlag(win, version) {
  if (!win) return () => {};
  win.__ROAM_STRATA_VERSION = version;
  return () => {
    if (win.__ROAM_STRATA_VERSION === version) {
      delete win.__ROAM_STRATA_VERSION;
    }
  };
}

function installTestHook(win, runtime) {
  if (!win) return () => {};
  const hook = {
    getSession: () => runtime.getSession(),
    getSettings: () => runtime.getSettings(),
    openWindow: () => runtime.openWindow(),
    closeWindow: () => runtime.closeWindow(),
  };
  win.__STRATA_TEST__ = hook;
  return () => {
    if (win.__STRATA_TEST__ === hook) {
      delete win.__STRATA_TEST__;
    }
  };
}

export async function onload({ extensionAPI, extension }) {
  if (!extensionAPI) throw new TypeError("Roam did not provide extensionAPI");
  if (activeLifecycle) await activeLifecycle.dispose();

  const lifecycle = createLifecycle();
  activeLifecycle = lifecycle;
  const version = resolveVersion(extension);

  try {
    await initializeSettings(extensionAPI);
    await lifecycle.settingsPanel(extensionAPI, createSettingsPanel());
    const runtime = await installStrataFeature({ extensionAPI, lifecycle });

    const win = globalThis.window;
    const registration = createStrataExtensionTools({ runtime, version });
    lifecycle.add(installStrataExtensionTools(win, registration));
    lifecycle.add(installVersionFlag(win, version));
    if (extensionAPI.__test === true) {
      lifecycle.add(installTestHook(win, runtime));
    }

    console.info(`[strata] Loaded v${version}`);
  } catch (error) {
    if (activeLifecycle === lifecycle) activeLifecycle = null;
    await lifecycle.dispose().catch((cleanupError) => console.error(cleanupError));
    throw error;
  }

  // Roam invokes this cleanup immediately before onunload.
  return async () => {
    if (activeLifecycle === lifecycle) activeLifecycle = null;
    await lifecycle.dispose();
  };
}

export async function onunload() {
  const lifecycle = activeLifecycle;
  activeLifecycle = null;
  if (lifecycle) await lifecycle.dispose();
  console.info("[strata] Unloaded");
}

export default { onload, onunload };
