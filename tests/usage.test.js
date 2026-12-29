const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {JSDOM} = require('jsdom');
const read = file => fs.readFileSync(require.resolve('../' + file), 'utf8');
require('../usage.js');
const U = globalThis.AtlasUsage;

function worker() {
  let listener;
  const storage = {privateKey:'leave untouched'};
  const chrome = {runtime:{
    getManifest:() => ({version:'0.5.0'}),getURL:path => 'chrome-extension://test/'+path,
    onMessage:{addListener:fn=>{listener=fn;}}
  }, storage:{local:{
    async get(key) {return {[key]:structuredClone(storage[key])};},
    async set(next) {await new Promise(resolve=>setImmediate(resolve)); Object.assign(storage,structuredClone(next));}
  }}};
  const context = vm.createContext({chrome,AtlasUsage:U});
  vm.runInContext(read('usage-worker.js'),context);
  const report = {url:chrome.runtime.getURL('usage.html')};
  const send = (msg,sender={}) => new Promise(resolve=>{
    if (listener(msg,sender,resolve)!==true) resolve(false);
  });
  return {
    storage,observe:context.AtlasUsageWorker.observe,
    event:(id,sender) => send({action:'usageEvent',id,ms:1160,secret:'not recorded'},sender),
    control:(command,sender=report) => send({action:'usageControl',command},sender)
  };
}

test('local usage is opt-in, skips private tabs and accepts controls only from the report',async()=>{
  const w=worker();
  await w.event('xRead');
  assert.equal(w.storage[U.key],undefined);
  assert.equal(await w.control('enable',{url:'https://example.com/usage.html'}),false);
  await w.control('enable');
  await w.event('xRead',{tab:{incognito:true}});
  await w.event('https://private.example');
  await w.event('__proto__');
  await w.event('timeout');
  assert.deepEqual(w.storage[U.key].days,{});
  await w.event('xRead');
  await w.control('pause');
  await w.event('xRead');
  assert.equal(U.report(w.storage[U.key],7).count,1);
  await w.control('clear');
  assert.deepEqual(w.storage[U.key], U.empty());
  assert.equal(w.storage.privateKey,'leave untouched');
});

test('local usage serializes concurrent tabs and separates actions, reading time, automatic work and flags',async()=>{
  const w=worker();
  await w.control('enable');
  await Promise.all([...Array.from({length:17},()=>w.event('highlight')),w.event('watch'),w.event('xAuto'),w.control('x_wrong')]);
  const r=U.report(w.storage[U.key],7);
  assert.equal(r.count,17);
  assert.equal(r.active,1);
  assert.deepEqual(r.ranking,['highlight']);
  assert.equal(r.totals.x_wrong.n,1);
  assert.equal(r.totals.watch.n,1160);
  assert.equal(r.totals.xAuto.n,1);
  assert.ok(r.unused.includes('bookmark'));
  assert.doesNotMatch(JSON.stringify(w.storage[U.key]),/secret|not recorded/);
});

test('worker reduces late failures to coarse categories without changing replies or storing text',async()=>{
  const w=worker();
  await w.control('enable');
  const message={action:'translateArticle',requestId:'uniquerequest',payload:{source:{url:'private url'},paragraphs:['private word']}};
  for (const result of [{success:false,error:'Timed out private details'},{success:false,error:'AbortError'},
      {success:true,translations:['private response']},{success:false,error:'429'},{success:true,translations:[]}]) {
    let reply;
    w.observe(message,{tab:{id:9876}},response=>{reply=response;})(result);
    assert.equal(reply,result);
  }
  await w.control('read');
  const r=U.report(w.storage[U.key],7);
  assert.deepEqual([r.count,r.totals.xRequest.n,r.totals.xRequest.failed,r.totals.xRequest.cancelled],[0,5,3,1]);
  for(const id of ['timeout','limit','format']) assert.equal(r.totals.xRequest[id],1);
  assert.doesNotMatch(JSON.stringify(w.storage[U.key]),/private|9876|uniquerequest|429/);
});

test('local calendar boundaries, rolling retention and exports across extension upgrades',()=>{
  const date=new Date(2027,0,2,0,3);
  const data=U.empty(true,date);
  for (const offset of [-90,-89,-7,-6,-1,0]) {
    const d=new Date(date); d.setDate(d.getDate()+offset);
    U.add(data,d,'0.5.0','bookmark');
  }
  U.add(data,date,'0.5.1','bookmark');
  U.add(data,date,'0.5.1','xRequest',1,'ok',6000);
  U.prune(data,date);
  assert.equal(Object.keys(data.days).length,5);
  assert.equal(U.report(data,7,date).active,3);
  assert.equal(U.report(data,7,date).count,4);
  assert.equal(U.report(data,1,date).totals.xRequest.slow,1);
  const today=data.days['2027-01-02'];
  today['0.5.1'].bookmark.text='private';
  today['0.5.1'].private={n:1};
  today.private={bookmark:{n:25}};
  const r=U.report(data,1,date);
  assert.deepEqual(r.versions,['0.5.0','0.5.1']);
  assert.equal(r.count,2);
  assert.doesNotMatch(JSON.stringify(r),/private/);
});

test('X expansion and cache reuse keep page content out of activity messages', async()=>{
  const dom=new JSDOM('<div data-testid="tweetText">Private example sentence.</div>',{url:'https://x.com/home',runScripts:'outside-only'});
  try {
    const {window}=dom, storage={}, events=[];
    window.chrome={storage:{local:{get:async()=>storage,set:async values=>Object.assign(storage,values)}},runtime:{
      id:'test', sendMessage:async msg=>{
        if(msg.action==='usageEvent'){events.push({...msg});return true;}
        return {success:true,translations:['译文']};
      }
    }};
    window.eval(read('article-reader.js').replace('runExtensionTask(bootstrap);','injectPageActions(); window.start=translatePage;'));
    await window.start();
    window.document.querySelector('.rk-page-actions-toggle').click();
    await window.start();
    assert.deepEqual(events,['xRead','xRead','xCache'].map(id=>({action:'usageEvent',id})));
  } finally {dom.window.close();}
});

test('report renders a populated period and shows no fabricated usage after clear',async()=>{
  const dom=new JSDOM(read('usage.html'),{runScripts:'outside-only'});
  try {
    const w=dom.window, doc=w.document;
    const data=U.empty(true);
    U.add(data,new Date(),'0.5.0','xRead');
    U.add(data,new Date(),'0.5.0','xRequest',1,'timeout',7000);
    let listener;
    w.chrome={storage:{local:{get:async()=>({[U.key]:data})},onChanged:{addListener:fn=>{listener=fn;}}},
      runtime:{getManifest:()=>({version:'0.5.0'}),sendMessage:async()=>true}};
    w.eval(read('usage.js'));w.eval(read('usage-report.js'));
    await new Promise(resolve=>setImmediate(resolve));
    assert.match(doc.querySelector('#ranking').textContent,/Start bilingual/);
    assert.match(doc.querySelector('#requests').textContent,/Timed out/);
    assert.equal(doc.querySelector('#actions').textContent,'1');
    listener({[U.key]:{newValue:U.empty(true)}},'local');
    assert.equal(doc.querySelector('#actions').textContent,'0');
    assert.equal(doc.querySelector('#export').disabled,true);
  } finally {dom.window.close();}
});
