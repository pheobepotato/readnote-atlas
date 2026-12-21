import { fetchTranscript } from "youtube-transcript-plus";

// Runs in the watch tab, where YouTube's own player and caption tracks live.
// chrome.scripting serializes this function, so it must not capture worker state.
async function readPlayerCaptions(videoId) {
  const current = () => ["https://www.youtube.com", "https://youtube.com"].includes(location.origin) &&
    location.pathname === "/watch" &&
    new URL(location.href).searchParams.get("v") === videoId;
  if (!current()) return null;
  const player = document.getElementById("movie_player");
  const info = player?.getPlayerResponse?.();
  if (info?.videoDetails?.videoId !== videoId || info.videoDetails.isLive) return null;
  const tracks = info.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
  const english = tracks.filter(track => /^en(-|$)/i.test(track.languageCode));
  const track = english.find(track => track.kind !== "asr") || english[0] || tracks[0];
  // Reuse a transcript the reader already opened. Avoid opening, closing or
  // changing any YouTube panel and never cache filtered search results.
  const panel = document.querySelector('ytd-engagement-panel-section-list-renderer[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"]');
  if (panel && !panel.querySelector("input")?.value) {
    const rows = panel.querySelectorAll("transcript-segment-view-model, ytd-transcript-segment-renderer");
    const content = [];
    for (const row of rows) {
      const stamp = row.querySelector(".ytwTranscriptSegmentViewModelTimestamp, .segment-timestamp")?.textContent.trim();
      const text = row.querySelector('[role="text"], .segment-text')?.textContent.trim();
      if (!text || !/^([0-9]+:){1,2}[0-5][0-9]$/.test(stamp)) continue;
      const offset = stamp.split(":").reduce((total, part) => total * 60 + Number(part), 0) * 1000;
      const previous = content.at(-1);
      if (previous) previous.duration = Math.max(0, offset - previous.offset);
      content.push({ text, offset, duration: 3000 });
    }
    if (content.length) return { content, lang: panel.querySelector("[lang]")?.lang || null };
  }
  if (!track?.baseUrl) return null;
  const url = new URL(track.baseUrl);
  if (url.origin !== "https://www.youtube.com" || url.pathname !== "/api/timedtext" ||
      url.searchParams.get("v") !== videoId) return null;
  url.searchParams.set("fmt", "json3");
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: "error" });
    if (!response.ok) return null;
    const { events } = await response.json();
    const content = [];
    for (const event of events || []) {
      const text = event.segs?.map(part => part.utf8).join("").replace(/\s+/g, " ").trim();
      if (!text || !Number.isFinite(event.tStartMs)) continue;
      content.push({ text, offset: event.tStartMs, duration: event.dDurationMs || 0 });
    }
    if (content.length && current()) return { content, lang: track.languageCode };
  } catch { /* Some tracks are only available through the transcript panel. */ }
  return null;
}


// Only request public YouTube resources. Never forward this profile's cookies
// or accept a different host from a returned track URL.
async function readPublicCaptions(videoId) {
  if (!/^[\w-]{11}$/.test(videoId) || location.origin !== "https://www.youtube.com" ||
      location.pathname !== "/watch" || new URL(location.href).searchParams.get("v") !== videoId) return null;
  const signal = AbortSignal.timeout(12000);
  function request({ url, method, body, headers }) {
    const target = new URL(url);
    if (target.origin !== "https://www.youtube.com" ||
        !["/watch", "/youtubei/v1/player", "/api/timedtext"].includes(target.pathname)) {
      throw new Error("Invalid caption origin");
    }
    return fetch(target, { method, body, headers, credentials: "omit", signal, redirect: "error" });
  }
  const segments = await fetchTranscript(videoId, { signal,
    videoFetch: request, playerFetch: request, transcriptFetch: request });
  if (new URL(location.href).searchParams.get("v") !== videoId) return null;
  return {
    lang: segments[0]?.lang,
    content: segments.map(({ text, offset, duration }) => ({
      text, offset: Math.round(offset * 1000), duration: Math.round(duration * 1000),
    })),
  };
}

// Whisper CLI writes SubRip. WebVTT uses the same time ranges with dots.
function parseSubtitleFile(input) {
  if (typeof input !== "string" || input.length > 1_000_000) throw new Error("Invalid subtitle size");
  const content = [];
  function millis(value) {
    const [clock, fraction] = value.split(/[.,]/);
    return clock.split(":").reduce((n, part) => n * 60 + Number(part), 0) * 1000 + Number(fraction);
  }
  for (const block of input.replace(/\r\n?/g, "\n").trim().split(/\n[ \t]*\n/)) {
    const lines = block.split("\n");
    const index = lines[0].includes("-->") ? 0 : 1;
    const match = lines[index]?.trim().match(/^((?:\d{1,3}:)?[0-5]\d:[0-5]\d[.,]\d{3})\s+-->\s+((?:\d{1,3}:)?[0-5]\d:[0-5]\d[.,]\d{3})(?:\s|$)/);
    if (!match) continue;
    const offset = millis(match[1]);
    const duration = millis(match[2]) - offset;
    const text = lines.slice(index + 1).join(" ").replace(/<[^>]*>/g, "").trim();
    if (text && duration > 0) content.push({ offset, duration, text });
  }
  if (!content.length || content.length > 15000) throw new Error("Invalid subtitle file");
  return { content: content.sort((a, b) => a.offset - b.offset) };
}

globalThis.ReadnoteCaptions = { readPlayerCaptions, readPublicCaptions, parseSubtitleFile };
