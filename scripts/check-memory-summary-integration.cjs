// Linked scheduler + real pipeline regression. Synthetic clock, network forbidden.
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
const fixtureFile = path.resolve(__dirname, 'check-memory-summary.cjs');
const source = fs.readFileSync(fixtureFile, 'utf8').replace(/\r\n/g, '\n');
const boundary = source.indexOf('(async()=>{\nreset();assert.equal(types.activeSummarizationPrompt');
if (boundary < 0) throw Error('Review fixture entry before running');
const fixture = new Module(fixtureFile, module);
fixture.filename = fixtureFile; fixture.paths = Module._nodeModulePaths(path.dirname(fixtureFile));
fixture._compile(source.slice(0, boundary) + '\n(' + linkedChecks.toString() + ')().catch(e=>{console.error(e);process.exitCode=1})', fixtureFile);

async function linkedChecks() {
    const activity = require('../lib/memory-summary-activity.ts');
    global.document = new EventTarget(); document.visibilityState = 'visible';
    let serial = 0, scans = 0, dispose;
    const timers = new Map();
    global.setTimeout = (fn, ms) => { timers.set(++serial, { fn, at: clock + ms }); return serial; };
    global.clearTimeout = id => timers.delete(id);
    const flush = async () => {
        for (let i=0;i<2000;i++) {
            for(let j=0;j<100;j++) await Promise.resolve();
            if (!held.has('float-memory-summary:a')) return;
            await new Promise(resolve=>require('node:timers').setTimeout(resolve,1));
        }
        throw Error('Pipeline did not settle; do not treat a pending crypto operation as a completed check');
    };
    const tick = async (ms=1500) => { clock+=ms; for(const [id,t] of [...timers]) if(t.at<=clock&&timers.has(id)){timers.delete(id);t.fn()} await flush(); };
    timeline.loadNativeTimeline = () => { scans++; return structuredClone(entries); };
    const mocks = {
        react: { useEffect:f=>dispose=f() },
        '@/lib/kv-db': { hydrateKvDb:async()=>{} },
        '@/lib/chat-storage': { hydrateChatStorage:async()=>{}, loadChatSessions:()=>[], CHAT_MESSAGE_PUSHED_EVENT:'pushed' },
        '@/lib/character-storage': { loadCharacters:()=>[{id:'a',name:'A'}] },
        '@/lib/memory-storage':mem, '@/lib/memory-summarizer':summary, '@/lib/memory-summary-activity':activity,
    };
    const component={};new Function('exports','require',ts.transpileModule(fs.readFileSync('components/memory-summary-scheduler.tsx','utf8'),{compilerOptions:{module:1,target:9}}).outputText)(component,n=>mocks[n]);
    const mount=async()=>{component.MemorySummaryScheduler();await flush()};
    const stop=()=>{dispose?.();timers.clear()};
    const fresh=()=>{stop();reset();scans=0};
    const left=()=>summary.pendingSummaryEntries('a',states.get('a')||{characterId:'a'},structuredClone(entries));
    const oldAndRecent=()=>{prior(now-110*H);entries=[{...seed()[0],id:'old',timestamp:iso(now-99*H),content:'old-gap'},...seed(5,now-12*H).map((e,i)=>({...e,content:'recent_'+i}))]};

    fresh();oldAndRecent();await mount();assert((await run({sinceTimestamp:iso(now-24*H)})).success);
    const checkpoint=JSON.parse(JSON.stringify(states.get('a')));assert(checkpoint.automaticHold);assert.equal(left().length,1);
    for(let i=0;i<20;i++)await tick();assert.equal(calls.length,1);assert.equal(records.size,1);
    assert((await run({sinceTimestamp:iso(now-24*H)})).alreadySaved);assert.equal(calls.length,1);
    stop();states.set('a',checkpoint);await mount();window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('pageshow'));for(let i=0;i<20;i++)await tick();await auto();assert.equal(calls.length,1);
    const plan=await summary.previewOldestSummary('a','角色');assert.equal(plan.count,1);assert.equal(plan.remaining,0);
    assert((await run({oldestFirst:true,expectedOldestIds:plan.ids})).success);assert.equal(left().length,0);assert.equal(calls.length,2);assert.equal(calls.filter(c=>c.includes('recent_4')).length,1);

    fresh();prior(now-110*H);entries=[0,1,2,3].flatMap(d=>seed(25,now-(91-d*24)*H).map((e,i)=>({...e,id:'d'+d+'-'+i,content:'文'.repeat(600)})));
    await mount();await tick();assert.equal(calls.length,0);assert.equal(states.get('a').attempt.id,'input-limit');
    assert((await run({sinceTimestamp:iso(now-24*H)})).success);assert.equal(left().length,75);
    assert((await run({sinceTimestamp:iso(now-24*H)})).alreadySaved);assert.equal(calls.length,1);
    let batches=0;while(left().length){assert(batches++<10);const n=left().length,p=await summary.previewOldestSummary('a','角色');assert(p.count>0&&p.remaining<n);assert((await run({oldestFirst:true,expectedOldestIds:p.ids})).success);assert.equal(left().length,p.remaining)}
    const allIds=[...records.values()].flatMap(e=>e.metadata.summaryMaterialIds);assert.equal(allIds.length,100);assert.equal(new Set(allIds).size,100);assert(calls.every(c=>require('../lib/token-counter.ts').estimateTokens(c)<=24000));
    const done=calls.length;await tick(30000);window.dispatchEvent(new Event('focus'));await tick();assert.equal(calls.length,done);

    fresh();entries=seed().slice(0,1).map(e=>({...e,content:'文'.repeat(100000)}));const p=await summary.previewOldestSummary('a','角色');assert.equal(p.count,0);assert.match(p.error,/最早的一条/);assert.equal((await run({oldestFirst:true})).success,false);assert.equal(calls.length,0);assert.equal(records.size,0);
    fresh();const retryPlan=await summary.previewOldestSummary('a','角色');states.set('a',{characterId:'a',automaticHold:'manual gap'});reply=async()=>({content:null,error:'offline'});assert.equal((await run({oldestFirst:true,expectedOldestIds:retryPlan.ids})).success,false);assert.equal(records.size,0);assert.equal(left().length,4);assert.match((await summary.inspectTimeSummary('a')).reason,/失败/);reply=async()=>({content:'retry saved'});assert((await run({oldestFirst:true,expectedOldestIds:retryPlan.ids})).success);assert.equal(records.size,1);await run({oldestFirst:true});assert.equal(calls.length,2);
    fresh();const stalePlan=await summary.previewOldestSummary('a','角色');entries.unshift({...entries[0],id:'new-older',timestamp:iso(now-80*H)});assert.equal((await run({oldestFirst:true,expectedOldestIds:stalePlan.ids})).success,false);assert.equal(calls.length,0);

    for(const failed of [false,true]){
        fresh();config.summarizationMode='events';entries=seed(failed?5:2);if(failed)reply=async()=>({content:null,error:'offline'});await mount();for(let i=0;i<20;i++)await tick();const n=scans;for(let i=0;i<20;i++)await tick();assert.equal(scans,n);assert.equal(calls.length,failed?1:0);
        if(!failed){entries.push(...seed(2,now-H).map(e=>({...e,id:e.id+'new'})));activity.wakeMemorySummary('a');await tick();assert.equal(calls.length,1);assert.equal(records.size,1)}
    }
    // An external future-due check schedules once, without reintroducing a wake loop.
    fresh();prior(now-24*H);entries=seed(4,now-2*H);await mount();await auto();await tick();const quiet=scans;await tick(30000);assert.equal(scans,quiet);assert.equal(calls.length,0);await tick(48*H);await tick();assert.equal(calls.length,1);
    // Successful batches still receive genuinely new material saved during generation.
    fresh();config.summarizationMode='events';let first=true;reply=async()=>{if(first){first=false;entries.push(...seed(4,now-H).map(e=>({...e,id:e.id+'during'})));counter+=10}return {content:'saved'}};await mount();await tick();await tick();await tick();assert.equal(calls.length,2);assert.equal(records.size,2);assert.equal(left().length,0);
    // A late-visible record is not lost merely because its timestamp precedes the cursor.
    fresh();assert((await run()).success);entries.push({...seed()[0],id:'late-visible',timestamp:iso(now-75*H)});assert.deepEqual(left().map(e=>e.id),['late-visible']);assert((await run({oldestFirst:true})).success);assert.equal(left().length,0);
    // Aggregated sources may gain new comments under the same stable record ID.
    fresh();entries=seed();entries[0]={...entries[0],sourceApp:'moments'};assert((await run()).success);entries[0]={...entries[0],timestamp:iso(now-60000),content:'new comment on the same post'};assert.deepEqual(left().map(e=>e.id),['e0']);assert((await run({oldestFirst:true})).success);assert.equal(left().length,0);
    stop();console.log('PASS linked manual review/reload/resume, backlog drain/retry/oversize, bounded scans, new signals, during-generation arrivals and late-visible IDs');
}
