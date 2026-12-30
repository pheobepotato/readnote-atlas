const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const bundle = fs.readFileSync(path.join(__dirname, "../youtube-captions.js"), "utf8");
const id = "abcdefghijk";
const base = "https://www.youtube.com";
const track = (languageCode, kind) => ({
  languageCode, kind, baseUrl: base + "/api/timedtext?v=" + id + "&lang=" + languageCode,
});

function player(tracks) {
  const requests = [];
  const info = {
    videoDetails: { videoId: id },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: tracks } },
  };
  const context = {
    URL, AbortSignal, location: new URL(base + "/watch?v=" + id),
    document: { getElementById: () => ({ getPlayerResponse: () => info }), querySelector: () => null },
    async fetch(url) {
      requests.push(url);
      return { ok: true, json: async () => ({ events: [
        { tStartMs: 0 },
        { tStartMs: 1250, dDurationMs: 865, segs: [{ utf8: "First" }, { utf8: " line" }] },
      ] }) };
    },
  };
  vm.runInNewContext(bundle, context);
  return { context, info, requests, read: () => context.ReadnoteCaptions.readPlayerCaptions(id) };
}

test("bundled caption reader prefers manual English and keeps millisecond offsets", async () => {
  const h = player([track("fr"), track("en", "asr"), track("en-US")]);
  const result = await h.read();
  assert.equal(h.requests[0].searchParams.get("lang"), "en-US");
  assert.equal(h.requests[0].searchParams.get("fmt"), "json3");
  assert.deepEqual({ ...result.content[0] }, { text: "First line", offset: 1250, duration: 865 });
});

test("player reader rejects stale navigation and off-site tracks before fetching", async () => {
  const english = track("en");
  const h = player([english]);
  h.info.videoDetails.videoId = "previous";
  assert.equal(await h.read(), null);
  h.info.videoDetails.videoId = id;
  english.baseUrl = english.baseUrl.replace(base, "https://example.org");
  assert.equal(await h.read(), null);
  assert.equal(h.requests.length, 0);
});

test("open transcript is reused unless its search would omit rows", async () => {
  const h = player([]);
  let value = "";
  h.context.document.querySelector = () => ({
    querySelector: () => ({ value }),
    querySelectorAll: () => ["1:00:01", "1:00:05"].map(stamp => ({
      querySelector: selector => ({ textContent: selector.includes("imestamp") ? stamp : "Hello" }),
    })),
  });
  const result = await h.read();
  assert.equal(result.content[0].offset, 3601000);
  assert.equal(result.content[0].duration, 4000);
  value = "search";
  assert.equal(await h.read(), null);
  assert.equal(h.requests.length, 0);
});

test("automatic captions keep word offsets even when the YouTube transcript panel is open", async () => {
  const h = player([track("en", "asr")]);
  h.context.document.querySelector = () => ({
    querySelector: () => null,
    querySelectorAll: () => [{
      querySelector: selector => ({ textContent: selector.includes("imestamp") ? "0:01" : "First line" }),
    }],
  });
  h.context.fetch = async () => ({ ok: true, json: async () => ({ events: [
    { tStartMs: 1250, dDurationMs: 865, segs: [{ utf8: "First" }, { utf8: " line", tOffsetMs: 320 }] },
  ] }) });
  const result = await h.read();
  assert.equal(result.content[0].offset, 1250);
  assert.equal(result.content[0].parts[1].tOffsetMs, 320);
});

function publicReader(tracks, xml = false) {
  const h = player(tracks);
  h.context.Response = Response;
  h.context.fetch = async input => {
    const url = new URL(input);
    if (url.pathname === "/watch") return new Response('{"INNERTUBE_API_KEY":"test"}');
    if (url.pathname === "/youtubei/v1/player") return Response.json(h.info);
    assert.equal(url.pathname, "/api/timedtext");
    h.requests.push(url);
    const text = url.searchParams.get("lang") === "ar" ? "مرحبا" : "Hello";
    if (url.searchParams.get("fmt") === "json3") {
      return Response.json({ events: xml ? [] : [{ tStartMs: 0, dDurationMs: 1500, segs: [{ utf8: text }] }] });
    }
    return new Response('<transcript><text start="0" dur="1.5">' + text + '</text></transcript>');
  };
  return { ...h, read: () => h.context.ReadnoteCaptions.readPublicCaptions(id) };
}

test("public fallback selects English even when Arabic auto-captions come first", async () => {
  const h = publicReader([track("ar", "asr"), track("en", "asr")]);
  const result = await h.read();
  assert.equal(result.content[0].text, "Hello");
  assert.equal(result.lang, "en");
  assert.deepEqual(h.requests.map(url => url.searchParams.get("lang")), ["en"]);
});

test("native and public readers agree on manual regional English, including XML fallback", async () => {
  const tracks = [track("ar", "asr"), track("en", "asr"), track("en-GB")];
  for (const h of [player(tracks), publicReader(tracks, true)]) {
    assert.equal((await h.read()).lang, "en-GB");
    assert.ok(h.requests.every(url => url.searchParams.get("lang") === "en-GB"));
  }
});

test("a video with only Arabic captions keeps its original captions", async () => {
  const h = publicReader([track("ar", "asr")]);
  assert.equal((await h.read()).lang, "ar");
});

test("an open non-English panel cannot override a temporarily unavailable English track", async () => {
  const h = player([track("en", "asr")]);
  h.context.fetch = async () => ({ ok: false });
  h.context.document.querySelector = () => ({
    querySelector: () => ({ lang: "ar" }),
    querySelectorAll: () => [{
      querySelector: selector => ({ textContent: selector.includes("imestamp") ? "0:00" : "مرحبا" }),
    }],
  });
  assert.equal(await h.read(), null);
});
