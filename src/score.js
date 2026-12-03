import { unitsForMark } from "./engine.js";

const POINTS_DIVISOR = 100_000;

function pointsForMark(mark) {
  return unitsForMark(mark) / POINTS_DIVISOR;
}

function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function formatPoints(points) {
  if (typeof points !== "number" || !Number.isFinite(points) || points <= 0) return "0";
  const rounded = points.toFixed(3);
  if (rounded === "0.000") return "<0.001";
  return rounded.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
}

export function glyphMetrics(levels) {
  const num = Number(levels);
  const clamped = Number.isFinite(num) ? Math.max(2, Math.min(8, Math.round(num))) : 4;
  const bandPitch = clamped <= 5 ? 4 : (clamped <= 7 ? 3 : 2);
  const chipHeight = clamped <= 5 ? 3 : 2;
  const bands = clamped + 1;
  return {
    levels: clamped,
    bands,
    bandPitch,
    chipHeight,
    height: bands * bandPitch,
  };
}

export function buildScoreModel(item, labels) {
  if (!item || typeof item.points !== "number" || !Number.isFinite(item.points)) {
    return null;
  }
  const termLabels = Array.isArray(labels)
    ? labels
    : (Array.isArray(item.fullTerms) ? item.fullTerms : (Array.isArray(item.terms) ? item.terms : []));
  const marks = Array.isArray(item.marks) ? item.marks : [];
  const hasDrop = Number.isInteger(item.dropIndex)
    && item.dropIndex >= 0
    && item.dropIndex < termLabels.length
    && marks.length === termLabels.length - 1;

  const terms = [];
  let wholeWords = 0;
  let termCount = 0;

  for (let i = 0; i < termLabels.length; i += 1) {
    const label = String(termLabels[i] ?? "");
    if (hasDrop && i === item.dropIndex) {
      terms.push({
        index: i,
        label,
        mark: null,
        points: 0,
        quality: null,
        via: null,
      });
      continue;
    }
    const sub = hasDrop && i > item.dropIndex ? i - 1 : i;
    const rawMark = marks[sub];
    const mark = typeof rawMark === "number" && Number.isFinite(rawMark) ? rawMark : null;
    if (mark === null) {
      terms.push({
        index: i,
        label,
        mark: null,
        points: 0,
        quality: null,
        via: null,
      });
      continue;
    }
    const rawQuality = item.qualities?.[sub];
    const quality = typeof rawQuality === "number" && Number.isFinite(rawQuality) ? rawQuality : null;
    const via = item.viaPageLink?.[sub] ? "link" : (item.viaRef?.[sub] ? "ref" : null);
    termCount += 1;
    if (quality === 3) wholeWords += 1;
    terms.push({
      index: i,
      label,
      mark,
      points: pointsForMark(mark),
      quality,
      via,
    });
  }

  return {
    points: item.points,
    terms,
    ties: {
      wholeWords,
      termCount,
      significance: finiteNumber(item.significance),
      frecency: finiteNumber(item.frecency),
      recency: finiteNumber(item.recency),
    },
    wordForm: Boolean(item.wordForm),
  };
}

function viaPhrase(via) {
  if (via === "ref") return " through a block reference";
  if (via === "link") return " through a page link";
  return "";
}

function levelPhrase(mark, { isPage = false, withIn = false } = {}) {
  if (mark === 0) {
    if (withIn) return isPage ? "in the page title" : "in this block";
    return isPage ? "page title" : "this block";
  }
  if (mark === 1) return "1 level down";
  return `${mark} levels down`;
}

export function formatScoreSummary(score, { isPage = false } = {}) {
  if (!score) return "";
  const ptsText = formatPoints(score.points);
  const unit = ptsText === "1" ? "point" : "points";
  const parts = (score.terms || []).map((term) => {
    if (term.mark === null) return `${term.label} not in this result`;
    const where = `${levelPhrase(term.mark, { isPage, withIn: false })}${viaPhrase(term.via)}`;
    return `${term.label} ${formatPoints(term.points)} (${where})`;
  });
  return `${ptsText} ${unit}: ${parts.join(", ")}`;
}

export function formatScoreDetail(score, { isPage = false } = {}) {
  if (!score) return { header: "", rows: [], tiesLine: "" };
  const ptsText = formatPoints(score.points);
  const unit = ptsText === "1" ? "point" : "points";
  const header = `${ptsText} ${unit} · 1000 per word, ÷10 for each level down${
    score.wordForm ? " · found by another word form" : ""
  }`;

  const rows = (score.terms || []).map((term) => {
    if (term.mark === null) {
      return {
        index: term.index,
        label: term.label,
        pointsText: "—",
        where: "not in this result",
      };
    }
    let where = `${levelPhrase(term.mark, { isPage, withIn: true })}${viaPhrase(term.via)}`;
    if (term.quality === 2) where += " · start of a word";
    else if (term.quality === 1) where += " · inside a word";
    return {
      index: term.index,
      label: term.label,
      pointsText: formatPoints(term.points),
      where,
    };
  });

  const ties = score.ties || {};
  const tieParts = [];
  if (ties.termCount > 0) {
    tieParts.push(`${ties.wholeWords} of ${ties.termCount} whole words`);
  }
  if (ties.significance > 0) {
    const rarity = ties.significance.toFixed(1);
    if (Number(rarity) > 0) tieParts.push(`rarity ${rarity}`);
  }
  if (ties.frecency > 0) {
    tieParts.push("opened recently");
  }
  if (ties.recency > 0) {
    const date = new Date(ties.recency).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
    tieParts.push(`edited ${date}`);
  }

  return {
    header,
    rows,
    tiesLine: tieParts.length > 0 ? `Among equal points: ${tieParts.join(" · ")}` : "",
  };
}
