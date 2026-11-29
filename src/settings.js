export const SETTING_IDS = Object.freeze({
  levels: "levels",
  searchCode: "search-code",
  preview: "preview",
});

export const SETTING_DEFAULTS = Object.freeze({
  levels: 4,
  searchCode: false,
  preview: true,
});

export const LEVEL_MIN = 2;
export const LEVEL_MAX = 8;

export const LEVEL_ITEMS = Object.freeze(["2", "3", "4", "5", "6", "7", "8"]);

export function parseLevels(raw, fallback = SETTING_DEFAULTS.levels) {
  if (raw == null || raw === "") return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(LEVEL_MAX, Math.max(LEVEL_MIN, parsed));
}

export function readSettings(extensionAPI) {
  const get = (id) => extensionAPI?.settings?.get?.(id) ?? null;
  const rawLevels = get(SETTING_IDS.levels);
  const rawSearchCode = get(SETTING_IDS.searchCode);
  const rawPreview = get(SETTING_IDS.preview);

  return {
    levels: parseLevels(rawLevels, SETTING_DEFAULTS.levels),
    searchCode: rawSearchCode == null ? SETTING_DEFAULTS.searchCode : Boolean(rawSearchCode),
    preview: rawPreview == null ? SETTING_DEFAULTS.preview : Boolean(rawPreview),
  };
}

export async function initializeSettings(extensionAPI) {
  if (extensionAPI.settings.canSet === false) return;

  if (extensionAPI.settings.get(SETTING_IDS.levels) == null) {
    await extensionAPI.settings.set(SETTING_IDS.levels, String(SETTING_DEFAULTS.levels));
  }
  if (extensionAPI.settings.get(SETTING_IDS.searchCode) == null) {
    await extensionAPI.settings.set(SETTING_IDS.searchCode, SETTING_DEFAULTS.searchCode);
  }
  if (extensionAPI.settings.get(SETTING_IDS.preview) == null) {
    await extensionAPI.settings.set(SETTING_IDS.preview, SETTING_DEFAULTS.preview);
  }
}

export function createSettingsPanel() {
  return {
    tabTitle: "Strata",
    settings: [
      {
        id: SETTING_IDS.levels,
        name: "Levels",
        description: "Maximum depth below a result where search terms can meet (2 to 8).",
        action: {
          type: "select",
          items: [...LEVEL_ITEMS],
        },
      },
      {
        id: SETTING_IDS.searchCode,
        name: "Search code blocks",
        description: "Include fenced code blocks in search results.",
        action: {
          type: "switch",
        },
      },
      {
        id: SETTING_IDS.preview,
        name: "Preview",
        description: "Show a read-only preview of the selected result.",
        action: {
          type: "switch",
        },
      },
    ],
  };
}
