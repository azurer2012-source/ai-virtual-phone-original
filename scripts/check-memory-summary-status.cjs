// Presentation only: no database, account, or network access.
const fs=require('node:fs'),assert=require('node:assert/strict'),ts=require('typescript');
function load(file){const exports={};new Function('exports',ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:1,target:9}}).outputText)(exports);return exports}
const {describeMemorySummary}=load('components/memory/memory-summary-status.ts');
const {DEFAULT_MEMORY_CONFIG:defaults,DEFAULT_SUMMARIZATION_PROMPT:original,DEFAULT_TIME_SUMMARIZATION_PROMPT:suggested,DEFAULT_CORE_MEMORY_PROMPT:core,activeSummarizationPrompt}=load('lib/memory-types.ts');
const now=Date.UTC(2026,11,19),iso=n=>new Date(n).toISOString();
const entries=Array.from({length:4},(_,i)=>({id:'e'+i,sourceApp:'chat',timestamp:iso(now-3600000+i*60000),content:'synthetic'}));
const config={...defaults,summarizationMode:'time'},state={progress:{characterId:'a'},entries,reason:'等待三天周期',nextAt:now+48*3600000};
let value=describeMemorySummary(config,state,[],10,now);assert(value.text.startsWith('待整理 4 条'));assert(value.text.includes('约 2 天后再检查'));
value=describeMemorySummary({...config,autoSummarizeEnabled:false},state,[],10,now);assert(value.text.includes('自动总结已关闭'));assert(!value.text.includes('等待三天')&&!value.text.includes('再检查'));
value=describeMemorySummary(config,{...state,entries:[],nextAt:undefined,reason:'没有待整理的新材料'},[],0,now);assert.equal(value.canSummarize,false);assert(value.text.startsWith('没有待整理'));
const failure={...state,progress:{characterId:'a',attempt:{id:'x',error:'总结请求失败'},status:'总结已保存'},reason:'总结请求失败',nextAt:undefined};
value=describeMemorySummary({...config,autoSummarizeEnabled:false},failure,[],10,now);assert(value.text.includes('总结请求失败'));assert(!value.text.includes('总结已保存')&&!value.text.includes('再检查'));
value=describeMemorySummary({...config,summarizationMode:'events'},state,[],10,now);assert(value.text.includes('当前计数 10 /'));assert(!value.text.includes('等待三天')&&!value.text.includes('再检查'));
value=describeMemorySummary({...config,summarizationMode:'events'},{...state,entries:entries.slice(0,2),reason:'待整理材料不足 4 条',nextAt:undefined},[],10,now);assert(value.text.includes('材料不足 4 条'));assert(value.needsOldest);
const saved=iso(now),completed=iso(now-48*3600000);value=describeMemorySummary(config,{...state,progress:{characterId:'a',batchId:'batch',completedAt:completed,automaticHold:'等待手动接续'},reason:'等待手动接续',nextAt:undefined},[{id:'batch',createdAt:saved}],10,now);assert(value.text.includes('最近一批保存')&&value.text.includes('最近整轮完成'));assert(value.needsOldest);assert(!value.text.includes('再检查'));
value=describeMemorySummary(config,{...state,progress:{characterId:'a',batchId:'deleted',completedAt:completed}},[],10,now);assert(!value.text.includes('最近一批保存'));
value=describeMemorySummary(config,{...state,entries:[],nextAt:undefined,progress:{characterId:'a',status:'长期已保存，核心提炼失败'},reason:'没有新材料'},[],0,now);assert(value.text.includes('核心提炼失败'));assert.equal(value.canSummarize,false);
assert.equal(suggested,original);assert(original.includes('100-200字'));
assert.equal(activeSummarizationPrompt({...config,timeSummarizationPrompt:undefined}),original);
assert.equal(activeSummarizationPrompt({...config,timeSummarizationPrompt:undefined,summarizationPrompt:'saved event custom'}),'saved event custom');
assert.equal(activeSummarizationPrompt({...config,timeSummarizationPrompt:'custom'}),'custom');assert.equal(activeSummarizationPrompt({...config,timeSummarizationPrompt:original}),original);assert.equal(activeSummarizationPrompt({...config,timeSummarizationPrompt:suggested}),suggested);assert.equal(config.coreMemoryPrompt,core);
console.log('PASS pending-first status, actual due times, disabled/empty/failure, batch vs cycle, original default and preserved custom prompts');
