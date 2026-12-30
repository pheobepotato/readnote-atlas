const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

function loadSidepanelHelpers({
  sendMessage = () => Promise.resolve({}),
  setTimeoutImpl = () => 0,
  clearTimeoutImpl = () => {},
} = {}) {
  const listeners = { addListener() {} };
  const sessionStorage = {};
  const localStorage = {};
  const sandbox = {
    console,
    URL,
    TextDecoder,
    TextEncoder,
    setTimeout: setTimeoutImpl,
    clearTimeout: clearTimeoutImpl,
    setInterval() {},
    clearInterval() {},
    IntersectionObserver: class {},
    CSS: { escape: (value) => value },
    window: { getSelection: () => null, close() {} },
    document: {
      addEventListener() {},
      querySelectorAll: () => [],
      querySelector: () => null,
      getElementById: () => null,
      createElement: () => {
        let value = "";
        return {
          set textContent(text) {
            value = String(text);
          },
          get innerHTML() {
            return value
              .replaceAll("&", "&amp;")
              .replaceAll("<", "&lt;")
              .replaceAll(">", "&gt;")
              .replaceAll('"', "&quot;");
          },
        };
      },
    },
    chrome: {
      runtime: { onMessage: listeners, sendMessage },
      storage: {
        local: {
          get: async (key) => ({ [key]: localStorage[key] }),
          set: async (values) => Object.assign(localStorage, values),
        },
        session: {
          get: async (key) => ({ [key]: sessionStorage[key] }),
          set: async (values) => Object.assign(sessionStorage, values),
        },
      },
      windows: { getCurrent: () => Promise.resolve({ id: 1 }) },
      tabs: { onUpdated: listeners, onActivated: listeners },
    },
    YTD_SETTINGS: {},
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read("transcript.js"), sandbox);
  vm.runInNewContext(read("sidepanel.js"), sandbox);
  return sandbox.__YTD_TRANSCRIPT_TESTING__;
}

function loadBackgroundHelpers({
  settings = {
    provider: "deepseek",
    aiApiKey: "test-key",
    aiBaseUrl: "https://api.deepseek.com",
    aiModel: "deepseek-v4-flash",
  },
  onMessage,
  fetchImpl = fetch,
  setTimeoutImpl = () => 0,
  clearTimeoutImpl = () => {},
  sidePanel = {
    setPanelBehavior() {},
    setOptions: () => Promise.resolve(),
  },
  tabs = { onUpdated: { addListener() {} }, onActivated: { addListener() {} } },
  scripting = { executeScript: () => Promise.resolve() },
} = {}) {
  const listeners = { addListener() {} };
  const localStorage = { ytd_settings: settings };
  const sandbox = {
    console,
    URL,
    TextDecoder,
    TextEncoder,
    fetch: fetchImpl,
    AbortSignal,
    AbortController,
    setTimeout: setTimeoutImpl,
    clearTimeout: clearTimeoutImpl,
    importScripts() {},
    chrome: {
      storage: {
        local: {
          setAccessLevel: () => Promise.resolve(),
          get: async (key) => {
            if (key === null) return { ...localStorage };
            if (Array.isArray(key)) {
              return Object.fromEntries(key.map((item) => [item, localStorage[item]]));
            }
            return { [key]: localStorage[key] };
          },
          set: async (values) => Object.assign(localStorage, values),
          remove: async (keys) => {
            for (const key of Array.isArray(keys) ? keys : [keys]) {
              delete localStorage[key];
            }
          },
        },
      },
      action: { onClicked: listeners },
      sidePanel,
      runtime: {
        onInstalled: listeners,
        onMessage: onMessage || listeners,
        openOptionsPage() {},
        getURL: (resourcePath) => `chrome-extension://test/${resourcePath}`,
        sendMessage: () => Promise.resolve({ success: true }),
      },
      tabs,
      scripting,
    },
    YTD_SETTINGS: {
      STORAGE_KEY: "ytd_settings",
      PROVIDERS: { deepseek: { disableThinking: true }, openai: {} },
      normalize: (value) => value,
      providerLabel: (provider) => provider === "deepseek" ? "DeepSeek" : "AI provider",
      chatCompletionsUrl: (value) => `${value.aiBaseUrl}/chat/completions`,
      canonicalYouTubeUrl: (videoId) =>
        `https://www.youtube.com/watch?v=${videoId}`,
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read("youtube-captions.js"), sandbox);
  vm.runInNewContext(read("transcript.js"), sandbox);
  vm.runInNewContext(read("background.js"), sandbox);
  sandbox.__YTD_TRANSLATION_TESTING__.__storage = localStorage;
  return sandbox.__YTD_TRANSLATION_TESTING__;
}

test("a stale YouTube tab reinjects the content scripts and retries once", async () => {
  const calls = [];
  let attempts = 0;
  const tabs = {
    onUpdated: { addListener() {} },
    onActivated: { addListener() {} },
    async sendMessage(tabId, payload) {
      calls.push(["send", tabId, payload.action]);
      attempts += 1;
      if (attempts === 1) {
        throw new Error("Could not establish connection. Receiving end does not exist.");
      }
      return { title: "Recovered" };
    },
  };
  const background = loadBackgroundHelpers({
    tabs,
    scripting: {
      async executeScript(options) {
        calls.push(["inject", options.target.tabId, options.files]);
      },
    },
  });

  const result = await background.sendMessageToYouTubeContent(17, {
    action: "getVideoInfo",
  });

  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ["send", 17, "getVideoInfo"],
    ["inject", 17, ["transcript.js", "library.js", "content.js", "desktop-captions-content.js"]],
    ["send", 17, "getVideoInfo"],
  ]);
  assert.equal(result.title, "Recovered");
});

test("non-YouTube tabs explicitly close before their panel is disabled", async () => {
  const calls = [];
  const background = loadBackgroundHelpers({
    sidePanel: {
      setPanelBehavior() {},
      close: async (options) => calls.push(["close", options]),
      setOptions: async (options) => calls.push(["setOptions", options]),
    },
  });

  await background.updatePanelForTab(17, "https://example.com/page", 4);

  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ["close", { tabId: 17 }],
    ["setOptions", { tabId: 17, enabled: false }],
  ]);
});

test("a global panel closes by window when the tab close is rejected", async () => {
  const calls = [];
  const background = loadBackgroundHelpers({
    sidePanel: {
      setPanelBehavior() {},
      close: async (options) => {
        calls.push(["close", options]);
        if (options.tabId) throw new Error("Global panel");
      },
      setOptions: async (options) => calls.push(["setOptions", options]),
    },
  });

  await background.updatePanelForTab(17, "https://example.com/page", 4);

  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ["close", { tabId: 17 }],
    ["close", { windowId: 4 }],
    ["setOptions", { tabId: 17, enabled: false }],
  ]);
});

function createFakeTimers() {
  let nextId = 1;
  const timers = new Map();
  return {
    setTimeout(callback, delay) {
      const id = nextId++;
      timers.set(id, { callback, delay, active: true });
      return id;
    },
    clearTimeout(id) {
      const timer = timers.get(id);
      if (timer) timer.active = false;
    },
    fireActive(delay) {
      const match = [...timers.entries()].find(
        ([, timer]) => timer.active && timer.delay === delay,
      );
      assert.ok(match, `Expected an active ${delay}ms timer`);
      match[1].active = false;
      match[1].callback();
    },
    activeCount(delay) {
      return [...timers.values()].filter(
        (timer) => timer.active && timer.delay === delay,
      ).length;
    },
    createdCount(delay) {
      return [...timers.values()].filter((timer) => timer.delay === delay).length;
    },
  };
}

function streamingResponse(chunks, { ok = true, status = 200 } = {}) {
  let index = 0;
  return {
    ok,
    status,
    body: {
      getReader() {
        return {
          async read() {
            if (index >= chunks.length) return { done: true };
            return { done: false, value: chunks[index++] };
          },
          async cancel() {},
        };
      },
    },
  };
}

const encode = (value) => new TextEncoder().encode(value);
const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

test("the header exposes one universal language control for all result tabs", () => {
  const html = read("sidepanel.html");
  const js = read("sidepanel.js");
  assert.match(html, /id="transcriptModeControl"[\s\S]*aria-label="Bilingual translation"/);
  assert.match(html, /id="transcriptModeControl"[\s\S]*id="tabsNav"/);
  assert.match(html, /data-transcript-mode="bilingual"[\s\S]*?>On</);
  assert.match(html, /data-transcript-mode="off"[\s\S]*?>Off</);
  assert.doesNotMatch(html, /data-transcript-mode="(?:original|zh)"/);
  assert.match(js, /handleDisplayLanguageModeChange\(button\.dataset\.transcriptMode\)/);
  assert.match(js, /contentType: "transcriptBatch"/);
  assert.match(js, /contentType: "interfaceBatch"/);
  assert.doesNotMatch(js, /translateOverviewContent/);
  assert.match(js, /translateNotesContent/);
  assert.doesNotMatch(js, /English \+ Chinese/);
  assert.doesNotMatch(`${html}\n${js}`, /From video subtitles/);
});

test("new videos default to bilingual On while returning videos restore their choice", async () => {
  const { loadDisplayLanguageMode, saveDisplayLanguageMode } =
    loadSidepanelHelpers();

  await saveDisplayLanguageMode("video-a", "off");
  assert.equal(await loadDisplayLanguageMode("video-a"), "off");
  assert.equal(await loadDisplayLanguageMode("unseen-video"), "bilingual");
});

test("only visible source surfaces translate in paragraph-sized batches", () => {
  const js = read("sidepanel.js");
  const transcriptFunction = js.match(
    /async function translateTranscript\(\)[\s\S]*?\n}\n\nfunction setTranslatingSpinner/,
  )?.[0];

  assert.ok(transcriptFunction);
  assert.doesNotMatch(transcriptFunction, /translationGeneration \+= 1/);
  assert.match(js, /const TRANSLATION_BATCH_SIZE = 3/);
  assert.match(
    js,
    /const batch = missing\.slice\(start, start \+ TRANSLATION_BATCH_SIZE\)[\s\S]*?rerender\(\);[\s\S]*?await updateCache\(\)/,
  );
  assert.match(
    js,
    /tabName === "overview"[\s\S]*?triggerAnalysis\(\)/,
  );
  assert.match(
    js,
    /Translate only the visible transcript or notes surface[\s\S]*?tabName === "notes"[\s\S]*?translateNotesContent\(\)/,
  );
  assert.match(
    js,
    /activeTabName === "notes"[\s\S]*?translateNotesContent\(\)[\s\S]*?activeTabName === "transcript"[\s\S]*?translateTranscript\(\)/,
  );
});

test("transcript reading position survives a side panel close", async () => {
  const { saveTranscriptViewState, loadTranscriptViewState } =
    loadSidepanelHelpers();

  await saveTranscriptViewState("video-a", 427.5);
  const restored = await loadTranscriptViewState("video-a");

  assert.deepEqual(JSON.parse(JSON.stringify(restored)), {
    videoId: "video-a",
    scrollTop: 427.5,
  });
});

test("selected transcript notes keep exact text and row timestamp", async () => {
  const providerMustNotRun = async () => {
    throw new Error("Selected note must not call a provider");
  };
  const { handleSaveNote } = loadBackgroundHelpers({
    fetchImpl: providerMustNotRun,
  });

  const result = await handleSaveNote(
    "video123",
    92.9,
    "Test video",
    "Test channel",
    "  The selected words stay exact.  ",
  );

  assert.equal(result.success, true);
  assert.equal(result.note.text, "The selected words stay exact.");
  assert.equal(result.note.rawText, "The selected words stay exact.");
  assert.equal(result.note.timestamp, "1:32");
  assert.equal(result.note.timestampSeconds, 92);
  assert.equal(
    result.note.timestampedUrl,
    "https://www.youtube.com/watch?v=video123&t=92s",
  );
});

test("semantic segmentation rebuilds sentences across caption boundaries", () => {
  const { groupTranscriptEntries } = loadSidepanelHelpers();
  const segments = groupTranscriptEntries(
    [
      { start: 0, text: "Caption boundaries should" },
      { start: 2, text: "not break a complete sentence." },
      { start: 5, text: "The next thought also" },
      { start: 7, text: "stays together!" },
    ],
    { minChars: 1, idealChars: 100, maxChars: 320, maxSeconds: 20 },
  );
  assert.equal(segments.length, 2);
  assert.equal(
    segments[0].text,
    "Caption boundaries should not break a complete sentence.",
  );
  assert.equal(segments[0].start, 0);
  assert.equal(segments[1].text, "The next thought also stays together!");
  assert.equal(segments[1].start, 5);
});

test("a huge raw Supadata entry waits for sentence endings before splitting", () => {
  const { groupTranscriptEntries } = loadSidepanelHelpers();
  const text = Array.from({ length: 30 }, (_, index) =>
    `Sentence ${index + 1} carries a long connected idea with supporting context before it ends.`,
  ).join(" ");
  const segments = groupTranscriptEntries([
    { start: 12, duration: 90, text },
  ]);
  assert.ok(segments.length > 3);
  assert.ok(segments.every((segment) => /[.!?]$/.test(segment.text)));
  assert.equal(segments[0].start, 12);
  assert.ok(segments.at(-1).start > segments[0].start);
  assert.ok(segments.every((segment) => /^segment-\d+-\d+$/.test(segment.id)));
});

test("Supadata timestamps preserve sub-second cue precision", () => {
  const background = loadBackgroundHelpers();
  const normalized = background.normalizeTranscriptPayload({
    lang: "en",
    content: [
      { text: "First.", offset: 250, duration: 600 },
      { text: "Second.", offset: 850, duration: 750 },
    ],
  });
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalized.transcript)),
    [
      { text: "First.", start: 0.25, duration: 0.6, language: "en" },
      { text: "Second.", start: 0.85, duration: 0.75, language: "en" },
    ],
  );
});

test("default transcript grouping combines caption sentences into readable paragraphs", () => {
  const { groupTranscriptEntries } = loadSidepanelHelpers();
  const entries = Array.from({ length: 8 }, (_, index) => ({
    start: index * 4,
    text: `Sentence ${index + 1} develops one connected argument with enough context for reading.`,
  }));
  const segments = groupTranscriptEntries(entries);
  assert.ok(segments.length < entries.length);
  assert.ok(segments[0].text.includes("Sentence 1"));
  assert.ok(segments[0].text.includes("Sentence 2"));
});

test("Chinese sentence and clause punctuation creates semantic guardrails", () => {
  const { groupTranscriptEntries } = loadSidepanelHelpers();
  const segments = groupTranscriptEntries(
    [
      { start: 0, text: "这是一个被字幕切开的" },
      { start: 2, text: "完整句子。这是第二个想法，" },
      { start: 5, text: "也应该保持语义完整！" },
    ],
    { minChars: 1, idealChars: 100, maxChars: 320, maxSeconds: 20 },
  );
  assert.equal(segments.length, 2);
  assert.equal(segments[0].text, "这是一个被字幕切开的完整句子。");
  assert.equal(segments[1].text, "这是第二个想法，也应该保持语义完整！");
});

test("structured translation batches align by stable ID and expose missing fallback", () => {
  const sidepanel = loadSidepanelHelpers();
  const background = loadBackgroundHelpers();
  const source = [
    { id: "segment-0-0", text: "A complete first sentence." },
    { id: "segment-1-5000", text: "A complete second sentence." },
  ];
  assert.deepEqual(
    JSON.parse(JSON.stringify(background.validateTranscriptBatchRequest({ segments: source }))),
    source,
  );

  const normalized = background.normalizeTranslatedSegmentBatch(
    {
      segments: [
        { id: "unknown", text: "\u5ffd\u7565" },
        { id: "segment-1-5000", text: "\u7b2c\u4e8c\u4e2a\u5b8c\u6574\u53e5\u5b50\u3002" },
      ],
    },
    source,
  );
  const aligned = sidepanel.alignTranslatedSegmentBatch(
    source,
    normalized.segments,
  );
  assert.equal(aligned[0].id, source[0].id);
  assert.equal(aligned[0].text, "");
  assert.match(aligned[0].error, /unavailable/i);
  assert.equal(aligned[1].text, "\u7b2c\u4e8c\u4e2a\u5b8c\u6574\u53e5\u5b50\u3002");
});

test("bilingual transcript renders aligned English and Chinese", () => {
  const { renderTranscriptSegmentContent } = loadSidepanelHelpers();
  const segment = { id: "segment-0-0", text: "Original English sentence." };
  const bilingual = renderTranscriptSegmentContent(
    segment,
    "bilingual",
    "\u4e2d\u6587\u8bd1\u6587\u3002",
    "",
  );
  assert.match(bilingual, /transcript-original/);
  assert.match(bilingual, /Original English sentence/);
  assert.match(bilingual, /\u4e2d\u6587\u8bd1\u6587/);
});

test("subtitle formatting tags render in original and translated segment text", () => {
  const { renderTranscriptSegmentContent } = loadSidepanelHelpers();
  const html = renderTranscriptSegmentContent(
    {
      id: "segment-0-0",
      text: "Think <i>deeply</i>, <b>carefully</b>, and <u>clearly</u>.<br>Next line.",
    },
    "bilingual",
    "\u5b57\u5730<i>\u601d\u8003</i>\u7684\u3002<strong>\u91cd\u70b9</strong>",
    "",
  );

  assert.match(html, /Think <i>deeply<\/i>/);
  assert.match(html, /<b>carefully<\/b>/);
  assert.match(html, /<u>clearly<\/u>\.<br>Next line/);
  assert.match(html, /\u5b57\u5730<i>\u601d\u8003<\/i>\u7684\u3002<strong>\u91cd\u70b9<\/strong>/);
});

test("subtitle markup renderer keeps attributed and arbitrary HTML escaped", () => {
  const { renderSubtitleInlineMarkup } = loadSidepanelHelpers();
  const html = renderSubtitleInlineMarkup(
    '<img src=x onerror="alert(1)"><i onclick="alert(2)">unsafe</i><script>alert(3)</script>',
  );

  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.match(html, /&lt;i onclick=&quot;alert\(2\)&quot;&gt;unsafe<\/i>/);
  assert.match(html, /&lt;script&gt;alert\(3\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<img\b|<i\s+onclick|<script\b/);
});

test("background rejects unsupported language fallthrough and malformed batches", () => {
  const source = read("background.js");
  const { validateTranscriptBatchRequest } = loadBackgroundHelpers();
  assert.match(source, /targetLanguage !== "zh"/);
  assert.match(source, /\["transcriptBatch", "interfaceBatch"\]/);
  assert.throws(
    () => validateTranscriptBatchRequest({ segments: [] }),
    /1 to 6 segments/,
  );
  assert.equal(
    validateTranscriptBatchRequest({
      segments: Array.from({ length: 6 }, (_, index) => ({
        id: `segment-${index}`,
        text: `Caption ${index}`,
      })),
    }).length,
    6,
  );
  assert.throws(
    () =>
      validateTranscriptBatchRequest({
        segments: [
          { id: "duplicate", text: "first" },
          { id: "duplicate", text: "second" },
        ],
      }),
    /unique and stable/,
  );
});

test("all AI product requests use DeepSeek non-thinking and JSON behavior", async () => {
  const deepSeekRequests = [];
  const successfulFetch = (requests) => async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return {
      ok: true,
      json: async () => ({
        choices: [{ message: { content: "translated" } }],
      }),
    };
  };

  const deepSeek = loadBackgroundHelpers({
    fetchImpl: successfulFetch(deepSeekRequests),
  });
  const deepSeekResult = await deepSeek.requestAiCompletion({
    maxTokens: 128,
    responseFormat: { type: "json_object" },
    messages: [{ role: "user", content: "Hello." }],
  });
  assert.equal(deepSeekResult.text, "translated");
  assert.deepEqual(deepSeekRequests[0].thinking, { type: "disabled" });
  assert.deepEqual(deepSeekRequests[0].response_format, {
    type: "json_object",
  });

  const backgroundSource = read("background.js");
  assert.equal(
    (backgroundSource.match(/await requestAiCompletion\(\{/g) || []).length,
    4,
  );
  assert.match(
    backgroundSource,
    /YTD_SETTINGS\.PROVIDERS\[settings\.provider\]\?\.disableThinking/,
  );
  for (const callPath of [
    "handleAnalyzeTranscript",
    "cleanupNoteText",
    "handleExplainSelection",
    "callAiTranslation",
  ]) {
    assert.match(
      backgroundSource,
      new RegExp(`async function ${callPath}\\([\\s\\S]*?requestAiCompletion\\(\\{`),
    );
  }
});

test("non-DeepSeek providers receive only portable Chat Completions fields", async () => {
  const requests = [];
  const urls = [];
  const helpers = loadBackgroundHelpers({
    settings: {
      provider: "openai",
      aiApiKey: "openai-key",
      aiBaseUrl: "https://api.openai.com/v1",
      aiModel: "gpt-4.1-mini",
    },
    fetchImpl: async (url, options) => {
      urls.push(url);
      requests.push(JSON.parse(options.body));
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: "done" } }] }),
      };
    },
  });
  const result = await helpers.requestAiCompletion({
    maxTokens: 64,
    messages: [{ role: "user", content: "Hello." }],
  });
  assert.equal(result.text, "done");
  assert.equal(urls[0], "https://api.openai.com/v1/chat/completions");
  assert.equal(Object.hasOwn(requests[0], "thinking"), false);
});

test("blank-line chunks reset provider idle timeout and valid JSON succeeds", async () => {
  const timers = createFakeTimers();
  const helpers = loadBackgroundHelpers({
    setTimeoutImpl: timers.setTimeout,
    clearTimeoutImpl: timers.clearTimeout,
    fetchImpl: async () =>
      streamingResponse([
        encode("\n"),
        encode("\n"),
        encode('{"choices":[{"message":{"content":"translated"}}]}'),
      ]),
  });

  const result = await helpers.callAiTranslation("Translate.", "Hello.");
  assert.equal(result.success, true);
  assert.equal(result.text, "translated");
  assert.equal(timers.createdCount(50_000), 5);
  assert.equal(timers.activeCount(50_000), 0);
  assert.equal(timers.activeCount(120_000), 0);
});

test("provider idle silence aborts with a distinct Retry-able error", async () => {
  const timers = createFakeTimers();
  const helpers = loadBackgroundHelpers({
    setTimeoutImpl: timers.setTimeout,
    clearTimeoutImpl: timers.clearTimeout,
    fetchImpl: async (_url, { signal }) => ({
      ok: true,
      status: 200,
      body: {
        getReader: () => ({
          read: () =>
            new Promise((_resolve, reject) => {
              signal.addEventListener("abort", () => {
                const error = new Error("aborted");
                error.name = "AbortError";
                reject(error);
              });
            }),
        }),
      },
    }),
  });

  const request = helpers.callAiTranslation("Translate.", "Hello.");
  await nextTurn();
  timers.fireActive(50_000);
  const result = await request;
  assert.equal(result.success, false);
  assert.equal(result.code, "AI_IDLE_TIMEOUT");
  assert.match(result.error, /inactive for 50 seconds.*Retry/i);
  assert.equal(timers.activeCount(120_000), 0);
});

test("blank-line keepalives cannot evade the provider hard cap", async () => {
  const timers = createFakeTimers();
  let releaseRead;
  let signal;
  const helpers = loadBackgroundHelpers({
    setTimeoutImpl: timers.setTimeout,
    clearTimeoutImpl: timers.clearTimeout,
    fetchImpl: async (_url, options) => {
      signal = options.signal;
      return {
        ok: true,
        status: 200,
        body: {
          getReader: () => ({
            read: () =>
              new Promise((resolve, reject) => {
                releaseRead = () => resolve({ done: false, value: encode("\n") });
                signal.addEventListener("abort", () => {
                  const error = new Error("aborted");
                  error.name = "AbortError";
                  reject(error);
                }, { once: true });
              }),
          }),
        },
      };
    },
  });

  const request = helpers.callAiTranslation("Translate.", "Hello.");
  await nextTurn();
  releaseRead();
  await nextTurn();
  releaseRead();
  await nextTurn();
  assert.equal(timers.activeCount(50_000), 1);
  timers.fireActive(120_000);
  const result = await request;
  assert.equal(result.success, false);
  assert.equal(result.code, "AI_HARD_TIMEOUT");
  assert.match(result.error, /120-second limit.*Retry/i);
  assert.equal(timers.activeCount(50_000), 0);
});

test("provider response reader accepts leading whitespace before JSON", async () => {
  const helpers = loadBackgroundHelpers({
    fetchImpl: async () =>
      streamingResponse([
        encode('  \n\t{"choices":[{"message":{"content":"ok"}}]}'),
      ]),
  });
  const result = await helpers.callAiTranslation("Translate.", "Hello.");
  assert.equal(result.success, true);
  assert.equal(result.text, "ok");
});

test("provider response reader rejects bodies over 2 MiB", async () => {
  const helpers = loadBackgroundHelpers({
    fetchImpl: async () =>
      streamingResponse([new Uint8Array(2 * 1024 * 1024 + 1)]),
  });
  const result = await helpers.callAiTranslation("Translate.", "Hello.");
  assert.equal(result.success, false);
  assert.equal(result.code, "AI_RESPONSE_TOO_LARGE");
  assert.match(result.error, /2 MiB limit/);
});

test("DeepSeek retries one empty transcript JSON response without response_format", async () => {
  const requests = [];
  const helpers = loadBackgroundHelpers({
    fetchImpl: async (url, options) => {
      if (url.startsWith("chrome-extension://")) {
        return { ok: true, text: async () => read("prompts/translation.md") };
      }
      requests.push(JSON.parse(options.body));
      return {
        ok: true,
        json: async () => ({
          choices: [{
            message: {
              content: requests.length === 1
                ? ""
                : '{"segments":[{"id":"segment-0-0","text":"\u4e2d\u6587\u8bd1\u6587\u3002"}]}',
            },
          }],
        }),
      };
    },
  });
  const result = await helpers.handleTranslateContent(
    { segments: [{ id: "segment-0-0", text: "English source sentence." }] },
    "transcriptBatch",
    "zh",
    "Video",
  );
  assert.equal(result.success, true);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0].response_format, { type: "json_object" });
  assert.equal(Object.hasOwn(requests[1], "response_format"), false);
  assert.equal(requests[0].max_tokens, 1536);
});

test("live player subtitles use the low-latency plain-text translation path", async () => {
  const requests = [];
  const partials = [];
  const helpers = loadBackgroundHelpers({
    fetchImpl: async (url, options) => {
      if (url.startsWith("chrome-extension://")) {
        return { ok: true, text: async () => read("prompts/translation.md") };
      }
      requests.push(JSON.parse(options.body));
      return streamingResponse([
        encode('data: {"choices":[{"delta":{"content":"这是"}}]}\n\n'),
        encode('data: {"choices":[{"delta":{"content":"实时字幕译文。"}}]}\n\n'),
        encode("data: [DONE]\n\n"),
      ]);
    },
  });

  const result = await helpers.handleTranslateLiveSubtitle(
    { id: "segment-0-0", text: "This is the live subtitle source." },
    "Video",
    (text) => partials.push(text),
  );

  assert.equal(result.success, true);
  assert.equal(result.translatedContent.segments[0].text, "这是实时字幕译文。");
  assert.equal(requests[0].max_tokens, 160);
  assert.equal(requests[0].stream, true);
  assert.equal(Object.hasOwn(requests[0], "response_format"), false);
  assert.match(requests[0].messages[0].content, /live subtitle/i);
  assert.deepEqual(partials, ["这是", "这是实时字幕译文。"]);
});

test("concurrent subtitle batches merge cache writes without losing translations", async () => {
  const helpers = loadBackgroundHelpers();
  helpers.__storage.digest_video123 = {
    transcript: [{ start: 0, duration: 2, text: "Hello." }],
    paragraphCache: { existing: "保留" },
  };

  await Promise.all([
    helpers.mergeOverlayTranslationsIntoCache("video123", { first: "第一条" }),
    helpers.mergeOverlayTranslationsIntoCache("video123", { second: "第二条" }),
  ]);

  assert.deepEqual(
    JSON.parse(JSON.stringify(helpers.__storage.digest_video123.paragraphCache)),
    { existing: "保留", first: "第一条", second: "第二条" },
  );
});

test("interface batches use the dedicated saved Notes translation prompt", async () => {
  const requests = [];
  const helpers = loadBackgroundHelpers({
    fetchImpl: async (url, options) => {
      if (url.startsWith("chrome-extension://")) {
        return { ok: true, text: async () => read("prompts/translation.md") };
      }
      requests.push(JSON.parse(options.body));
      return {
        ok: true,
        json: async () => ({
          choices: [{
            message: {
              content: '{"segments":[{"id":"note-1","text":"\u4e2d\u6587\u7b14\u8bb0\u3002"}]}',
            },
          }],
        }),
      };
    },
  });

  const result = await helpers.handleTranslateContent(
    { segments: [{ id: "note-1", text: "Saved note." }] },
    "interfaceBatch",
    "zh",
    "Video",
  );

  assert.equal(result.success, true);
  assert.equal(result.translatedContent.segments[0].text, "\u4e2d\u6587\u7b14\u8bb0\u3002");
  assert.match(
    requests[0].messages[0].content,
    /Preserve the meaning and tone of saved notes/,
  );
});

test("translation message watchdog rejects, clears its timer, and ignores late replies", async () => {
  let timeoutCallback;
  let timeoutDelay;
  let resolveMessage;
  let clearCount = 0;
  const helpers = loadSidepanelHelpers({
    sendMessage: () =>
      new Promise((resolve) => {
        resolveMessage = resolve;
      }),
    setTimeoutImpl(callback, delay) {
      timeoutCallback = callback;
      timeoutDelay = delay;
      return 73;
    },
    clearTimeoutImpl(id) {
      assert.equal(id, 73);
      clearCount += 1;
    },
  });

  const request = helpers.sendTranslationMessage({
    action: "translateContent",
  });
  assert.equal(timeoutDelay, 130_000);
  timeoutCallback();
  await assert.rejects(request, /timed out after 130 seconds.*Retry/i);
  assert.equal(clearCount, 1);

  resolveMessage({ success: true });
  await Promise.resolve();
  assert.equal(clearCount, 1);

  let successTimeoutCallback;
  let successClearCount = 0;
  const successfulHelpers = loadSidepanelHelpers({
    sendMessage: () => Promise.resolve({ success: true }),
    setTimeoutImpl(callback) {
      successTimeoutCallback = callback;
      return 91;
    },
    clearTimeoutImpl(id) {
      assert.equal(id, 91);
      successClearCount += 1;
    },
  });
  assert.deepEqual(
    await successfulHelpers.sendTranslationMessage({
      action: "translateContent",
    }),
    { success: true },
  );
  assert.equal(successClearCount, 1);
  successTimeoutCallback();
  assert.equal(successClearCount, 1);
});

test("Chinese prompt preserves natural bilingual-learning style rules", () => {
  const prompt = read("prompts/translation.md");
  assert.match(prompt, /Translate the complete thought/);
  assert.match(prompt, /Use 你, never 您/);
  assert.match(prompt, /spaces between Chinese and adjacent English words or digits/);
  assert.match(prompt, /source-language `text`/);
});

test('article translation allows provider latency beyond the generic companion timeout', async () => {
  const timers = [];
  const cleared = [];
  const helpers = loadBackgroundHelpers({
    setTimeoutImpl(callback, delay) { timers.push({ callback, delay }); return timers.length; },
    clearTimeoutImpl(id) { cleared.push(id); },
    fetchImpl: async () => ({ ok: true, json: async () => ({ translations: ['中文'] }) })
  });
  const result = await helpers.handleTranslateArticle({ paragraphs: ['A paragraph.'] });
  assert.equal(result.success, true);
  assert.equal(timers.at(-1).delay, 120_000);
  assert.ok(cleared.includes(timers.length));
});

function captionHarness({ player, youtube, enabled = false } = {}) {
  const videoId = "example1234";
  const calls = [];
  const settings = require("../settings.js").normalize({
    supadataApiKey: "previously-saved", supadataEnabled: enabled,
  });
  const bg = loadBackgroundHelpers({
    settings,
    tabs: {
      onUpdated: { addListener() {} }, onActivated: { addListener() {} },
      get: async () => ({ url: "https://www.youtube.com/watch?v=" + videoId }),
    },
    scripting: { async executeScript({ world, files }) {
      if (files) {
        assert.deepEqual([...files], ["youtube-captions.js"]);
        return [];
      }
      calls.push(world);
      return [{ result: world === "MAIN" ? player : youtube }];
    } },
    fetchImpl: async url => {
      if (String(url).startsWith("http://127.0.0.1")) return Response.json({ ok: true });
      calls.push(String(url));
      return Response.json({ content: [{ text: "Paid fallback.", offset: 1000, duration: 1000 }] });
    },
  });
  return { bg, videoId, calls };
}

test("player, panel and bookmarks share the free transcript even with a saved Supadata key", async () => {
  const { bg, videoId, calls } = captionHarness({ youtube: {
    lang: "en", content: [{ text: "One caption.", offset: 1250, duration: 2000 }],
  } });
  const [state, result] = await Promise.all([
    bg.handleGetOverlayState(videoId, 7), bg.handleFetchTranscript(videoId, 7, true),
  ]);
  assert.equal(result.source, "youtube");
  assert.equal(state.hasAiKey, false);
  assert.equal(state.segments[0].start, 1.25);
  assert.equal(result.transcriptTextTimestamped, "[0:01] One caption.");
  assert.equal((await bg.handleFetchTranscript(videoId, 7)).transcript[0].text, "One caption.");
  const note = await bg.handleSaveNote(videoId, 2, "Example", "Author");
  assert.equal(note.note.rawText, "One caption.");
  assert.deepEqual(calls, ["MAIN", "ISOLATED"]);
});

test("player wins, Off skips auto fetch, and expired captions are fetched again", async () => {
  const { bg, videoId, calls } = captionHarness({ enabled: true,
    player: { lang: "en", content: [{ text: "Native.", offset: 0, duration: 900 }] } });
  bg.__storage.readnote_bilingual_modes_by_video = { [videoId]: { mode: "off" } };
  assert.equal((await bg.handleGetOverlayState(videoId, 7)).mode, "off");
  assert.deepEqual(calls, []);
  assert.equal((await bg.handleFetchTranscript(videoId, 7)).source, "player");
  bg.__storage["digest_" + videoId].timestamp = 1;
  await bg.handleFetchTranscript(videoId, 7);
  assert.deepEqual(calls, ["MAIN", "MAIN"]);
});

test("a legacy key is inert, failed requests back off, and Supadata requires explicit opt-in", async () => {
  const { bg, videoId, calls } = captionHarness();
  assert.equal((await bg.handleFetchTranscript(videoId, 7)).success, false);
  await bg.handleFetchTranscript(videoId, 7);
  assert.deepEqual(calls, ["MAIN", "ISOLATED"]);
  bg.__storage.ytd_settings.supadataEnabled = true;
  assert.equal((await bg.handleFetchTranscript(videoId, 7, true)).source, "supadata");
  assert.equal(calls.length, 5);
  assert.equal(new URL(calls.at(-1)).origin, "https://api.supadata.ai");
  assert.equal(new URL(calls.at(-1)).searchParams.get("mode"), "native");
});

test("Whisper SRT and WebVTT imports preserve sub-second timing and work offline", async () => {
  for (const file of ["1\r\n00:01:02,345 --> 00:01:04,000\r\nHello\r\nthere!",
    "WEBVTT\n\n01:02.345 --> 01:04.000 align:start\n<i>Hello</i> there!"]) {
    const { bg, videoId, calls } = captionHarness();
    await assert.rejects(bg.importCaptions(videoId, "not captions"));
    await bg.importCaptions(videoId, file);
    const result = await bg.handleFetchTranscript(videoId, 7);
    assert.equal(result.source, "local");
    assert.equal(result.transcriptText, "Hello there!");
    assert.equal(result.transcript[0].start, 62.345);
    assert.equal(result.transcript[0].duration, 1.655);
    assert.deepEqual(calls, []);
  }
});

test("YouTube overlay decodes speaker markers and apostrophes before translation", async () => {
  const { bg, videoId } = captionHarness({ youtube: { content: [
    { text: "&gt;&gt; Oh, gosh. That&#39;s a good first thing to talk about.", offset: 0, duration: 2000 },
  ] } });
  const state = await bg.handleGetOverlayState(videoId, 7);
  assert.equal(state.segments[0].text, "Oh, gosh. That's a good first thing to talk about.");
});

test("YouTube overlay follows each CC timestamp even mid-sentence", async () => {
  const { bg, videoId } = captionHarness({ youtube: { content: [
    { text: "Oh, gosh. That's", offset: 1000, duration: 1250 },
    { text: "a good first thing", offset: 2250, duration: 1200 },
  ] } });
  const state = await bg.handleGetOverlayState(videoId, 7);
  assert.deepEqual(Array.from(state.segments, s => s.start), [1, 2.25]);
});

test("YouTube overlay reveals timed words on the media clock and clears at cue end", async () => {
  const { bg, videoId } = captionHarness({ youtube: { content: [
    { offset: 6739, duration: 3601, text: ">> Oh, gosh. That's", parts: [
      { utf8: ">> Oh," }, { utf8: " gosh.", tOffsetMs: 201 }, { utf8: " That's", tOffsetMs: 521 },
    ] },
    { offset: 8220, duration: 1100, text: "next" },
  ] } });
  const { segments } = await bg.handleGetOverlayState(videoId, 7);
  const tr = require("../transcript.js");
  const at = t => tr.playbackFrame(segments, t).text;
  assert.equal(at(6.738), "");
  assert.equal(at(6.739), "Oh,");
  assert.equal(at(6.940), "Oh, gosh.");
  assert.equal(at(7.26), "Oh, gosh. That's");
  assert.equal(at(8.22), "next");
  assert.equal(at(9.32), "");
  assert.equal(at(6.8), "Oh,");
});

test("old free captions upgrade timing once without losing notes or calling paid services", async () => {
  const { bg, videoId, calls } = captionHarness({ enabled: true });
  const key = "digest_" + videoId;
  bg.__storage[key] = { transcript: [{ text: "&amp;gt;&amp;gt; That&amp;#39;s it", start: 1, duration: 2 }],
    transcriptSource: "youtube", timestamp: Date.now(), analysis: { overviewZh: "已存" } };
  const { segments } = await bg.handleGetOverlayState(videoId, 7);
  assert.equal(segments[0].text, "That's it");
  assert.equal((await bg.handleFetchTranscript(videoId, 7)).transcriptText, "That's it");
  assert.equal(bg.__storage[key].analysis.overviewZh, "已存");
  assert.deepEqual(calls, ["ISOLATED"]);
});

test("overlay translation cache uses the full clean cue while English grows word by word", async () => {
  const { bg, videoId, calls } = captionHarness({ player: { content: [
    { offset: 1200, duration: 2000, text: "&gt;&gt; That&#39;s good" },
    { offset: 3200, duration: 800, text: "news." },
  ] } });
  const tr = require("../transcript.js");
  const { segments } = await bg.handleGetOverlayState(videoId, 7);
  const key = tr.translationKey(videoId, segments[0]);
  await bg.mergeOverlayTranslationsIntoCache(videoId, { [key]: "&gt;&gt; 好" });
  const state = await bg.handleGetOverlayState(videoId, 7);
  assert.equal(state.segments[0].translation, "好");
  const result = await bg.handleTranslateOverlayBatch(videoId, [segments[0].id]);
  assert.equal(result.translations[0].translation, "好");
  assert.deepEqual(calls, ["MAIN"]);
});

test('X cancellation is scoped to the sender and aborts only the requested paragraph', async () => {
  let listener;
  const signals = [];
  loadBackgroundHelpers({
    onMessage: {addListener(fn) {listener = fn;}},
    fetchImpl: async (_, {signal}) => {
      signals.push(signal);
      return new Promise((_,reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    }
  });
  const sender = {tab:{id:42},frameId:0};
  const send = (action, requestId, source = sender) => listener(
    {action, requestId, payload:{paragraphs:['Text.']}}, source, () => {}
  );
  send('translateArticle', 'first');
  send('translateArticle', 'second');
  send('cancelArticleTranslation', 'first', {tab:{id:13},frameId:0});
  assert.deepEqual(signals.map(s => s.aborted), [false,false]);
  send('cancelArticleTranslation', 'first');
  assert.deepEqual(signals.map(s => s.aborted), [true,false]);
  send('cancelArticleTranslation', 'second');
});

test("a cached first-track dub is replaced once for the overlay and panel without losing notes", async () => {
  const { bg, videoId, calls } = captionHarness({ enabled: true, youtube: {
    lang: "en", content: [{ text: "Hello.", offset: 0, duration: 1500 }],
  } });
  const key = "digest_" + videoId;
  bg.__storage[key] = { transcript: [{ text: "مرحبا", start: 0, duration: 1.5 }],
    transcriptSource: "youtube", transcriptLanguage: "ar", captionTimingVersion: 1,
    timestamp: Date.now(), analysis: { overviewZh: "已存" }, paragraphCache: { old: "旧译文" } };
  const state = await bg.handleGetOverlayState(videoId, 7);
  assert.equal(state.segments[0].text, "Hello.");
  assert.equal((await bg.handleFetchTranscript(videoId, 7)).language, "en");
  assert.equal(bg.__storage[key].analysis.overviewZh, "已存");
  assert.equal(bg.__storage[key].paragraphCache?.old, undefined);
  assert.deepEqual(calls, ["MAIN", "ISOLATED"]);
});

test("cache repair keeps captions offline and avoids both paid fallback and repeated probes", async () => {
  const { bg, videoId, calls } = captionHarness({ enabled: true });
  const key = "digest_" + videoId;
  bg.__storage[key] = { transcript: [{ text: "مرحبا", start: 0, duration: 1.5 }],
    transcriptSource: "youtube", transcriptLanguage: "ar", captionTimingVersion: 1, timestamp: Date.now() };
  for (let i = 0; i < 2; i++) {
    assert.equal((await bg.handleGetOverlayState(videoId, 7)).segments[0].text, "مرحبا");
  }
  assert.deepEqual(calls, ["MAIN", "ISOLATED"]);
});

test("legacy imported and English captions need no language repair", async () => {
  for (const [transcriptSource, transcriptLanguage] of [["local", null], ["youtube", "en-US"]]) {
    const { bg, videoId, calls } = captionHarness();
    bg.__storage["digest_" + videoId] = { transcript: [{ text: "Hi", start: 0, duration: 1 }],
      transcriptSource, transcriptLanguage, captionTimingVersion: 1, timestamp: Date.now() };
    assert.equal((await bg.handleGetOverlayState(videoId, 7)).segments[0].text, "Hi");
    assert.deepEqual(calls, []);
  }
});
