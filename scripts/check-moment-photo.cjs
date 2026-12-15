const fs = require("node:fs"), assert = require("node:assert/strict"), ts = require("typescript");
const imports = {};
function load(name) {
    const source = fs.readFileSync("lib/" + name + ".ts", "utf8");
    const js = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    const exports = {};
    new Function("exports","require",js)(exports, id => imports[id] ?? {});
    return imports["./"+name] = exports;
}
global.window = new EventTarget();
const logs = new Map();
global.localStorage = {setItem:(k,v)=>logs.set(k,v),getItem:k=>logs.get(k),removeItem:k=>logs.delete(k)};
delete process.env.NEXT_PUBLIC_IMAGE_GEN_PROXY_URL;
const settings = {enabled:true,requestMode:"server",provider:"openai",baseUrl:"https://example.invalid/v1",model:"test",apiKey:"hidden-key",extraPrompt:"",characterReferences:{}};
imports["./settings-storage"] = {loadImageGenerationSettings:()=>settings};
imports["./media-cache-storage"] = {storeMediaBlob:async()=>"chat-ref"};
load("abort-utils");
const log = load("moment-photo-log");
let posts=[], failSave=false, failCommit=false, writes=0;
imports["./chat-asset-storage"] = {saveChatImageToIndexedDB:async()=>{writes++;if(failSave)throw Error("storage");return "asset"}};
const update=(id,patch)=>{const i=posts.findIndex(p=>p.id===id);if(i>=0)return posts[i]={...posts[i],...patch}};
imports["./moments-storage"] = {loadMomentPosts:()=>posts,updateMomentPost:update,persistMomentPhoto:async(id,p)=>{if(failCommit)throw Error("db");return update(id,p)}};
const api=load("image-generation-service");
const {runMomentPhoto}=load("moment-photo");
const make=id=>{const p={id,authorType:"character",authorId:"c"};posts.push(p);return p};
const run=(p,manual=false)=>runMomentPhoto(p,"private-prompt",false,manual);
let requests=[], reply;
global.fetch=async(url,opts)=>{requests.push([url,opts.method||"GET"]);return reply(url,opts)};
const success=()=>new Response(' @@RESULT@@{"httpStatus":200,"b64":"YWJj","source":"base64","upstreamStatus":200}');
(async()=>{
    reply=success;
    const a=make("a");
    const results=await Promise.allSettled([run(a),run(a,true)]);
    assert.equal(results[0].value.photoUrl,"asset://asset");
    assert.equal(results[1].status,"rejected");
    assert.deepEqual(requests,[["/api/image-generation","POST"]]);
    for(const failure of [()=>new Response("   "),()=>{throw TypeError("network")},()=>new Response('@@RESULT@@{"error":"private-prompt","source":"url","httpStatus":502}')]){
        requests=[];reply=failure;
        await assert.rejects(run(make("fail"+posts.length)));
        assert.deepEqual(requests,[["/api/image-generation","POST"]]);
    }
    requests=[];reply=success;
    for(const phase of ["save","commit"]){
        const p=make(phase);
        failSave=phase==="save";failCommit=!failSave;
        await assert.rejects(run(p));
        failSave=failCommit=false;
        const count=writes;
        await run(p,true);
        if(phase==="commit")assert.equal(writes,count);
    }
    assert.equal(requests.length,2);
    imports["undici"]={ProxyAgent:class {}};
    const route=load("../app/api/image-generation/route");
    requests=[];
    reply=async(url,opts)=>{
        if(url==="/api/image-generation") return route.POST(new Request("https://local.invalid"+url,opts));
        if(opts.method==="POST") return Response.json({data:[{url:"https://example.invalid/result"}]});
        return new Response("expired",{status:403});
    };
    await assert.rejects(run(make("server-download")),/图片下载失败/);
    assert.deepEqual(requests.map(r=>r[1]),["POST","POST","GET"]);
    const steps=log.photoLogs().at(-1).steps.join(" ");
    assert.match(steps,/站点响应头 HTTP 200.*上游响应 HTTP 200.*图片下载失败 HTTP 502/);
    settings.requestMode="direct";requests=[];
    reply=(_,o)=>o.method==="POST"?Response.json({data:[{url:"https://example.invalid/result"}]}):Promise.reject(new TypeError("cors"));
    await assert.rejects(run(make("download")));
    assert.deepEqual(requests.map(r=>r[1]),["POST","GET"]);
    assert.doesNotMatch(JSON.stringify(log.photoLogs()),/private-prompt|hidden-key|example.invalid|YWJj/);
    settings.requestMode="server";reply=success;
    assert.equal((await api.generateImageFromConfiguredApi({description:"chat"})).mediaRef,"chat-ref");
    process.env.NEXT_PUBLIC_IMAGE_GEN_PROXY_URL="https://proxy.invalid";
    requests=[];reply=()=>{throw TypeError("network")};
    await assert.rejects(load("image-generation-service").generateImageAsset({description:"test"}));
    assert.equal(requests.length,1);
    assert.match(requests[0][0],/^https:\/\/proxy\.invalid/);
    log.clearPhotoLogs(); assert.equal(log.photoLogs().length,0);
    console.log("PASS single POST, proxy, direct download failure, broken stream, concurrent retry, asset reuse, chat compatibility and log privacy");
})().catch(e=>{console.error(e);process.exitCode=1});

