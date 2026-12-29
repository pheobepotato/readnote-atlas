// One writer for all extension pages, including simultaneous paragraph replies.
// Errors here never interrupt reading, note saving or translation.
globalThis.AtlasUsageWorker = (() => {
  const U = globalThis.AtlasUsage;
  const version = chrome.runtime.getManifest().version;
  let queue = Promise.resolve();
  function change(operation) {
    const date = new Date();
    const next = queue.then(async () => {
      const stored = (await chrome.storage.local.get(U.key))[U.key] || U.empty();
      const data = operation(stored, date);
      if (!data) return;
      U.prune(data,date);
      await chrome.storage.local.set({[U.key]: data});
    });
    queue = next.catch(() => {});
    return next;
  }
  function record(id, value, outcome, elapsed) {
    if (!id) return;
    void change((data,date) => {
      if (!data.enabled) return;
      U.add(data,date,version,id,value,outcome,elapsed);
      return data;
    });
  }
  function control(command) {
    return change((data,date) => {
      if (command === 'clear') return U.empty(data.enabled,date);
      if (command === 'enable') {
        data.enabled = true;
        data.since ||= U.day(date);
      }
      if (command === 'pause') data.enabled = false;
      if (U.has(U.flags,command)) U.add(data,date,version,command);
      return data;
    });
  }
  function jobFor(message, sender) {
    switch (message.action) {
      case 'translateArticle':
        if (message.payload?.mode === 'lookup') return 'lookupRequest';
        return message.requestId ? 'xRequest' : 'webRequest';
      case 'fetchTranscript': return 'transcriptRequest';
      case 'translateOverlayBatch': return 'subtitleRequest';
      case 'analyzeTranscript': return 'overviewRequest';
      case 'explainSelection': return 'explanationRequest';
      case 'saveNote': return 'saveRequest';
      case 'syncNote': return 'syncRequest';
      case 'importCaptions': return sender.url === chrome.runtime.getURL('sidepanel.html') ? 'importRequest' : null;
      default: return null;
    }
  }
  function observe(message, sender, respond) {
    if (sender.tab?.incognito || chrome.extension?.inIncognitoContext) return respond;
    const job = jobFor(message, sender);
    let action;
    switch (message.action) {
      case 'saveNote': action = message.noteOnly ? 'thought' : message.selectedText ? 'quote' : 'bookmark'; break;
      case 'setOverlayMode': action = message.mode === 'off' ? 'captionsOff' : 'captionsOn'; break;
      case 'syncNote': action = 'sync'; break;
      case 'importCaptions': if (job) action = 'importFile'; break;
      case 'explainSelection': action = 'explain'; break;
    }
    if (action) record(action);
    if (!job) return respond;
    const start = Date.now();
    return result => {
      let status = U.reason(result);
      const elapsed = Date.now() - start;
      if (status === 'ok' && message.action === 'translateArticle' &&
          (!Array.isArray(result.translations) || result.translations.length !== message.payload?.paragraphs?.length ||
           result.translations.some(t => typeof t !== 'string' || !t.trim()))) status = 'format';
      if (job === 'syncRequest' && status === 'ok' && result.note?.knowledgeSync?.status !== 'synced') status = 'other';
      record(job, 1, status, elapsed);
      respond(result);
    };
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.tab?.incognito || chrome.extension?.inIncognitoContext) return;
    if (message.action === 'openUsage') {
      chrome.tabs.create({url:chrome.runtime.getURL('usage.html')}).then(() => respond(true), () => respond(false));
      return true;
    }
    if (message.action === 'usageControl' && sender.url?.split(/[?#]/)[0] === chrome.runtime.getURL('usage.html')) {
      control(message.command).then(() => respond(true), () => respond(false));
      return true;
    }
    if (message.action === 'usageEvent') {
      const id = message.id;
      if (U.has(U.actions,id) || U.has(U.signals,id)) record(id);
      if (U.has(U.times,id) && Number.isFinite(message.ms)) record(id,message.ms);
      queue.then(() => respond(true));
      return true;
    }
  });
  return {observe};
})();
