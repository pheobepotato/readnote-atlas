var ReadnoteTranscript = (() => {
  const DISPLAY_MODES = Object.freeze(["bilingual", "off"]);
  const DEFAULT_DISPLAY_MODE = "bilingual";
  const DISPLAY_MODE_STORAGE_KEY = "readnote_bilingual_modes_by_video";
  const LIMITS = Object.freeze({
    minChars: 60,
    idealChars: 180,
    maxChars: 320,
    maxSeconds: 20,
  });

  function needsCaptionRefresh(cached) {
    if (!["player", "youtube"].includes(cached?.transcriptSource)) return false;
    return !cached.captionTimingVersion || (!cached.captionSelectionVersion &&
      !/^en(-|$)/i.test(cached.transcriptLanguage || ""));
  }

  function normalizeText(text) {
    return String(text || "")
      .replace(/\s+/g, " ")
      .replace(/([\u3400-\u9fff])\s+([\u3400-\u9fff])/g, "$1$2")
      .replace(/([，。；：！？])\s+(?=[\u3400-\u9fff])/g, "$1")
      .replace(/\s+([,.;:!?，。；：！？])/g, "$1")
      .trim();
  }

  function groupingReport(entries, limits = LIMITS) {
    if (!Array.isArray(entries) || entries.length === 0) return [];
    const pieces = [];

    entries.forEach((entry, entryIndex) => {
      const text = normalizeText(entry?.text);
      if (!text) return;
      const start = Number.isFinite(Number(entry.start)) ? Number(entry.start) : 0;
      const duration = Math.max(0, Number(entry.duration) || 0);
      const sentenceParts = text.match(/[^.!?。！？]+(?:[.!?。！？]+["')\]”’）】」』]*|$)/g) || [text];
      let consumedChars = 0;

      sentenceParts.forEach((sentencePart) => {
        const cleanPart = normalizeText(sentencePart);
        if (!cleanPart) return;
        const ratio = text.length ? Math.min(1, consumedChars / text.length) : 0;
        const endRatio = text.length ? Math.min(1, (consumedChars + cleanPart.length) / text.length) : 1;
        pieces.push({
          text: cleanPart,
          start: start + duration * ratio,
          end: start + duration * endRatio,
          semanticEnd: /[.!?。！？]["')\]”’）】」』]*$/.test(cleanPart),
          sourceOrder: `${entryIndex}:${pieces.length}`,
        });
        consumedChars += cleanPart.length + 1;
      });
    });

    const grouped = [];
    const diagnostics = [];
    let current = null;
    const flush = (trigger) => {
      if (!current || !current.text.trim()) return;
      const index = grouped.length;
      const text = normalizeText(current.text);
      grouped.push({
        id: `segment-${index}-${Math.round(current.start * 1000)}`,
        start: current.start,
        text,
      });
      diagnostics.push({
        id: grouped[index].id,
        chars: text.length,
        duration: Math.max(0, current.end - current.start),
        trigger,
        semanticEnd: current.semanticEnd,
      });
      current = null;
    };

    pieces.forEach((piece) => {
      if (!current) current = { start: piece.start, end: piece.end, text: "", semanticEnd: false };
      current.text = normalizeText(`${current.text} ${piece.text}`);
      current.end = Math.max(current.end, piece.end);
      current.semanticEnd = piece.semanticEnd;
      const elapsed = Math.max(0, piece.start - current.start);
      const comfortablySized = current.text.length >= limits.minChars;
      const reachedIdeal = current.text.length >= limits.idealChars;
      const reachedGuardrail = current.text.length >= limits.maxChars || elapsed >= limits.maxSeconds;
      if (piece.semanticEnd && (comfortablySized || reachedIdeal || reachedGuardrail || elapsed >= 8)) {
        flush("sentence-boundary");
      }
    });
    flush("transcript-end");
    return { segments: grouped, diagnostics };
  }

  function groupEntries(entries, limits = LIMITS) {
    const report = groupingReport(entries, limits);
    return Array.isArray(report) ? report : report.segments;
  }

  function inspectGrouping(entries, limits = LIMITS) {
    const report = groupingReport(entries, limits);
    return Array.isArray(report) ? { segments: [], diagnostics: [] } : report;
  }

  // YouTube XML can escape the same entity twice. Decode as text only.
  const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  function cleanCaption(value) {
    let text = String(value || "");
    for (let pass = 0; pass < 2 && text.includes("&"); pass++) {
      text = text.replace(/&(amp|lt|gt|quot|apos|nbsp|#\d{1,7}|#x[\da-f]{1,6});/gi, (raw, key) => {
        if (key[0] !== "#") return entities[key.toLowerCase()];
        const n = Number(key.slice(1).replace(/^x/i, "0x"));
        return n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : raw;
      });
    }
    return text.replace(/(^|\s)>>\s*/g, "$1").replace(/\s+/g, " ").trim();
  }

  // Keep only offsets and character boundaries. The full cue remains the unit
  // of translation, regardless of how often the displayed words change.
  function wordTimings(parts, text) {
    if (!Array.isArray(parts) || parts.length > 256) return null;
    let raw = "";
    const words = [];
    for (const part of parts) {
      raw += part.utf8 || "";
      const offset = part.tOffsetMs ?? 0;
      if (!Number.isFinite(offset) || offset < 0 || offset < words.at(-2)) return null;
      const end = cleanCaption(raw).length;
      if (offset === words.at(-2)) words[words.length - 1] = end;
      else words.push(offset, end);
    }
    return words.length >= 4 && cleanCaption(raw) === text ? words : null;
  }

  function playbackSegments(entries) {
    return entries.map((entry, index) => ({
      id: `segment-${index}-${Math.round(entry.start * 1000)}`,
      start: entry.start, duration: entry.duration,
      text: cleanCaption(entry.text), words: entry.words,
    })).filter(segment => segment.text).sort((a, b) => a.start - b.start);
  }

  // Seek using the media clock. The next cue replaces the previous one even
  // when rolling ASR rows overlap. A real gap must clear the last line.
  function playbackFrame(segments, seconds, maxTailSeconds = 12) {
    const now = Math.max(0, Number(seconds) || 0);
    let left = 0;
    let right = segments.length;
    while (left < right) {
      const mid = (left + right) >>> 1;
      if (segments[mid].start <= now) left = mid + 1;
      else right = mid;
    }
    const segment = segments[left - 1];
    const next = segments[left]?.start ?? Infinity;
    const end = segment?.duration > 0
      ? Math.round((Number(segment.start) + Number(segment.duration)) * 1000) / 1000
      : Number.isFinite(next) ? next : Number(segment?.start) + maxTailSeconds;
    if (!segment || now >= end) return { segment: null, text: "", next };
    let change = Math.min(next, end);
    let text = segment.text;
    if (segment.words?.length) {
      let length = 0;
      for (let i = 0; i < segment.words.length; i += 2) {
        const at = (Math.round(segment.start * 1000) + segment.words[i]) / 1000;
        if (at > now) {
          change = Math.min(change, at);
          break;
        }
        length = segment.words[i + 1];
      }
      text = text.slice(0, length);
    }
    return { segment, text, next: change };
  }

  function activeSegment(segments, seconds, maxTailSeconds = 12) {
    return Array.isArray(segments) ? playbackFrame(segments, seconds, maxTailSeconds).segment : null;
  }

  function wrapSubtitle(text) {
    return normalizeText(text);
  }

  function translationCandidates(
    segments,
    startIndex,
    pendingIds,
    windowSize = 48,
    batchSize = 6,
  ) {
    if (!Array.isArray(segments) || !segments.length) return [];
    const start = Math.max(0, Number(startIndex) || 0);
    const pending = pendingIds instanceof Set ? pendingIds : new Set();
    const eligible = segments
      .slice(start, start + windowSize)
      .filter(
        (segment) =>
          segment?.id && !segment.translation && !pending.has(segment.id),
      );
    if (!eligible.length) return [];
    if (eligible[0] === segments[start]) return [eligible[0]];
    return eligible.slice(0, batchSize);
  }

  /**
   * Builds two independent translation lanes around the playback head:
   * one urgent visible subtitle and several forward-looking batches. Keeping
   * this pure makes seek reprioritisation deterministic and easy to test.
   */
  function planTranslationWindow(
    segments,
    startIndex,
    pendingIds,
    { windowSize = 96, windowSeconds = 180, batchSize = 6, batchCount = 3 } = {},
  ) {
    if (!Array.isArray(segments) || !segments.length) {
      return { active: [], batches: [] };
    }
    const start = Math.max(0, Math.min(segments.length - 1, Number(startIndex) || 0));
    const pending = pendingIds instanceof Set ? pendingIds : new Set();
    const activeSegment = segments[start];
    const active = activeSegment?.id && !activeSegment.translation
      ? [activeSegment]
      : [];
    const activeStart = Number(activeSegment?.start);
    const future = segments
      .slice(start + 1, start + 1 + windowSize)
      .filter(
        (segment) =>
          segment?.id &&
          !segment.translation &&
          !pending.has(segment.id) &&
          (!Number.isFinite(activeStart) ||
            !Number.isFinite(Number(segment.start)) ||
            Number(segment.start) - activeStart <= windowSeconds),
      );
    const batches = [];
    const maximum = Math.max(0, batchSize * batchCount);
    for (let index = 0; index < Math.min(future.length, maximum); index += batchSize) {
      batches.push(future.slice(index, index + batchSize));
    }
    return { active, batches };
  }

  function isDisplayMode(value) {
    return DISPLAY_MODES.includes(value);
  }

  async function saveDisplayMode(storage, videoId, mode, updatedAt = Date.now()) {
    if (!storage || !videoId || !isDisplayMode(mode)) return false;
    const stored = await storage.get(DISPLAY_MODE_STORAGE_KEY);
    const modes = { ...(stored?.[DISPLAY_MODE_STORAGE_KEY] || {}) };
    modes[videoId] = { mode, updatedAt };
    const recentModes = Object.fromEntries(
      Object.entries(modes)
        .sort(([, left], [, right]) => (right.updatedAt || 0) - (left.updatedAt || 0))
        .slice(0, 50),
    );
    await storage.set({ [DISPLAY_MODE_STORAGE_KEY]: recentModes });
    return true;
  }

  function textFingerprint(text) {
    const clean = normalizeText(text);
    let hash = 2166136261;
    for (let index = 0; index < clean.length; index += 1) {
      hash ^= clean.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return `${clean.length}-${(hash >>> 0).toString(36)}`;
  }

  function translationKey(videoId, segment) {
    return `${String(videoId || "")}:zh:semantic:${String(segment?.id || "")}:${textFingerprint(segment?.text)}`;
  }

  return {
    LIMITS,
    DISPLAY_MODES,
    DEFAULT_DISPLAY_MODE,
    DISPLAY_MODE_STORAGE_KEY,
    isDisplayMode,
    saveDisplayMode,
    needsCaptionRefresh,
    normalizeText,
    cleanCaption,
    wordTimings,
    playbackSegments,
    playbackFrame,
    groupEntries,
    inspectGrouping,
    activeSegment,
    wrapSubtitle,
    translationCandidates,
    planTranslationWindow,
    textFingerprint,
    translationKey,
  };
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = ReadnoteTranscript;
}
