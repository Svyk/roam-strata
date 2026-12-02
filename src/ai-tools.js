import { isPatternTerm } from "./query.js";
import { isWeakForMeaning, LEAD_LIMIT } from "./search.js";
import { LEVEL_MAX, LEVEL_MIN } from "./settings.js";

export const EXTENSION_TOOLS_KEY = "roam-strata";

export const MAX_GUIDE_LENGTH = 900;
export const MAX_DESCRIPTION_LENGTH = 140;
export const MAX_TEXT_LENGTH = 300;
export const DEFAULT_TOOL_LIMIT = 10;
export const MIN_TOOL_LIMIT = 1;
export const MAX_TOOL_LIMIT = 25;

const DESCRIPTION =
  "Find where search words meet across a block and the blocks under it, when no single block holds them all.";

const TOOL_DESCRIPTION =
  "Search a block and the blocks under it for words spread across the outline, ranked by outline distance.";

const GUIDE =
  'Strata finds where words meet across a block and the blocks under it (block refs count 1 level down), ranked by distance: 1000 pts at mark 0, 100 at 1, 10 at 2, mark 3 = 1 point. Syntax: "phrase", -word, [[Page]]/#tag, -[[Page]], in:[[Page]], and local time filters after:/before:/during:YYYY[-MM[-DD]] or last:Nd/Nw/Nm (window: {from,to}). Results list exact, then word_form (form_total), then via_page_link across non-daily [[Page]] links (link_total). Evidence carries levels_down, via_reference, via_page_link, quality (3 whole, 2 start, 1 inside). Weak searches (0 or <50 pts) return odd_word, likely (<=3), then closest (0 total) or groups (3+ words). 1-edit typos auto-fix (corrected; autocorrect: false disables); suggestions lists other fixes. by_meaning: true adds Roam semantic hits in meaning. levels 2-8; limit 1-25 (10).';

const ALLOWED_PARAMS = new Set(["query", "levels", "limit", "autocorrect", "by_meaning"]);

function clipText(value, maxLen = MAX_TEXT_LENGTH) {
  const text = String(value ?? "");
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

function validateArgs(args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return { ok: false, error: "Arguments must be an object." };
  }

  for (const key of Object.keys(args)) {
    if (!ALLOWED_PARAMS.has(key)) {
      return { ok: false, error: `Unknown parameter: ${key}` };
    }
  }

  if (typeof args.query !== "string" || args.query.trim().length === 0) {
    return { ok: false, error: "query must be a non-empty string." };
  }

  let levels = null;
  if (args.levels !== undefined) {
    if (
      typeof args.levels !== "number"
      || !Number.isInteger(args.levels)
      || args.levels < LEVEL_MIN
      || args.levels > LEVEL_MAX
    ) {
      return {
        ok: false,
        error: `levels must be an integer from ${LEVEL_MIN} to ${LEVEL_MAX}.`,
      };
    }
    levels = args.levels;
  }

  let limit = DEFAULT_TOOL_LIMIT;
  if (args.limit !== undefined) {
    if (
      typeof args.limit !== "number"
      || !Number.isInteger(args.limit)
      || args.limit < MIN_TOOL_LIMIT
      || args.limit > MAX_TOOL_LIMIT
    ) {
      return {
        ok: false,
        error: `limit must be an integer from ${MIN_TOOL_LIMIT} to ${MAX_TOOL_LIMIT}.`,
      };
    }
    limit = args.limit;
  }

  let autocorrect = true;
  if (args.autocorrect !== undefined) {
    if (typeof args.autocorrect !== "boolean") {
      return { ok: false, error: "autocorrect must be a boolean." };
    }
    autocorrect = args.autocorrect;
  }

  let byMeaning = false;
  if (args.by_meaning !== undefined) {
    if (typeof args.by_meaning !== "boolean") {
      return { ok: false, error: "by_meaning must be a boolean." };
    }
    byMeaning = args.by_meaning;
  }

  return { ok: true, query: args.query, levels, limit, autocorrect, byMeaning };
}

function formatMeaningResult(item) {
  return {
    uid: item.uid,
    type: item.isPage ? "page" : "block",
    page: clipText(item.pageTitle),
    path: (item.path || []).map((step) => clipText(step.text)),
    text: clipText(item.text),
  };
}

function formatResult(item) {
  return {
    ...(item.wordForm ? { word_form: true } : {}),
    ...(item.viaPageLink ? { via_page_link: true } : {}),
    uid: item.uid,
    type: item.isPage ? "page" : "block",
    page: clipText(item.pageTitle),
    path: (item.path || []).map((step) => clipText(step.text)),
    text: clipText(item.text),
    points: item.points,
    evidence: (item.evidence || []).map((ev) => ({
      uid: ev.uid,
      text: clipText(ev.text),
      levels_down: ev.mark,
      terms: (ev.terms || []).map((t) => (isPatternTerm(t) ? t.pattern : t)),
      via_reference: Boolean(ev.viaRef),
      ...(ev.viaPageLink ? { via_page_link: true } : {}),
      quality: ev.quality ?? null,
    })),
  };
}

function createSearchTool(runtime) {
  return {
    name: "strata_search",
    description: TOOL_DESCRIPTION,
    readOnly: true,
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: 'Search words, "exact phrases", -excluded terms, [[Page]] or #tag links, -[[Page]] to leave out a page and what it references, in:[[Page]] to scope to a page, and time filters after:/before:/during:/last:.',
        },
        levels: {
          type: "integer",
          minimum: LEVEL_MIN,
          maximum: LEVEL_MAX,
          description: "Maximum levels below a result to search (2 to 8). Defaults to the Levels setting.",
        },
        limit: {
          type: "integer",
          minimum: MIN_TOOL_LIMIT,
          maximum: MAX_TOOL_LIMIT,
          default: DEFAULT_TOOL_LIMIT,
          description: "Maximum number of results to return (1 to 25, default 10).",
        },
        autocorrect: {
          type: "boolean",
          default: true,
          description: "Auto-apply 1-edit typo fixes for missing words (default true).",
        },
        by_meaning: {
          type: "boolean",
          default: false,
          description: "Also query Roam semantic search (costs one network call) and return filtered hits in meaning.",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
    async execute(args) {
      const checked = validateArgs(args);
      if (!checked.ok) return checked;

      if (!runtime || typeof runtime.getSession !== "function") {
        return { ok: false, error: "Strata is not running." };
      }

      try {
        const settings = typeof runtime.getSettings === "function"
          ? runtime.getSettings()
          : {
            levels: 4,
            searchCode: false,
            followRefs: true,
            followPageLinks: true,
            hiddenBranches: [],
            wordForms: true,
          };
        const levels = checked.levels ?? settings.levels;
        const session = runtime.getSession();
        const response = await session.search(checked.query, {
          maxLevels: levels,
          searchCode: settings.searchCode,
          followRefs: settings.followRefs ?? true,
          followPageLinks: settings.followPageLinks ?? true,
          hiddenBranches: settings.hiddenBranches ?? [],
          wordForms: settings.wordForms ?? true,
          autocorrect: checked.autocorrect,
          byMeaning: checked.byMeaning,
          frecency: false,
          limit: checked.limit,
          standalone: true,
        });

        let suggestions = {};
        if (typeof session.suggest === "function" && !response.cancelled && (response.missing || []).length > 0) {
          const suggested = await session.suggest(response.query, { standalone: true });
          if (suggested && !suggested.cancelled) suggestions = { ...suggested.suggestions };
        }

        const isClosest = Boolean(response.closest);
        const total = isClosest ? 0 : response.total;
        const payload = {
          ok: true,
          query: {
            include: [...response.query.include],
            exclude: [...response.query.exclude],
            ignored: [...response.query.ignored],
          },
          levels,
          total,
          form_total: isClosest ? 0 : (response.formTotal ?? 0),
          link_total: isClosest ? 0 : (response.linkTotal ?? 0),
          missing: [...(response.missingTerms || [])],
          scopes: [...(response.scopes || [])],
          hidden: [...(response.hidden || [])],
          corrected: { ...(response.corrected || {}) },
          suggestions,
          results: isClosest ? [] : response.results.map(formatResult),
        };
        if (response.window) {
          payload.window = { from: response.window.from, to: response.window.to };
        }
        if (response.query.refInclude?.length > 0) payload.query.refs = [...response.query.refInclude];
        if (response.query.refExclude?.length > 0) payload.query.exclude_refs = [...response.query.refExclude];
        if (response.missingScopes?.length > 0) {
          payload.missing_scopes = [...response.missingScopes];
        }
        const isWeak = total === 0 || Boolean(response.weak) || isWeakForMeaning(response);
        if (isWeak) {
          payload.odd_word = response.oddWord?.term ?? null;
          payload.likely = (response.likely || []).slice(0, LEAD_LIMIT).map((item) => ({
            ...formatResult(item),
            ...(item.without ? { without: item.without } : {}),
          }));
        }
        if (total === 0) {
          payload.closest = isClosest
            ? response.results.map((item) => ({ ...formatResult(item), without: item.without }))
            : [];
        } else if (response.weak) {
          payload.groups = (response.groups || []).map((group) => ({
            without: group.without,
            results: group.results.map(formatResult),
          }));
        }
        if (checked.byMeaning) {
          payload.meaning = Array.isArray(response.meaning)
            ? response.meaning.map(formatMeaningResult)
            : [];
        }
        return payload;
      } catch (error) {
        return { ok: false, error: String(error?.message || error) };
      }
    },
  };
}

export function createStrataExtensionTools({ runtime, version }) {
  return {
    name: "Strata",
    version,
    description: DESCRIPTION,
    group: "Search",
    guide: GUIDE,
    tools: [createSearchTool(runtime)],
  };
}

export function installStrataExtensionTools(win, registration) {
  if (!win) return () => {};
  const registry = (win.RoamExtensionTools = win.RoamExtensionTools || {});
  registry[EXTENSION_TOOLS_KEY] = registration;
  return () => {
    if (win.RoamExtensionTools?.[EXTENSION_TOOLS_KEY] === registration) {
      delete win.RoamExtensionTools[EXTENSION_TOOLS_KEY];
    }
  };
}
