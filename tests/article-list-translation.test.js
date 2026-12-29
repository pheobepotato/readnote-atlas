const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const before = 'For years people assumed Google would disintermediate Expedia and Booking, but both thrived.';
const bullets = [
  'First, both companies make most of their revenue from lodging, not advertising; reservations finish on their platform.',
  'Second, getting lodging onto a platform, managing payments and dealing with fraud is difficult work.',
  'Third, both companies became some of Google’s largest customers because their capabilities were complementary.'
];
const after = 'Some of these principles hold true for Muse and agents generally.';

function reader(html, url = 'https://example.com/article') {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only' });
  const { window } = dom;
  // jsdom has no layout implementation of innerText.
  Object.defineProperty(window.HTMLElement.prototype, 'innerText', { get() { return this.textContent; } });
  const storage = {};
  const requests = [];
  window.chrome = { storage: { local: {
    get: async key => ({ [key]: storage[key] }),
    set: async values => Object.assign(storage, values)
  } }, runtime: { sendMessage: async ({ payload }) => {
    requests.push(...payload.paragraphs);
    return { success: true, translations: payload.paragraphs.map(text => `中文：${text}`) };
  } } };
  const bundle = fs.readFileSync(path.join(__dirname, '../article-reader.js'), 'utf8');
  assert.ok(bundle.includes('runExtensionTask(bootstrap);'));
  window.eval(bundle.replace('runExtensionTask(bootstrap);', `
    currentSource = { id: 'test-source' };
    window.readerTest = { collectTranslationBlocks, translatePage, injectPageActions, showToolbarForSelection };
  `));
  return { dom, window, requests, api: window.readerTest, storage };
}

test('article translation sends and displays all three bullets between paragraphs', async () => {
  const { dom, window, requests, api } = reader(`<article><p>${before}</p><ul>${bullets.map(t => `<li>${t}</li>`).join('')}</ul><p>${after}</p></article>`);
  try {
    await api.translatePage();
    assert.deepEqual(requests, [before, ...bullets, after]);
    assert.equal(window.document.querySelectorAll('.rk-translation').length, 5);
    for (const item of window.document.querySelectorAll('li')) {
      assert.ok(item.querySelector('.rk-translation'), 'each bullet has its own Chinese translation');
    }
    await api.translatePage();
    assert.equal(requests.length, 5, 'retry uses cached translations without translating generated text');
    assert.equal(window.document.querySelectorAll('.rk-translation').length, 5);
  } finally { dom.window.close(); }
});

test('ordered and nested lists translate each item once, including wrapped paragraphs', async () => {
  const { dom, window, requests, api } = reader(`<article><ol><li><p>${bullets[0]}</p><ul><li>${bullets[1]}</li></ul></li><li><p>${bullets[2]}</p></li></ol></article><nav><ul><li>${before}</li></ul></nav>`);
  try {
    await api.translatePage();
    assert.deepEqual(requests, bullets);
    const items = [...window.document.querySelectorAll('article li')];
    items.forEach((item, index) => {
      assert.equal(item.querySelector(':scope > .rk-translation').textContent, `中文：${bullets[index]}`);
    });
    assert.equal(items[0].querySelector(':scope > .rk-translation').nextElementSibling.tagName, 'UL');
    assert.equal(window.document.querySelector('nav .rk-translation'), null);
    await api.translatePage();
    assert.equal(requests.length, 3);
    assert.equal(window.document.querySelectorAll('.rk-translation').length, 3);
  } finally { dom.window.close(); }
});

test('failed list translations retry in place without using error text as source', async () => {
  const { dom, window, requests, api } = reader(`<ul><li>${bullets[0]}</li></ul>`);
  try {
    const sendMessage = window.chrome.runtime.sendMessage;
    window.chrome.runtime.sendMessage = async () => ({ success: false });
    await api.translatePage();
    assert.equal(window.document.querySelectorAll('li > .rk-translation-error').length, 1);
    window.chrome.runtime.sendMessage = sendMessage;
    await api.translatePage();
    assert.deepEqual(requests, [bullets[0]]);
    assert.equal(window.document.querySelectorAll('li > .rk-translation').length, 1);
    assert.equal(window.document.querySelectorAll('.rk-translation-error, .rk-translation-pending').length, 0);
  } finally { dom.window.close(); }
});

test('short text, all heading levels, quotes, captions, definitions, cells and div prose are included', async () => {
  const texts = ['Why?', 'Short paragraph.', 'Short bullet.', 'A quotation.', 'Figure one.', 'Term', 'Definition.', 'Header', 'Cell text.', 'Plain div prose.'];
  const { dom, requests, api } = reader(`<article><header><h3>${texts[0]}</h3></header><p>${texts[1]}</p><ul><li>${texts[2]}</li></ul><blockquote>${texts[3]}</blockquote><figure><figcaption>${texts[4]}</figcaption></figure><dl><dt>${texts[5]}</dt><dd>${texts[6]}</dd></dl><table><tr><th>${texts[7]}</th><td>${texts[8]}</td></tr></table><div>${texts[9]}</div></article>`);
  try { await api.translatePage(); assert.deepEqual(requests, texts); }
  finally { dom.window.close(); }
});

test('identical source text is translated once but rendered at every occurrence', async () => {
  const { dom, window, requests, api } = reader(`<article><p>${before}</p><p>${before}</p></article>`);
  try {
    await api.translatePage();
    assert.deepEqual(requests, [before]);
    assert.equal(window.document.querySelectorAll('.rk-translation').length, 2);
  } finally { dom.window.close(); }
});

test('invalid partial responses retry only missing entries and never remain pending', async () => {
  const { dom, window, api } = reader(`<article>${[before, ...bullets].map(t => `<p>${t}</p>`).join('')}</article>`);
  const calls = [];
  window.chrome.runtime.sendMessage = async ({payload: {paragraphs}}) => {
    calls.push([...paragraphs]);
    return {success: true, translations: paragraphs.length === 3 ? ['有效中文', '  ', {text: 'wrong shape'}] : ['补全中文']};
  };
  try {
    await api.translatePage();
    assert.deepEqual(calls, [[before], bullets, [bullets[1]], [bullets[2]]]);
    assert.equal(window.document.querySelectorAll('.rk-translation').length, 4);
    assert.equal(window.document.querySelectorAll('.rk-translation-pending, .rk-translation-error').length, 0);
  } finally { dom.window.close(); }
});

test('mixed container and paragraph text keep separate translation targets across retries', async () => {
  const { dom, window, requests, api } = reader('<article><div>Container opening.<p>Inner paragraph.</p>Container ending.</div><div><p>Another paragraph.</p>Trailing container text.</div></article>');
  try {
    await api.translatePage();
    assert.equal(window.document.querySelectorAll('.rk-translation').length, 4);
    assert.deepEqual(requests, ['Container opening. Container ending.', 'Inner paragraph.', 'Another paragraph.', 'Trailing container text.']);
    await api.translatePage();
    assert.equal(window.document.querySelectorAll('.rk-translation').length, 4);
    assert.equal(requests.length, 4);
  } finally { dom.window.close(); }
});

test('hidden text, controls, code and extension UI never become article source', async () => {
  const { dom, requests, api } = reader(`<article><p>Visible <em>inline</em><br>prose.</p><div hidden>Hidden attribute.</div><div style="display:none"><p>Hidden ancestor.</p></div><p style="visibility:hidden">Invisible prose.</p><p aria-hidden="true">Hidden to readers.</p><nav>Navigation words.</nav><button>Click me.</button><pre>Code example.</pre><div contenteditable="true">Draft text.</div><span class="rk-note-bubble">My note.</span></article>`);
  try { await api.translatePage(); assert.deepEqual(requests, ['Visible inline prose.']); }
  finally { dom.window.close(); }
});

test('repeated clicks share an in-flight run and later clicks collect new content', async () => {
  const { dom, window, requests, api } = reader('<article><p>Initial content.</p></article>');
  const original = window.chrome.runtime.sendMessage;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  window.chrome.runtime.sendMessage = async message => { await gate; return original(message); };
  try {
    const first = api.translatePage();
    const second = api.translatePage();
    release();
    await Promise.all([first, second]);
    assert.deepEqual(requests, ['Initial content.']);
    window.document.querySelector('article').insertAdjacentHTML('beforeend', '<h6>New heading</h6><p>New content.</p>');
    await api.translatePage();
    assert.deepEqual(requests, ['Initial content.', 'New heading', 'New content.']);
    assert.equal(window.document.querySelectorAll('.rk-translation').length, 3);
  } finally { dom.window.close(); }
});

test('a lost runtime reply exits pending state and allows a later retry', async () => {
  const { dom, window, requests, api } = reader('<p>A complete sentence.</p>');
  const originalSend = window.chrome.runtime.sendMessage;
  const originalTimer = window.setTimeout.bind(window);
  let expire;
  window.setTimeout = (callback, delay) => delay === 130_000 ? (expire = callback, 0) : originalTimer(callback, delay);
  window.chrome.runtime.sendMessage = () => new Promise(() => {});
  try {
    const run = api.translatePage();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(typeof expire, 'function');
    expire();
    await run;
    assert.equal(window.document.querySelectorAll('.rk-translation-error').length, 1);
    window.chrome.runtime.sendMessage = originalSend;
    await api.translatePage();
    assert.deepEqual(requests, ['A complete sentence.']);
    assert.equal(window.document.querySelectorAll('.rk-translation-pending, .rk-translation-error').length, 0);
  } finally { dom.window.close(); }
});

test('all six heading levels are collected, including one-word headings', async () => {
  const { dom, requests, api } = reader('<article>' + Array.from({length: 6}, (_, i) => `<h${i + 1}>Title${i + 1}</h${i + 1}>`).join('') + '</article>');
  try { await api.translatePage(); assert.deepEqual(requests, ['Title1', 'Title2', 'Title3', 'Title4', 'Title5', 'Title6']); }
  finally { dom.window.close(); }
});


test('translation toggle restores original view without touching saved notes or highlights', async () => {
  const { dom, window, requests, api, storage } = reader('<article><p><mark class="rk-annotation">Keep this highlight.</mark> Read this passage.</p><span class="rk-note-bubble">My note</span></article>');
  storage['annotations:test-source'] = [{ id: 'note-1', note: 'My thought', styles: ['highlight'] }];
  const savedNotes = JSON.stringify(storage['annotations:test-source']);
  try {
    api.injectPageActions();
    const toggle = window.document.querySelector('.rk-page-actions-toggle');
    assert.equal(toggle.getAttribute('aria-pressed'), 'false');
    toggle.click();
    await api.translatePage();
    assert.ok(toggle.querySelector('svg'), 'keeps the translation icon when active');
    assert.equal(toggle.getAttribute('aria-pressed'), 'true');
    const translation = window.document.querySelector('.rk-translation');
    assert.equal(translation.hidden, false);
    toggle.click();
    assert.equal(translation.hidden, true);
    assert.equal(window.getComputedStyle(translation).display, 'none');
    assert.equal(toggle.getAttribute('aria-pressed'), 'false');
    assert.equal(window.document.querySelector('.rk-annotation').textContent, 'Keep this highlight.');
    assert.equal(window.document.querySelector('.rk-note-bubble').textContent, 'My note');
    assert.equal(JSON.stringify(storage['annotations:test-source']), savedNotes);
    const calls = requests.length;
    toggle.click();
    await api.translatePage();
    assert.equal(translation.hidden, false);
    assert.equal(requests.length, calls, 'showing again reuses cached translations');
    assert.equal(window.document.querySelectorAll('.rk-translation').length, 1);
  } finally { dom.window.close(); }
});

test('hiding during translation keeps late results hidden and pauses subsequent batches', async () => {
  const { dom, window, requests, api } = reader('<article><p>First block.</p><p>Second block.</p></article>');
  const original = window.chrome.runtime.sendMessage;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  window.chrome.runtime.sendMessage = async message => { await gate; return original(message); };
  try {
    api.injectPageActions();
    const run = api.translatePage();
    await new Promise(resolve => setImmediate(resolve));
    window.document.querySelector('.rk-page-actions-toggle').click();
    release();
    await run;
    assert.equal(requests.length, 1);
    assert.equal(window.document.querySelector('.rk-translation').hidden, true);
    assert.equal(window.document.querySelector('.rk-page-actions-toggle').getAttribute('aria-pressed'), 'false');
    await api.translatePage();
    assert.deepEqual(requests, ['First block.', 'Second block.']);
    assert.equal(window.document.querySelectorAll('.rk-translation:not([hidden])').length, 2);
  } finally { release(); dom.window.close(); }
});

test('X article keeps linked text in its paragraph and skips view counts', async () => {
  const { dom, window, requests, api } = reader(`<article>
    <div data-testid="twitter-article-title">Annual outlook</div>
    <div role="group"><a href="/author/status/1/analytics"><span>46M</span></a></div>
    <div data-testid="twitter-article-rich-text-view">
      <div class="public-DraftStyleDefault-block" data-block="true"><span>Each </span><a href="/one"><div style="display:inline">year brings changes</div></a><span>. Events (</span><div style="display:inline-block"><a href="/two"><span>Project 4.5</span></a></div><span>) feel distant.</span></div>
    </div>
  </article>`, 'https://x.com/author/status/1');
  try {
    await api.translatePage();
    assert.deepEqual(requests, ['Annual outlook', 'Each year brings changes. Events (Project 4.5) feel distant.']);
    const paragraph = window.document.querySelector('[data-block]');
    assert.equal(paragraph.lastElementChild.className, 'rk-translation');
    assert.equal(paragraph.lastElementChild.textContent, `中文：${requests[1]}`);
    assert.equal(window.document.querySelectorAll('article .rk-translation').length, 2);
  } finally { dom.window.close(); }
});

test('X Draft paragraphs keep split links, punctuation and real numbers across retries', async () => {
  const { dom, window, requests, api } = reader(`<article>
    <div role="group"><div role="button">3.1K</div><div>46M</div></div>
    <div data-block="true"><div class="public-DraftStyleDefault-block"><span>See (</span><a href="/math"><div>Ma</div><div>th</div></a><span>).</span><span hidden>Hidden</span></div></div>
    <div data-block="true">Revenue reached <div><a href="/data">46M</a></div>.</div>
    <div><a href="/user/status/3/analytics"><div>75K</div></a></div>
  </article>`, 'https://x.com/i/article/1');
  try {
    await api.translatePage();
    await api.translatePage();
    assert.deepEqual(requests, ['See (Math).', 'Revenue reached 46M.']);
    assert.equal(window.document.querySelectorAll('[data-block] .rk-translation').length, 2);
    assert.equal(window.document.querySelector('a .rk-translation, [role="group"] .rk-translation'), null);
    assert.equal(window.document.querySelector('a[href="/math"]').textContent, 'Math');
  } finally { dom.window.close(); }
});

test('X inline wrappers work without Draft markers and leave neighboring paragraphs separate', async () => {
  const { dom, requests, api } = reader(`<article>
    <div>See (<div style="display:inline-flex"><a href="/a"><div>details</div></a></div>).</div>
    <div>More <a href="/b"><div>here</div></a>.</div>
  </article>`, 'https://mobile.twitter.com/author/status/1');
  try {
    await api.translatePage();
    assert.deepEqual(requests, ['See (details).', 'More here.']);
  } finally { dom.window.close(); }
});

test('other sites retain regular block and group handling', async () => {
  const { dom, requests, api } = reader(`<div role="group"><button>Toggle</button>
    <div data-block="true"><div>First paragraph.</div><div>Second paragraph.</div></div>
    <a href="/user/status/3/analytics">Analytics guide</a></div>`, 'https://examplex.com/');
  try {
    await api.translatePage();
    assert.deepEqual(requests, ['First paragraph.', 'Second paragraph.', 'Analytics guide']);
  } finally { dom.window.close(); }
});

const xFeed = 'https://x.com/home';
const tickX = window => new Promise(resolve => window.setTimeout(resolve, 230));

test('X aligns each line with Chinese without breaking links, emoji or original text nodes', async () => {
  const { dom, window, requests, api } = reader(`<article data-testid="tweet"><div data-testid="tweetText"><span>Start here.

Read </span><a href="/story">the story</a><span> now.<img alt="📚"><br>One more line.
Final thought.</span></div></article>`, xFeed);
  try {
    const post = window.document.querySelector('[data-testid="tweetText"]');
    const original = post.innerHTML;
    const link = post.querySelector('a');
    api.injectPageActions();
    await api.translatePage();
    const lines = ['Start here.', 'Read the story now.📚', 'One more line.', 'Final thought.'];
    assert.deepEqual(requests, lines);
    const slots = [...post.querySelectorAll('.rk-translation')];
    assert.deepEqual(slots.map(el => el.textContent), lines.map(line => '中文：' + line));
    assert.ok(slots[0].compareDocumentPosition(link) & window.Node.DOCUMENT_POSITION_FOLLOWING);
    assert.equal(link.querySelector('.rk-translation'), null);
    assert.ok(slots.every(el => el.lang === 'zh-CN' && !el.hidden));
    window.document.querySelector('.rk-page-actions-toggle').click();
    assert.equal(post.innerHTML, original);
    assert.equal(post.querySelector('a'), link);
    await api.translatePage();
    assert.deepEqual(requests, lines, 'cached on re-opening');
  } finally { dom.window.close(); }
});

test('X only translates reading content, including quotes and replies, once per unique text', async () => {
  const { dom, window, requests, api } = reader(`
    <nav>Notifications</nav><aside><div data-testid="tweetText">Trending</div></aside>
    <article data-testid="tweet"><div data-testid="User-Name">Lynn</div><time>1m</time>
    <div data-testid="tweetText">A post.<button>Translate post</button><span data-testid="tweet-text-show-more-link">Show more</span></div>
    <div role="link"><div data-testid="tweetText">Quoted post.</div></div>
    <div role="group"><button>Likes</button>46K</div></article>
    <article data-testid="tweet"><div data-testid="tweetText">A reply.</div></article>
    <div data-testid="tweetText">A reply.</div>
    <div data-testid="tweetText">中文里提到了 AI</div><div data-testid="tweetText">@lee #Read https://t.co/xyz</div>
    <div contenteditable="true"><div data-block="true">Unsent draft</div></div>
    <div hidden><div data-testid="tweetText">Private draft</div></div>
    <div data-testid="UserDescription">Writer and reader.</div>`, xFeed);
  try {
    await api.translatePage();
    assert.deepEqual(requests, ['A post.', 'Quoted post.', 'A reply.', 'Writer and reader.']);
    assert.equal(window.document.querySelectorAll('.rk-translation').length, 5);
    window.history.pushState({}, '', '/messages/42');
    window.document.body.insertAdjacentHTML('beforeend', '<div data-testid="tweetText">Private message.</div>');
    await api.translatePage();
    assert.equal(requests.length, 4);
  } finally { dom.window.close(); }
});

test('X follows the viewport and stops following new posts in original view', async () => {
  const { dom, window, requests, api } = reader('<div data-testid="tweetText">Far down.</div>', xFeed);
  try {
    api.injectPageActions();
    let top = 3000;
    window.document.querySelector('[data-testid]').getBoundingClientRect = () => ({ top, bottom: top + 40 });
    await api.translatePage();
    assert.deepEqual(requests, []);
    window.document.body.insertAdjacentHTML('beforeend', '<div data-testid="tweetText">New arrival.</div>');
    await tickX(window);
    assert.deepEqual(requests, ['New arrival.']);
    top = 40;
    window.dispatchEvent(new window.Event('scroll'));
    await tickX(window);
    assert.deepEqual(requests, ['New arrival.', 'Far down.']);
    window.document.querySelector('.rk-page-actions-toggle').click();
    window.document.body.insertAdjacentHTML('beforeend', '<div data-testid="tweetText">Hidden.</div>');
    await tickX(window);
    assert.equal(requests.length, 2);
    assert.equal(window.document.querySelectorAll('.rk-translation').length, 0);
  } finally { dom.window.close(); }
});

test('X replaces stale replies when a post expands during a request', async () => {
  const { dom, window, requests, api } = reader('<div data-testid="tweetText">Preview…</div>', xFeed);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const send = window.chrome.runtime.sendMessage;
  window.chrome.runtime.sendMessage = async message => {
    if (message.action === 'cancelArticleTranslation') return;
    const response = send(message);
    if (message.payload.paragraphs[0] === 'Preview…') await gate;
    return response;
  };
  try {
    const run = api.translatePage();
    await new Promise(resolve => setImmediate(resolve));
    const root = window.document.querySelector('[data-testid]');
    root.firstChild.data = 'Full post.\nA second point.';
    await tickX(window);
    release();
    await run;
    await tickX(window);
    assert.deepEqual(requests, ['Preview…', 'Full post.', 'A second point.']);
    assert.equal(root.querySelectorAll('.rk-translation').length, 2);
    assert.doesNotMatch(root.textContent, /Preview/);
  } finally { release(); dom.window.close(); }
});

test('X splits continuous long prose only at sentence boundaries and restores it exactly', async () => {
  const prose = Array.from({length: 9}, (_, i) => `Sentence ${i} gives another example of reading English with Chinese context.`).join(' ');
  const { dom, window, requests, api } = reader(`<div data-testid="tweetText">${prose}</div>`, xFeed);
  try {
    api.injectPageActions();
    await api.translatePage();
    assert.ok(requests.length >= 2);
    assert.ok(requests.every(t => t.endsWith('.')));
    assert.equal(requests.join(' '), prose);
    window.document.querySelector('.rk-page-actions-toggle').click();
    assert.equal(window.document.querySelector('[data-testid]').textContent, prose);
  } finally { dom.window.close(); }
});

test('X errors wait for explicit retry and clamped posts keep native Show more visible', async () => {
  const { dom, window, requests, api } = reader('<article data-testid="tweet"><div data-testid="tweetText" style="-webkit-line-clamp:3">Try again.</div><button>Show more</button></article>', xFeed);
  try {
    const send = window.chrome.runtime.sendMessage;
    window.chrome.runtime.sendMessage = async () => ({ success: false });
    await api.translatePage();
    window.chrome.runtime.sendMessage = send;
    window.dispatchEvent(new window.Event('scroll'));
    await tickX(window);
    assert.deepEqual(requests, []);
    await api.translatePage();
    assert.deepEqual(requests, ['Try again.']);
    assert.equal(window.document.querySelectorAll('.rk-translation-error').length, 0);
    assert.equal(window.document.querySelector('article > .rk-translation')?.textContent, '中文：Try again.');
  } finally { dom.window.close(); }
});

function chooseTerm(window, api, term) {
  const range = window.document.createRange();
  const node = window.document.querySelector('#line').firstChild;
  const start = node.data.indexOf(term);
  assert.ok(start >= 0);
  range.setStart(node, start);
  range.setEnd(node, start + term.length);
  range.getClientRects = () => [{top: 80, left: 42, right: 90, bottom: 100, width: 48, height: 20}];
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  api.showToolbarForSelection();
}

test('X word lookup uses one sentence and displays pronunciation, grammar and sense without touching the post', async () => {
  const { dom, window, api } = reader('<div id="line" data-testid="tweetText">Other sentence. The river bank was steep. More text.</div>', xFeed);
  try {
    await api.translatePage();
    const calls = [];
    window.chrome.runtime.sendMessage = async ({payload}) => {
      calls.push(JSON.parse(JSON.stringify(payload)));
      return {success: true, translations: ['/bæŋk/|n.|河岸']};
    };
    chooseTerm(window, api, 'bank');
    await tickX(window);
    assert.deepEqual(calls, [{mode: 'lookup', source: {context: 'The river bank was steep.'}, paragraphs: ['bank']}]);
    const card = window.document.querySelector('.rk-lookup');
    assert.equal(card.querySelector('.rk-lookup-term').textContent, 'bank');
    assert.equal(card.querySelector('.rk-lookup-ipa').textContent, '/bæŋk/');
    assert.equal(card.querySelector('.rk-lookup-definition').textContent, 'n.河岸');
    assert.equal(window.getSelection().toString(), 'bank');
    assert.ok(window.document.querySelector('.rk-toolbar .rk-save-tool'));
    chooseTerm(window, api, 'bank');
    await tickX(window);
    assert.equal(calls.length, 1);
    window.document.querySelector('.rk-lookup-close').click();
    assert.equal(window.document.querySelector('.rk-toolbar'), null);
    assert.equal(window.document.querySelectorAll('#line .rk-translation').length, 1);
  } finally { dom.window.close(); }
});

test('lookup in original view is explicit, handles phrases, failed replies and old companions', async () => {
  const { dom, window, api } = reader('<p id="line">Consider the opportunity cost.</p>');
  try {
    let count = 0;
    window.chrome.runtime.sendMessage = async () => ++count === 1 ? {success:false} : {success:true, translations:['机会成本']};
    chooseTerm(window, api, 'opportunity cost');
    await tickX(window);
    assert.equal(count, 0);
    const action = window.document.querySelector('.rk-lookup-action');
    action.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(action.textContent, 'Retry');
    action.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(window.document.querySelector('.rk-lookup-definition').textContent, '机会成本');
    assert.equal(count, 2);
    assert.equal(window.document.querySelector('.rk-translation'), null);
  } finally { dom.window.close(); }
});

test('late word results cannot overwrite a newer selection and no lookup is offered inside X editors or DMs', async () => {
  const { dom, window, api } = reader('<div data-testid="tweetText" id="line">First word. Second word.</div>', xFeed);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  try {
    await api.translatePage();
    window.chrome.runtime.sendMessage = async ({payload}) => {
      if (payload.paragraphs[0] === 'First') await gate;
      return {success:true, translations:[payload.paragraphs[0] === 'First' ? '第一' : '第二']};
    };
    chooseTerm(window, api, 'First');
    await tickX(window);
    chooseTerm(window, api, 'Second');
    await tickX(window);
    release();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(window.document.querySelector('.rk-lookup-definition').textContent, '第二');
    window.document.querySelector('#line').setAttribute('contenteditable', 'true');
    chooseTerm(window, api, 'word');
    assert.equal(window.document.querySelector('.rk-lookup'), null);
    window.document.querySelector('#line').removeAttribute('contenteditable');
    window.history.pushState({}, '', '/messages/20');
    chooseTerm(window, api, 'word');
    assert.equal(window.document.querySelector('.rk-lookup'), null);
  } finally { release(); dom.window.close(); }
});

const flushX = () => new Promise(resolve => setImmediate(resolve));

test('X expanded post shows the last paragraph while the fourth is slow, with no duplicate cache requests', async () => {
  const lines = [before, ...bullets, after];
  const { dom, window, api, requests } = reader(`<div data-testid="tweetText">${lines.slice(0,3).join('\n')}</div>`, xFeed);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  try {
    api.injectPageActions();
    await api.translatePage();
    const send = window.chrome.runtime.sendMessage;
    window.chrome.runtime.sendMessage = async message => {
      const reply = send(message);
      if (message.payload.paragraphs.includes(lines[3])) await gate;
      return reply;
    };
    const post = window.document.querySelector('[data-testid]');
    post.textContent = lines.join('\n');
    await tickX(window);
    const slots = post.querySelectorAll('.rk-translation');
    assert.equal(slots.length, 5);
    assert.ok(slots[3].classList.contains('rk-translation-pending'));
    assert.equal(slots[4].textContent, '中文：' + after);
    window.dispatchEvent(new window.Event('scroll'));
    await tickX(window);
    release();
    await flushX();
    assert.equal(slots[3].textContent, '中文：' + lines[3]);
    window.document.querySelector('.rk-page-actions-toggle').click();
    await api.translatePage();
    assert.deepEqual(requests, lines);
  } finally { release(); dom.window.close(); }
});

test('X reserves at most three requests, prioritizes the open post, and stops queued work on hide', async () => {
  const {dom, window, api} = reader(`
    <article><div data-testid="tweetText">Earlier reply.</div></article>
    <article><a href="/author/status/42"><time></time></a><div data-testid="tweetText">First.\nSecond.\nThird.\nFourth.</div></article>
    <article><div data-testid="tweetText">Next reply.</div></article>`, 'https://x.com/author/status/42');
  const calls = [], releases = [];
  window.chrome.runtime.sendMessage = async ({ action, payload }) => {
    if (action !== 'translateArticle') return;
    calls.push(...payload.paragraphs);
    await new Promise(resolve => releases.push(resolve));
    return { success:true, translations:['翻译'] };
  };
  try {
    api.injectPageActions();
    const run = api.translatePage();
    await flushX();
    assert.deepEqual(calls, ['First.', 'Second.', 'Third.']);
    releases[1]();
    await flushX();
    assert.deepEqual(calls, ['First.', 'Second.', 'Third.', 'Fourth.']);
    window.document.querySelector('.rk-page-actions-toggle').click();
    releases.forEach(resolve => resolve());
    await run;
    assert.equal(calls.length, 4);
    assert.equal(window.document.querySelectorAll('.rk-translation').length, 0);
  } finally { releases.forEach(resolve => resolve()); dom.window.close(); }
});

test('X inline retry cancels a slow paragraph and late replies cannot overwrite its replacement', async () => {
  const { dom, window, api } = reader('<div data-testid="tweetText">Slow.\nFast.</div>', xFeed);
  const timers = [], calls = [];
  const schedule = window.setTimeout.bind(window);
  window.setTimeout = (fn, ms) => ms === 6000 ? timers.push(fn) : schedule(fn,ms);
  let release;
  window.chrome.runtime.sendMessage = async message => {
    calls.push(message);
    if (message.action === 'cancelArticleTranslation') return;
    if (calls.length === 1) {
      await new Promise(resolve => { release = resolve; });
      return {success:true, translations:['旧回复']};
    }
    return {success:true, translations:[message.payload.paragraphs[0] === 'Slow.' ? '新回复' : '已完成']};
  };
  try {
    const run = api.translatePage();
    await flushX();
    timers[0]();
    const retry = window.document.querySelector('.rk-x-retry');
    assert.ok(retry);
    retry.click();
    await flushX();
    assert.deepEqual(calls.map(c => c.action), ['translateArticle','translateArticle','cancelArticleTranslation','translateArticle']);
    assert.equal(calls[2].requestId, calls[0].requestId);
    assert.notEqual(calls[0].requestId, calls[3].requestId);
    release();
    await run;
    await flushX();
    assert.deepEqual([...window.document.querySelectorAll('.rk-translation')].map(e=>e.textContent), ['新回复','已完成']);
  } finally { release?.(); dom.window.close(); }
});

test('X times out one paragraph independently and the menu can retry it during other work', async () => {
  const {dom, window, api} = reader('<div data-testid="tweetText">Timeout.\nBusy.</div>', xFeed);
  const deadlines = [], calls = [];
  const schedule = window.setTimeout.bind(window);
  window.setTimeout = (fn, ms) => ms === 25000 ? deadlines.push(fn) : schedule(fn,ms);
  let release;
  window.chrome.runtime.sendMessage = async ({action,payload}) => {
    if (action !== 'translateArticle') return;
    calls.push(payload.paragraphs[0]);
    if (calls.length === 1) return new Promise(()=>{});
    if (calls.length === 2) await new Promise(resolve => {release=resolve;});
    return {success:true, translations:['完成']};
  };
  try {
    const run = api.translatePage();
    await flushX();
    deadlines[0]();
    await flushX();
    assert.ok(window.document.querySelector('.rk-translation-error .rk-x-retry'));
    const second = api.translatePage();
    await flushX();
    assert.deepEqual(calls, ['Timeout.', 'Busy.', 'Timeout.']);
    release();
    await Promise.all([run,second]);
    assert.equal(window.document.querySelectorAll('.rk-translation-pending, .rk-translation-error').length, 0);
  } finally {release?.(); dom.window.close();}
});

test('X remembers an inline retry queued behind three busy requests across scroll', async () => {
  const {dom, window, api} = reader('<div data-testid="tweetText">Fail.\nBusy A.\nBusy B.\nBusy C.</div>', xFeed);
  const calls = [], releases = [];
  window.chrome.runtime.sendMessage = async ({payload}) => {
    const [text] = payload.paragraphs;
    calls.push(text);
    if (calls.length === 1) return {success:false};
    if (text.startsWith('Busy')) await new Promise(resolve => releases.push(resolve));
    return {success:true, translations:['完成']};
  };
  try {
    const run = api.translatePage();
    await flushX();
    assert.equal(releases.length, 3);
    window.document.querySelector('.rk-x-retry').click();
    window.dispatchEvent(new window.Event('scroll'));
    await tickX(window);
    assert.equal(calls.length, 4);
    releases.forEach(resolve => resolve());
    await run;
    assert.equal(calls[4], 'Fail.');
    assert.equal(window.document.querySelector('.rk-translation').textContent, '完成');
  } finally {releases.forEach(resolve => resolve()); dom.window.close();}
});
