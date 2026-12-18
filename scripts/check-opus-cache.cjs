const ts=require('typescript'),fs=require('fs'),assert=require('node:assert/strict'),Module=require('module');
const original=Module._resolveFilename;
Module._resolveFilename=function(spec,...args){return original.call(this,spec.startsWith('@/')?process.cwd()+'/'+spec.slice(2):spec,...args)};
require.extensions['.ts']=(m,p)=>m._compile(ts.transpileModule(fs.readFileSync(p,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,p);
const {assemblePromptPayload}=require('../lib/llm-prompt-assembler.ts');
const {buildProviderRequest,toLlmRequestMessages}=require('../lib/llm-provider-adapter.ts');
const {fetchLlmPayload}=require('../lib/llm-http.ts');
const {getOpusLedger}=require('../lib/cache-diagnostics.ts');
const cfg={provider:'OpenRouter',defaultModel:'anthropic/claude-opus-5.5',apiKey:'test',opusRoute:true,opusRound:'unit',enableNativeTools:true};
const preset={opusOnlineEnd:'a',opusOfflineEnd:'b',prompts:['a','b','c'].map(identifier=>({identifier,name:identifier,enabled:true,role:'system',content:'test-'+identifier}))};
function input(offline){
 const messages=assemblePromptPayload({preset,history:[],character:{name:'Actor',id:'a'},regexes:[],worldBooks:[],appTags:offline?['chat','offline']:['chat']});
 return toLlmRequestMessages([...messages,{role:'user',content:'new'}]);
}
const run=(messages,c=cfg,opts={})=>buildProviderRequest(c,preset,messages,opts);
const online=input(false), offline=input(true);
for(const [messages,prefix] of [[online,'test-a'],[offline,'test-a\n\ntest-b'],[input(false),'test-a']]){
 const b=run(messages).body;
 assert.equal(b.messages[0].content[0].text,prefix);
 assert.equal(b.messages[0].content[0].cache_control.ttl,'1h');
 assert.equal(b.messages[0].content.map(m=>m.text).join(''),messages[0].content);
 assert.deepEqual(b.provider,{only:['anthropic'],allow_fallbacks:false});
 assert.equal(b.temperature,undefined);
}
for(const overrides of [{opusRoute:false},{opusRound:undefined},{provider:'Google',defaultModel:'gemini-test'},{defaultModel:'other'}]){
 const c={...cfg,...overrides};
 assert.deepEqual(run(online,c).body,run(online.map(({opusEnd,...m})=>m),{...c,opusRoute:false}).body);
}
assert.equal(run(online,{...cfg,opusTTL:'5m'}).body.messages[0].content[0].cache_control.ttl,'5m');
assert.equal(run(online,{...cfg,opusTTL:'off'}).body.messages[0].content,online[0].content);
assert.match(run([{role:'user',content:'hello'}]).opusStatus,/未找到/);
const details=[{type:'reasoning.encrypted',data:'opaque'}];
const tool=run([...online,{role:'assistant',content:'',openRouterReasoningDetails:details,toolCalls:[{id:'x',name:'tool',args:{}}]},{role:'tool',toolCallId:'x',name:'tool',content:'ok'}],cfg,{stream:true,tools:[{name:'tool',parameters:{type:'object'}}]});
assert.deepEqual(tool.body.messages.at(-2).reasoning_details,details);
assert.ok(tool.body.stream_options.include_usage);
async function test(){
 for(const [id,write,cost] of [['a',9508,.076216],['b',0,.0020536],['c',0,.0020536],['c',0,.0020536],['d',0,.0020536]]){
 const usage={prompt_tokens:9526,completion_tokens:4,prompt_tokens_details:{cached_tokens:9508-write,cache_write_tokens:write},cost};
 const json=JSON.stringify({id,usage,provider:'Anthropic',model:cfg.defaultModel,choices:[]});
 const stream=id!=='a', text=stream?'data: '+json+'\n\ndata: '+json+'\n\n'+(id==='d'?'':'data: [DONE]\n\n'):json;
 global.fetch=async()=>new Response(text,{headers:{'content-type':stream?'text/event-stream':'application/json'}});
 const response=await fetchLlmPayload(stream?tool:run(online));assert.equal(await response.text(),text);
 await new Promise(r=>setTimeout(r,20));
 }
 const entries=getOpusLedger()[0].entries;
 assert.equal(entries.length,4);assert.equal(entries[3].outcome,'interrupted');
 for(const e of entries.slice(0,3))assert.ok(Math.abs(e.estimate-e.cost)<1e-9);
 console.log('PASS Opus modes, merged prefix, fallback isolation, tools, billing, SSE and interruption');
}
const changed=online.map((m,i)=>i?m:{...m,content:"modified"});
assert.match(run(changed).opusStatus,/插件/);
assert.throws(()=>run([...online,{role:"assistant",content:"prefill"}]),/预填/);
const missing=run(online.map(({opusEnd,...m})=>m));
assert.equal(typeof missing.body.messages[0].content,'string');
assert.equal(run(toLlmRequestMessages(offline)).body.messages[0].content[0].text,'test-a\n\ntest-b');
const {recordOpus,clearOpusLedger,startOpusCapture}=require('../lib/cache-diagnostics.ts');
test().then(()=>{
    const incomplete={id:'test',round:'missing',status:'固定前缀 1h',time:0};
    startOpusCapture(incomplete);
    recordOpus(incomplete,'complete',{prompt_tokens:500});
    assert.equal(getOpusLedger()[0].entries[0].estimate,undefined);
    assert.equal(getOpusLedger()[0].total,undefined);
    clearOpusLedger();
}).catch(e=>{console.error(e);process.exitCode=1});
