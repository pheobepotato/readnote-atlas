(() => {
  const U = AtlasUsage;
  const $ = id => document.getElementById(id);
  const el = (tag, text, cls) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (cls) element.className = cls;
    return element;
  };
  const format = n => n.toLocaleString('en-US');
  const duration = ms => ms < 60000 ? Math.floor(ms / 1000) + ' sec' : Math.round(ms / 60000) + ' min';
  const dateLabel = day => new Date(day + 'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric'});
  let data = U.empty(), report;
  function draw() {
    const length = Number($('period').value);
    report = U.report(data,length);
    const {counts, totals, ranking, active, count, unused} = report;
    const dates = Object.keys(counts);
    $('status').textContent = data.enabled ? 'Recording locally since ' + data.since :
      data.since ? 'Recording paused' : 'Optional local report · Off';
    document.querySelector('.privacy').classList.toggle('on',data.enabled);
    $('toggle').textContent = data.enabled ? 'Pause' : data.since ? 'Resume' : 'Enable tracking';
    $('toggle').disabled = false;
    $('days').textContent = active;
    $('actions').textContent = format(count);
    $('features').textContent = ranking.length;
    const jobs = Object.keys(U.jobs).filter(id => totals[id]);
    const failures = jobs.reduce((n,id) => n+totals[id].failed,0);
    $('errors').textContent = format(failures);
    $('from').textContent = dateLabel(dates[0]);
    $('to').textContent = length > 1 ? 'Today' : '';
    const ceiling = Math.max(1,...Object.values(counts));
    $('bars').replaceChildren(...dates.map(d => {
      const bar = el('span',undefined,counts[d] ? '' : 'zero');
      bar.style.height = (100*counts[d]/ceiling)+'%';
      bar.title = d + ' · ' + counts[d] + ' actions';
      bar.setAttribute('aria-label',bar.title);
      return bar;
    }));
    const mostDays = [...ranking].sort((a,b) => totals[b].days-totals[a].days)[0];
    $('summary').textContent = mostDays
      ? U.actions[mostDays] + ' appeared on ' + totals[mostDays].days + ' of ' + active + ' active days.'
      : data.enabled ? 'No actions yet in this period. Try turning on translation in a new tab.' :
        'Enable recording to start measuring from now on. Previous browsing is never imported.';
    const sort = $('sort').value;
    const order = sort === 'days' ? [...ranking].sort((a,b) => totals[b].days-totals[a].days) : ranking;
    $('ranking').replaceChildren(...order.map(id => {
      const row = el('div',undefined,'rank');
      const t = totals[id];
      const track = el('div',undefined,'track'), bar = el('div');
      bar.style.width = (100*t[sort]/totals[order[0]][sort])+'%';
      track.append(bar);
      row.append(el('span',U.actions[id]),el('strong',format(t.n)+' × · '+t.days+'d'),track);
      return row;
    }));
    if (!ranking.length) $('ranking').append(el('p','Feature rankings will appear as you use Atlas.'));
    $('unusedLabel').textContent = unused.length + ' features with no recorded actions';
    $('unused').replaceChildren(...unused.map(id => el('li',U.actions[id])));
    $('signals').replaceChildren(...Object.entries({...U.times,...U.signals}).map(([id,label]) => {
      const row = el('div',undefined,'row signal');
      const n = totals[id]?.n || 0;
      row.append(el('span',label),el('strong',(U.has(U.times,id) ? duration(n) : format(n)) + (n ? ' · ' + totals[id].days + 'd' : '')));
      return row;
    }));
    for (const [id, name] of Object.entries(U.feedback)) {
      const btn = $(id);
      btn.disabled = !data.enabled;
      btn.replaceChildren(name,el('b',totals[$('area').value+'_'+id]?.n || 0));
    }
    const problems = Object.keys(U.flags).filter(id=>totals[id]).map(id=>U.flags[id]+' × '+totals[id].n);
    $('flagNote').textContent = problems.join('  /  ');
    const table = el('table'), header = el('tr');
    for (const label of ['Request','Completed','Slow','Failed','Failure rate','Cancelled','Likely cause']) header.append(el('th',label));
    table.append(header);
    jobs.sort((a,b)=>totals[b].failed-totals[a].failed || totals[b].n-totals[a].n);
    for (const id of jobs) {
      const t = totals[id], completed = t.n-t.cancelled;
      const row = el('tr');
      const issues = Object.keys(U.reasons).filter(r => r !== 'cancelled' && t[r])
        .sort((a,b)=>t[b]-t[a]).map(r => U.reasons[r]+' × '+t[r]);
      const rate = completed ? (100*t.failed/completed).toFixed(1)+'%' : '–';
      for (const value of [U.jobs[id],completed,t.slow,t.failed,rate,t.cancelled,issues.join(' · ') || '–'])
        row.append(el('td',value));
      if (t.failed) row.children[3].className = 'warn';
      table.append(row);
    }
    $('requests').replaceChildren(jobs.length ? table : el('p','No measured requests in this period.'));
    $('export').disabled = !report.versions.length;
    $('clear').disabled = !Object.keys(data.days).length;
    $('version').textContent = 'Atlas '+chrome.runtime.getManifest().version+' · Local time'+ (report.versions.length>1 ? ' · Includes versions '+report.versions.join(', ') : '');
  }

  async function control(command) {
    try {
      if (!await chrome.runtime.sendMessage({action:'usageControl',command})) throw new Error();
      data = (await chrome.storage.local.get(U.key))[U.key] || U.empty();
      draw();
      $('notice').textContent = '';
      if (U.has(U.flags,command)) $('notice').textContent = 'Recorded locally · ' + U.flags[command];
      if (command === 'clear') $('flagNote').textContent = '';
    } catch {
      $('notice').textContent = 'Report unavailable. Open it in a regular Chrome tab and reload.';
    }
  }
  for (const [id,name] of Object.entries(U.feedback)) {
    const button = el('button',name);
    button.id = id;
    button.disabled = true;
    button.onclick = () => control($('area').value+'_'+id);
    $('flags').append(button);
  }
  $('period').onchange = $('sort').onchange = $('area').onchange = draw;
  $('toggle').onclick = () => control(data.enabled ? 'pause' : 'enable');
  $('clear').onclick = () => {
    if (confirm('Delete all local usage totals for every period? This cannot be undone. Your notes and settings will stay.')) control('clear');
  };
  $('export').onclick = () => {
    const payload = {schema:1, unit:'Daily totals. watch and bilingual are milliseconds.', labels:{
      ...U.actions, ...U.jobs, ...U.signals, ...U.flags, ...U.times, ...U.reasons
    }, dailyByVersion:report.days, totals:report.totals};
    const link = el('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
    link.download = 'Atlas-usage-'+U.day()+'-'+$('period').value+'d.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1500);
  };
  chrome.storage.onChanged.addListener((changes,area) => {
    if (area !== 'local' || !changes[U.key]) return;
    data = changes[U.key].newValue || U.empty();
    draw();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') draw();
  });
  void control('read');
})();
