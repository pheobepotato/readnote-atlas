import { fetchTranscript } from "youtube-transcript-plus";

// Runs in the watch tab, where YouTube's own player and caption tracks live.
// chrome.scripting serializes this function, so it must not capture worker state.
async function readPlayerCaptions(videoId, publicTrack) {
  const current = () => ["https://www.youtube.com", "https://youtube.com"].includes(location.origin) &&
    location.pathname === "/watch" &&
    new URL(location.href).searchParams.get("v") === videoId;
  if (!current()) return null;
  const isEnglish = lang => /^en(-|$)/i.test(lang);
  let track = publicTrack;
  if (!track) {
    const player = document.getElementById("movie_player");
    const info = player?.getPlayerResponse?.();
    if (info?.videoDetails?.videoId !== videoId || info.videoDetails.isLive) return null;
    const tracks = info.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    const english = tracks.filter(track => isEnglish(track.languageCode));
    track = english.find(track => track.kind !== "asr") || english[0] || tracks[0];
  }
  // The panel rounds to whole seconds, so prefer the timed track.
  async function timedCaptions() {
    if (!track?.baseUrl) return null;
    const url = new URL(track.baseUrl);
    if (url.origin !== "https://www.youtube.com" || url.pathname !== "/api/timedtext" ||
        url.searchParams.get("v") !== videoId) return null;
    url.searchParams.set("fmt", "json3");
    try {
      const response = await fetch(url, {
        signal: publicTrack?.signal || AbortSignal.timeout(5000),
        credentials: publicTrack ? "omit" : "same-origin", redirect: "error",
      });
      if (!response.ok) return null;
      const { events } = await response.json();
      const content = [];
      for (const event of events || []) {
        const text = event.segs?.map(part => part.utf8).join("").replace(/\s+/g, " ").trim();
        if (!text || !Number.isFinite(event.tStartMs)) continue;
        const cue = { text, offset: event.tStartMs, duration: event.dDurationMs || 0 };
        if (event.segs.some(part => part.tOffsetMs > 0)) cue.parts = event.segs;
        content.push(cue);
      }
      if (content.length && current()) return { content, lang: track.languageCode };
    } catch { /* Some tracks are only available through the transcript panel. */ }
    return null;
  }
  const timed = await timedCaptions();
  if (timed || publicTrack || !current()) return timed;
  // Reuse a transcript the reader already opened. Avoid opening, closing or
  // changing any YouTube panel and never cache filtered search results.
  const panel = document.querySelector('ytd-engagement-panel-section-list-renderer[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"]');
  if (panel && !panel.querySelector("input")?.value) {
    const lang = panel.querySelector("[lang]")?.lang || null;
    if (isEnglish(track?.languageCode) && lang && !isEnglish(lang)) return null;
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
    if (content.length) return { content, lang };
  }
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
  // The library otherwise picks tracks[0], which can be a dubbed ASR track.
  // Its lang option only matches exact codes. Mirror the serialized player
  // reader's preference here, including regional English, in one player request.
  async function playerFetch(params) {
    const response = await request(params);
    if (!response.ok) return response;
    const info = await response.json();
    const list = info.captions?.playerCaptionsTracklistRenderer || info.playerCaptionsTracklistRenderer;
    if (Array.isArray(list?.captionTracks)) {
      const english = list.captionTracks.filter(track => /^en(-|$)/i.test(track.languageCode));
      const preferred = english.find(track => track.kind !== "asr") || english[0];
      if (preferred) list.captionTracks = [preferred];
    }
    return Response.json(info);
  }
  // The library resolves the public track but its XML parser discards word
  // timings. End the XML pipeline early when the same track supports JSON3.
  const timedTrackReady = new Error("Timed track available");
  let timedTrack;
  async function transcriptFetch(params) {
    const url = new URL(params.url);
    timedTrack = await readPlayerCaptions(videoId, {
      baseUrl: url.href, languageCode: url.searchParams.get("lang"), signal,
    });
    if (timedTrack) throw timedTrackReady;
    return request(params);
  }
  let segments;
  try {
    segments = await fetchTranscript(videoId, { signal,
      videoFetch: request, playerFetch, transcriptFetch });
  } catch (error) {
    if (error === timedTrackReady) return timedTrack;
    throw error;
  }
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
