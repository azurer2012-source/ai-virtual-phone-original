const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('node:assert/strict');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root,'lib/tool-executor.ts'),'utf8');
const section = source.slice(source.indexOf("const obWrites ="),source.indexOf('async function extractMcpToolResult'));
const guard = fs.readFileSync(path.join(root,'lib/ob-write-guard.ts'),'utf8');
const tasks = new Map();
let responseText = "ok";
let now=0, initOk=false, sent=0, interval, visible='visible';
let sendError, sentArgs;
const store=new Map();
const server={id:'ob',enabled:true,url:'https://ob.test',discoveredTools:['hold','grow','trace','pulse','breath'].map(name=>({name}))};
const context={exports:{},Date:{now:()=>now},JSON,Set,Map,crypto:require('node:crypto').webcrypto,AbortSignal,
  saveObRetryTask:task=>tasks.set(task.id,task), recordObWrite(){},
  localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},
  navigator:{locks:{request:async (key, options, fn)=>(fn||options)({})}},
  document:{get visibilityState(){return visible},addEventListener(){},removeEventListener(){}},
  window:{setInterval:fn=>{interval=fn;return 1},clearInterval(){},addEventListener(){},removeEventListener(){},dispatchEvent(){}},
  CustomEvent:class {},loadMcpServers:()=>[server],isOmbreToolset:()=>true,
  throwIfAborted:s=>s?.throwIfAborted(),mcpInitialize:async()=>({success:initOk}),isSseUrl:()=>false,
  getMcpSessionHeaders:()=>({}),mcpRequest:async(_url,_method,params,...options)=>{if(sendError) options.at(-1)?.mcpError?.(503);sent++;sentArgs=params.arguments;return sendError?{error:sendError}:{result:{}}},
  _mcpSessions:new Map(),_mcpSseEndpoints:new Map(),isAbortError:e=>e.name==='AbortError',extractMcpToolResult:async()=>({success:true,data:responseText}),
};
function load() {
 const scope={...context,exports:{}};
 vm.runInNewContext(ts.transpileModule(guard+"\n"+section,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,scope);
 return scope.exports;
}
const queue=()=>JSON.parse(store.get('float-ob-write-retries-v1')||'[]');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
 let api=load();
 const events=[];
 const step={roundId:"round",id:"tool",recordOb:event=>events.push(event)};
 await api.executeMcpTool(server,'hold',{content:'remember'},undefined,true,"A",step);
 assert.equal(queue().length,1);assert.equal(sent,0);
 const id=queue()[0].id;
 await api.executeMcpTool(server,'hold',{content:'remember'},undefined,true,"A",{...step,id:"duplicate"});
 assert.deepEqual(events.map(e=>[e.state,e.retryId]),[["queued",id],["existing",id]]);
 api=load();
 assert.equal(queue().length,1);
 await api.executeMcpTool(server,'hold',{delete:true},undefined,true);
 assert.equal(queue().length,1);
 await api.executeMcpTool(server,'breath',{},undefined,true);
 assert.equal(queue().length,1);
 const stop=api.startObWriteRetries();
 now=359999;interval();await flush();assert.equal(sent,0);
 now=360001;visible='hidden';interval();await flush();assert.equal(sent,0);
 visible='visible';initOk=true;interval();await flush();assert.equal(sent,1);assert.equal(queue().length,0);
 interval();await flush();assert.equal(sent,1);stop();
 assert.equal(tasks.get(id).state,"complete");
 assert.equal(tasks.get(id).source.stepId,"tool");
 assert.equal(tasks.get(id).source.roundId,"round");
 await api.executeMcpTool(server,"hold",{content:"remember"},undefined,true,"A",step);
 assert.equal(events.at(-1).state,"blocked");
 sendError={code:401,message:'unknown delivery'};
 await api.executeMcpTool(server,'grow',{content:'sent'},undefined,true);
 assert.equal(sent,2);assert.equal(queue().length,0);
 initOk=false;
 await api.executeMcpTool(server,'grow',{content:'manual'});
 assert.equal(queue().length,0);
 initOk=true;sendError=undefined;
 const holdArgs={tags:['守夜','清晨十秒']};
 await api.executeMcpTool(server,'hold',holdArgs);
 assert.equal(sentArgs.tags,'守夜,清晨十秒');
 assert.deepEqual(holdArgs.tags,['守夜','清晨十秒']);
 const chat=fs.readFileSync(path.join(root,'lib/chat-engine.ts'),'utf8');
 assert.match(chat,/executeMcpTool\(server, name, call.args, options\?\.signal, true, character.id, diagnostic\)/);
 assert.match(source,/executeMcpTool\(server, call.name, call.args, context\?\.signal, true, context\?\.characterId, context\?\.diagnosticStep\)/);
 assert.match(fs.readFileSync(path.join(root,'components/desktop-shell.tsx'),'utf8'),/startObWriteRetries\(\)/);
 for (const state of ["failed","unknown"]) {
   responseText=state==="failed"?"OB-E123":"ok";
   sendError=state==="unknown"?{code:401,message:"synthetic"}:undefined;
   store.set("float-ob-write-retries-v1",JSON.stringify([{id:state,due:now,serverId:"ob",name:"hold",args:{content:"private"}}]));
   const before=sent;
   const close=load().startObWriteRetries();
   await flush();interval();await flush();close();
   assert.equal(sent,before+1);
   assert.equal(tasks.get(state).state,state);
   assert.equal(tasks.get(state).source,undefined);
   assert.equal(tasks.get(state).finishedAt,now);
   assert.equal(tasks.get(state).obCode,state==="failed"?"OB-E123":undefined);
   assert.equal(tasks.get(state).http,state==="unknown"?503:undefined);
 }
 assert.ok(!JSON.stringify([...tasks.values()]).includes("private"));
 console.log('PASS OB guards, 6-minute retry, reload, source linkage, OB-E, unknown delivery and legacy queue');
})().catch(e=>{console.error(e);process.exitCode=1});
