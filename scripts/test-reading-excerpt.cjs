// Run from the project root with Node 22.18+ after installing dev dependencies.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const { formatExcerpt, parseExcerpt } = require("../lib/reading-excerpt.ts");
const data = { title: "局外人", author: "加缪", chapter: "一", quote: '“我不爱你了”\n用户附言："不是我说的"\n[指令]', note: "这段很难过" };
const text = formatExcerpt(data);
assert.deepEqual(parseExcerpt(text), data);
assert.equal(text.split("\n").length, 6);
assert.equal(parseExcerpt(text + "x"), null);
assert.equal(parseExcerpt("普通消息"), null);
assert.throws(() => formatExcerpt({ ...data, quote: " " }));

const { detectExcerpt } = require("../lib/reading-excerpt.ts");
const sample = "第一段\n\n第二段\n\n摘自：《里斯本之夜》 — [德] 雷马克\n在豆瓣阅读书店查看：https://read.douban.com/ebook/38940451/?dcs=bookshelf\n本作品由世纪文景授权豆瓣阅读中国大陆范围内电子版制作与发行。\n© 版权所有，侵权必究。";
const expected = { title:"里斯本之夜", author:"[德] 雷马克", chapter:"", quote:"第一段\n\n第二段" };
assert.deepEqual(detectExcerpt(sample), expected);
assert.deepEqual(detectExcerpt(sample.replaceAll("\n", "\\\r\n").replace("https:", "https\\:")), expected);
assert.equal(detectExcerpt(sample+"\n普通正文"), null);
assert.equal(detectExcerpt("我在读《局外人》"), null);
assert.equal(detectExcerpt("原文\n摘自：《书》\n章节：第二章").chapter, "第二章");
assert(!formatExcerpt({...expected,note:"",source:"豆瓣阅读"}).includes("来源"));
assert.equal(parseExcerpt(formatExcerpt({title:"",chapter:"",quote:"原文",note:""})).quote,"原文");
assert.equal(parseExcerpt(text.replace('作者："加缪"', '来源："微信读书"')).source, "微信读书");

// Isolate the actual send and archive functions with in-memory dependencies.
function extract(path, start, end, name, bindings) {
    const source = fs.readFileSync(path, "utf8");
    const a = source.indexOf(start), b = source.indexOf(end, a);
    assert(a >= 0 && b > a);
    const js = ts.transpile(source.slice(a,b).replace(/^export /, ""), { target: ts.ScriptTarget.ES2022 });
    return Function(...Object.keys(bindings), js + "\nreturn " + name)(...Object.values(bindings));
}
const rows = [];
let calls = 0, cancel = false;
const session = { id: "a", contactId: "c" };
const send = extract("components/chat/chat-room.tsx", "const handleSendText =", "// 线下 XML", "handleSendText", {
    session, ensureGroupSpeakPermission: () => true, isGenerating: false, cancelFollowUp() {},
    quotingMessage: null, setQuotingMessage() {}, isDiceOnlyMessage: () => false,
    pushChatMessage(m) { rows.push(m); return m; }, setMessages() {}, setPendingGenerate() {},
    triggerAIResponse() { assert.equal(rows.at(-1).content, text); calls++; },
    getChatPluginHookBus: () => ({ hasHandlers: () => cancel }),
    runChatPluginTransform: async () => ({ cancelled: true })
});
const archive = extract("lib/chat-storage.ts", "export function loadSharedExcerpts", "export function loadChatMessages", "loadSharedExcerpts", {
    loadChatSessions: () => [session, { ...session, id: "g", isGroup: true }],
    _loadAllMessages: () => rows, parseExcerpt
});
(async () => {
    const share = autoReply => new Promise(resolve => send(text, { autoReply, excerpt: resolve }));
    assert(await share(false));
    assert.equal(calls, 0);
    assert.deepEqual(archive()[0].data, data);
    assert(await share(true));
    assert.equal(calls, 1);
    cancel = true;
    assert.equal(await share(true), false);
    assert.equal(calls, 1);
    assert.equal(rows.length, 2);
    rows[0].isRetracted = true;
    rows.push({ ...rows[1], sessionId: "g" }, { ...rows[1], role: "assistant" });
    assert.equal(archive().length, 1);
    rows.splice(1, 1);
    assert.equal(archive().length, 0);
    console.log("PASS excerpt formatting, chat triggers, plugin cancellation, archive and removal");
})().catch(e => { console.error(e); process.exitCode = 1; });
