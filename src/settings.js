export const SETTING_IDS = Object.freeze({
  levels: "levels",
  searchCode: "search-code",
  preview: "preview",
  followRefs: "follow-refs",
  hiddenBranches: "hidden-branches",
  reveal: "reveal",
  wordForms: "word-forms",
  searchLog: "search-log",
  followPageLinks: "follow-page-links",
  searchByMeaning: "search-by-meaning",
  showScores: "show-scores",
});

export const SETTING_DEFAULTS = Object.freeze({
  levels: 4,
  searchCode: false,
  preview: true,
  followRefs: true,
  hiddenBranches: "",
  reveal: true,
  wordForms: true,
  searchLog: false,
  followPageLinks: true,
  searchByMeaning: true,
  showScores: true,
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

// Titles separated by commas; a [[Title, with comma]] token keeps its comma.
export function parseHiddenBranches(raw) {
  if (typeof raw !== "string" || raw.trim().length === 0) return [];
  const titles = [];
  const seen = new Set();
  const add = (title) => {
    const clean = title.trim();
    if (clean.length === 0 || seen.has(clean)) return;
    seen.add(clean);
    titles.push(clean);
  };

  let i = 0;
  const length = raw.length;
  while (i < length) {
    while (i < length && (raw[i] === "," || /\s/.test(raw[i]))) i += 1;
    if (i >= length) break;
    if (raw.startsWith("[[", i)) {
      let depth = 1;
      let j = i + 2;
      while (j < length && depth > 0) {
        if (raw.startsWith("[[", j)) {
          depth += 1;
          j += 2;
        } else if (raw.startsWith("]]", j)) {
          depth -= 1;
          j += 2;
        } else {
          j += 1;
        }
      }
      if (depth === 0) {
        add(raw.slice(i + 2, j - 2));
        i = j;
        continue;
      }
    }
    let j = i;
    while (j < length && raw[j] !== ",") j += 1;
    add(raw.slice(i, j));
    i = j;
  }
  return titles;
}

export function readSettings(extensionAPI) {
  const get = (id) => extensionAPI?.settings?.get?.(id) ?? null;
  const rawLevels = get(SETTING_IDS.levels);
  const rawSearchCode = get(SETTING_IDS.searchCode);
  const rawPreview = get(SETTING_IDS.preview);
  const rawFollowRefs = get(SETTING_IDS.followRefs);
  const rawHiddenBranches = get(SETTING_IDS.hiddenBranches);
  const rawReveal = get(SETTING_IDS.reveal);
  const rawWordForms = get(SETTING_IDS.wordForms);
  const rawSearchLog = get(SETTING_IDS.searchLog);
  const rawFollowPageLinks = get(SETTING_IDS.followPageLinks);
  const rawSearchByMeaning = get(SETTING_IDS.searchByMeaning);
  const rawShowScores = get(SETTING_IDS.showScores);

  return {
    levels: parseLevels(rawLevels, SETTING_DEFAULTS.levels),
    searchCode: rawSearchCode == null ? SETTING_DEFAULTS.searchCode : Boolean(rawSearchCode),
    preview: rawPreview == null ? SETTING_DEFAULTS.preview : Boolean(rawPreview),
    followRefs: rawFollowRefs == null ? SETTING_DEFAULTS.followRefs : Boolean(rawFollowRefs),
    hiddenBranches: parseHiddenBranches(rawHiddenBranches),
    reveal: rawReveal == null ? SETTING_DEFAULTS.reveal : Boolean(rawReveal),
    wordForms: rawWordForms == null ? SETTING_DEFAULTS.wordForms : Boolean(rawWordForms),
    searchLog: rawSearchLog == null ? SETTING_DEFAULTS.searchLog : Boolean(rawSearchLog),
    followPageLinks: rawFollowPageLinks == null ? SETTING_DEFAULTS.followPageLinks : Boolean(rawFollowPageLinks),
    searchByMeaning: rawSearchByMeaning == null ? SETTING_DEFAULTS.searchByMeaning : Boolean(rawSearchByMeaning),
    showScores: rawShowScores == null ? SETTING_DEFAULTS.showScores : Boolean(rawShowScores),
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
  if (extensionAPI.settings.get(SETTING_IDS.followRefs) == null) {
    await extensionAPI.settings.set(SETTING_IDS.followRefs, SETTING_DEFAULTS.followRefs);
  }
  if (extensionAPI.settings.get(SETTING_IDS.hiddenBranches) == null) {
    await extensionAPI.settings.set(SETTING_IDS.hiddenBranches, SETTING_DEFAULTS.hiddenBranches);
  }
  if (extensionAPI.settings.get(SETTING_IDS.reveal) == null) {
    await extensionAPI.settings.set(SETTING_IDS.reveal, SETTING_DEFAULTS.reveal);
  }
  if (extensionAPI.settings.get(SETTING_IDS.wordForms) == null) {
    await extensionAPI.settings.set(SETTING_IDS.wordForms, SETTING_DEFAULTS.wordForms);
  }
  if (extensionAPI.settings.get(SETTING_IDS.searchLog) == null) {
    await extensionAPI.settings.set(SETTING_IDS.searchLog, SETTING_DEFAULTS.searchLog);
  }
  if (extensionAPI.settings.get(SETTING_IDS.followPageLinks) == null) {
    await extensionAPI.settings.set(SETTING_IDS.followPageLinks, SETTING_DEFAULTS.followPageLinks);
  }
  if (extensionAPI.settings.get(SETTING_IDS.searchByMeaning) == null) {
    await extensionAPI.settings.set(SETTING_IDS.searchByMeaning, SETTING_DEFAULTS.searchByMeaning);
  }
  if (extensionAPI.settings.get(SETTING_IDS.showScores) == null) {
    await extensionAPI.settings.set(SETTING_IDS.showScores, SETTING_DEFAULTS.showScores);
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
      {
        id: SETTING_IDS.followRefs,
        name: "Follow block references",
        description: "Count a referenced block as one level below the block that references it.",
        action: {
          type: "switch",
        },
      },
      {
        id: SETTING_IDS.hiddenBranches,
        name: "Hidden branches",
        description: "Page titles whose blocks and the blocks that reference them stay out of results, separated by commas. Use [[Title, with comma]] for a comma in a title.",
        action: {
          type: "input",
          placeholder: "Private, [[Journal, old]]",
        },
      },
      {
        id: SETTING_IDS.reveal,
        name: "Unfold to show findings",
        description: "When you open a result, unfold the blocks that hold the findings and flash each word.",
        action: {
          type: "switch",
        },
      },
      {
        id: SETTING_IDS.wordForms,
        name: "Match other word forms",
        description: "When a word is typed in another form, also show results with its stem, after the exact ones.",
        action: {
          type: "switch",
        },
      },
      {
        id: SETTING_IDS.searchLog,
        name: "Keep a private search log",
        description: "Record anonymous search counts and open ranks in this browser only. No query text, block ids or titles are stored.",
        action: {
          type: "switch",
        },
      },
      {
        id: SETTING_IDS.followPageLinks,
        name: "Follow page links",
        description: "Also find words across non-daily pages linked with [[Page]] (up to 50 links), after exact and word-form results.",
        action: {
          type: "switch",
        },
      },
      {
        id: SETTING_IDS.searchByMeaning,
        name: "Search by meaning",
        description: "After typing settles, show Roam semantic search hits in a By meaning section (at the top on weak or empty searches, otherwise below the first 10 results).",
        action: {
          type: "switch",
        },
      },
      {
        id: SETTING_IDS.showScores,
        name: "Show scores",
        description: "Show each result's score glyph and points, and allow opening the score breakdown with Alt+S or a click.",
        action: {
          type: "switch",
        },
      },
    ],
  };
}
