
const assert=require('node:assert/strict'),fs=require('fs'),ts=require('typescript'),Module=require('module');
const path=require('path'),root=path.resolve(__dirname,'..');
let now=10000000,id=0,cleanup;const timers=new Map(),scans=[],calls=[];let cfg={autoSummarizeEnabled:true,summarizationMode:'time'};const due=new Map([['a',now+7200000],['b',undefined]]);
global.window=new EventTarget();global.document=new EventTarget();document.visibilityState='visible';global.CustomEvent=class extends Event{constructor(n,o){super(n);this.detail=o?.detail}};
global.setTimeout=(f,ms)=>{timers.set(++id,{at:now+ms,f});return id};global.clearTimeout=i=>timers.delete(i);Date.now=()=>now;
const mocks={react:{useEffect:f=>cleanup=f()},'@/lib/kv-db':{hydrateKvDb:async()=>{}},'@/lib/chat-storage':{hydrateChatStorage:async()=>{},loadChatSessions:()=>[{id:'s',contactId:'a'}],CHAT_MESSAGE_PUSHED_EVENT:'pushed'},'@/lib/character-storage':{loadCharacters:()=>[{id:'a',name:'A'},{id:'b',name:'B'}]},'@/lib/memory-storage':{loadMemoryConfig:()=>cfg},'@/lib/memory-summarizer':{inspectTimeSummary:async id=>{scans.push(id);return {nextAt:due.get(id)}},maybeRunSummarization:async id=>{calls.push(id);due.set(id,undefined)}},'@/lib/memory-summary-activity':{MEMORY_SUMMARY_WAKE:'wake'}};
const exports2={};new Function('exports','require',ts.transpileModule(fs.readFileSync(root+'/components/memory-summary-scheduler.tsx','utf8'),{compilerOptions:{module:1,target:9}}).outputText)(exports2,n=>mocks[n]);
async function flush(){for(let i=0;i<30;i++)await Promise.resolve()}
async function advance(ms){now+=ms;for(let i=0;i<30;i++){const due=[...timers].filter(([,v])=>v.at<=now);if(!due.length)break;for(const [key,v]of due){timers.delete(key);v.f()}await flush()}}
const wake=id=>window.dispatchEvent(new CustomEvent('wake',{detail:{characterId:id}}));
(async()=>{
exports2.MemorySummaryScheduler();await flush();await advance(1500);assert.deepEqual(scans,['a','b']);assert.equal(calls.length,0);assert.equal(timers.size,1);
for(let i=0;i<10;i++)wake('a');await advance(1500);assert.equal(scans.filter(x=>x==='a').length,2);assert.equal(calls.length,0);
await advance(7200000);await advance(1500);assert.deepEqual(calls,['a']);
// Config mode switch itself does not invoke a due request.
due.set('a',now-1);window.dispatchEvent(new Event('memory-summary-config-changed'));await flush();assert.equal(calls.length,1);window.dispatchEvent(new Event('focus'));await advance(1500);assert.equal(calls.length,2);
// Multiple resume events merge and suppress repeated scans within 30 seconds.
const before=scans.length;window.dispatchEvent(new Event('pageshow'));document.dispatchEvent(new Event('visibilitychange'));await advance(1500);assert.equal(scans.length,before);
cfg={autoSummarizeEnabled:false,summarizationMode:'time'};window.dispatchEvent(new Event('memory-summary-config-changed'));await flush();wake('a');await advance(1500);assert.equal(calls.length,2);assert.equal(timers.size,0);
cfg={autoSummarizeEnabled:true,summarizationMode:'events'};wake('a');await advance(1500);assert.equal(calls.length,3);
cleanup();assert.equal(timers.size,0);wake('a');await advance(100000);assert.equal(calls.length,3);
console.log('PASS scheduler initialization, targeted deduped wakes, continuous-open due timer, resume, mode change, disabled and cleanup');
})().catch(e=>{console.error(e);process.exitCode=1});
