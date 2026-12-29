// Shared by the service worker and the local report. Only these fixed counters
// can enter the report. No event log, page identity, arbitrary labels or strings.
globalThis.AtlasUsage = (() => {
  const key = 'atlasUsageV1';
  const actions = {
    xRead: 'X · Start bilingual reading', xLookup: 'X · Manual lookup',
    webRead: 'Web · Start bilingual reading', webLookup: 'Web · Manual lookup',
    highlight: 'Highlight', underline: 'Underline', annotation: 'Save a margin note',
    excerpt: 'Save a web excerpt', panel: 'YouTube · Open panel',
    overview: 'Open Overview tab', transcript: 'Open Transcript tab', notes: 'Open Notes tab',
    library: 'Open Library tab', libraryPlay: 'Reopen watched video',
    search: 'Search transcript', seek: 'Jump from transcript', follow: 'Resume following playback',
    copy: 'Copy transcript', download: 'Export transcript', importFile: 'Import subtitles',
    explain: 'Explain selection', bookmark: 'Bookmark a video moment', quote: 'Save transcript excerpt',
    thought: 'Save a thought', replay: 'Replay from a note', sync: 'Manually sync note',
    captionsOn: 'Turn captions on', captionsOff: 'Turn captions off',
    captionSize: 'Resize captions', float: 'Open floating captions'
  };
  const signals = {
    xSeen: 'X · Translations in view ≥ 1.5 s', xHover: 'X · Hover to compare ≥ 0.7 s',
    overviewSeen: 'Overview in view ≥ 3 s', transcriptSeen: 'Transcript in view ≥ 3 s',
    xAuto: 'X · Automatic word lookup', xCache: 'X · Cached paragraphs reused',
    retryX: 'X · Retry a paragraph', retryMenu: 'Retry from page menu',
    retryVideo: 'YouTube · Retry transcript or translation'
  };
  const jobs = {
    xRequest: 'X paragraphs', webRequest: 'Web batches', lookupRequest: 'Word lookup',
    transcriptRequest: 'Transcript retrieval', subtitleRequest: 'Subtitle batches',
    overviewRequest: 'Overview requests', explanationRequest: 'Explanations',
    saveRequest: 'Save video note', importRequest: 'Subtitle imports', syncRequest: 'Manual sync'
  };
  const times = { watch: 'YouTube playback', bilingual: 'Translated captions visible' };
  const reasons = {
    timeout: 'Timed out', connection: 'Connection unavailable', auth: 'Key or access',
    limit: 'Rate limited', format: 'Invalid reply', missing: 'Missing captions',
    provider: 'Service error', other: 'Other failure', cancelled: 'Cancelled'
  };
  const feedback = { wrong: 'Translation quality', missed: 'Missing text', layout: 'Layout', confusing: 'Hard to use', lag: 'Too slow' };
  const areas = {x:'X',web:'Web',video:'YouTube'};
  const flags = Object.fromEntries(Object.entries(areas).flatMap(([area,label]) =>
    Object.entries(feedback).map(([id,name]) => [area+'_'+id,label+' · '+name])));
  const fields = {...actions, ...signals, ...jobs, ...times, ...flags};
  const has = (object, id) => typeof id === 'string' && Object.hasOwn(object, id);
  function day(date = new Date(), offset = 0) {
    const d = new Date(date);
    d.setDate(d.getDate() + offset);
    return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
  }
  function empty(enabled = false, date = new Date()) {
    return {enabled, since: enabled ? day(date) : null, days: {}};
  }
  function prune(data, date) {
    const cutoff = day(date, -89);
    for (const d of Object.keys(data.days)) if (d < cutoff) delete data.days[d];
  }
  function add(data, date, version, id, value = 1, outcome = 'ok', elapsed = 0) {
    if (!data.enabled || !has(fields,id) || !/^\d+(\.\d+){1,3}$/.test(version)) return;
    const amount = has(times,id) ? Math.round(Math.min(120000, value)) : 1;
    if (!(amount > 0)) return;
    const versions = data.days[day(date)] ??= {};
    const stats = versions[version] ??= {};
    const cell = stats[id] ??= {n:0};
    cell.n += amount;
    if (has(jobs,id)) {
      if (has(reasons,outcome)) cell[outcome] = (cell[outcome] || 0) + 1;
      if (elapsed >= 6000 && outcome !== 'cancelled') cell.slow = (cell.slow || 0) + 1;
    }
  }
  function reason(response) {
    if (response?.success === true) return 'ok';
    const error = String(response?.error || '');
    if (/timeout|timed out|deadline/i.test(error)) return 'timeout';
    if (/abort/i.test(error)) return 'cancelled';
    if (/429|rate.limit/i.test(error)) return 'limit';
    if (/401|403|api.?key|unauthorized/i.test(error)) return 'auth';
    if (/invalid|json|mismatch|parse/i.test(error)) return 'format';
    if (/fetch failed|failed to fetch|network|connection|unreachable|econn/i.test(error)) return 'connection';
    if (/no (available )?(transcript|caption)|caption.*unavailable/i.test(error)) return 'missing';
    if (/request_failed|5\d\d/i.test(error)) return 'provider';
    return 'other';
  }

  // Reconstruct the export from permitted fields, even for legacy or damaged data.
  function report(data, length, date = new Date()) {
    const days = {}, totals = {}, counts = {}, versions = new Set();
    const active = new Set();
    for (let i = 1-length; i <= 0; i++) {
      const d = day(date,i);
      const bucket = days[d] = {};
      counts[d] = 0;
      for (const [version, stats] of Object.entries(data.days[d] || {})) {
        if (!/^\d+(\.\d+){1,3}$/.test(version)) continue;
        for (const [id, raw] of Object.entries(stats)) {
          if (!has(fields,id) || !Number.isSafeInteger(raw?.n) || raw.n < 1) continue;
          versions.add(version);
          const cell = (bucket[version] ??= {})[id] = {};
          const total = totals[id] ??= {n:0, days:0, failed:0, slow:0, cancelled:0};
          if (total.last !== d) total.days++;
          total.last = d;
          for (const field of has(jobs,id) ? ['n','slow',...Object.keys(reasons)] : ['n']) {
            const n = raw[field];
            if (!Number.isSafeInteger(n) || n < 1) continue;
            cell[field] = n;
            total[field] = (total[field] || 0) + n;
            if (has(reasons,field) && field !== 'cancelled') total.failed += n;
          }
          if (has(actions,id)) {
            counts[d] += cell.n;
            active.add(d);
          }
        }
      }
    }
    const ranking = Object.keys(actions).filter(id => totals[id]).sort((a,b) =>
      totals[b].n - totals[a].n || totals[b].days - totals[a].days);
    return {days, counts, totals, ranking, versions:[...versions], active:active.size,
      unused:Object.keys(actions).filter(id => !totals[id]), count:Object.values(counts).reduce((a,b)=>a+b,0)};
  }
  return {key, actions, signals, jobs, times, feedback, flags, reasons, has, day, empty, prune, add, reason, report};
})();
