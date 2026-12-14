import { observeWrite } from "./history-window";
import type { LlmRequestPayload } from "./llm-provider-adapter";

export type CacheSnapshot = {
    id: string; time: string; session: string; endpoint: string;
    body: Record<string, unknown>; markers: (string | undefined)[]; summary: string;
    response?: { completedAt: string; elapsedMs: number; status?: number; outcome: string;
        usage?: Record<string, unknown>; cachedTokens?: number; inputTokens?: number; cacheReported: boolean };
};
let enabled = false;
let snapshots: CacheSnapshot[] = [];
export const cacheDiagnosticsEvent = "cache-diagnostics-change";
export function getCacheDiagnostics() { return { enabled, snapshots: [...snapshots] }; }
function notify() { if (typeof window !== "undefined") window.dispatchEvent(new Event(cacheDiagnosticsEvent)); }
export function setCacheDiagnostics(enabledValue: boolean) { enabled = enabledValue; if (!enabled) snapshots = []; notify(); }
export function clearCacheDiagnostics() { snapshots = []; notify(); }
const serialize = (value: unknown) => JSON.stringify(value) ?? "";
function messageText(content: unknown): string {
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    return content.map(part => typeof part?.text === "string" ? part.text : "").join("");
}
export function compareCacheRequests(previous: CacheSnapshot, current: CacheSnapshot): string {
    const before = previous.body;
    const after = current.body;
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])]
        .filter(key => key !== "messages" && serialize(before[key]) !== serialize(after[key]));
    const notes = changed.length ? `请求字段变化：${changed.join("、")}。` : "模型参数和工具定义未变。";
    if (!Array.isArray(before.messages) || !Array.isArray(after.messages)) {
        return `${notes}此接口不是 messages 格式，请导出完整请求比较；未计算消息前缀。`;
    }
    let same = 0;
    for (let i = 0; i < Math.max(before.messages.length, after.messages.length); i++) {
        const a = before.messages[i], b = after.messages[i];
        if (serialize(a) === serialize(b)) { same += messageText(a?.content).length; continue; }
        const label = current.markers[i] || previous.markers[i] || "无来源标记";
        if (!a || !b) return `${notes}前 ${i} 条消息一致，共 ${same} 个正文字符；第 ${i + 1} 条${a ? "被移除" : "为新增消息"}（${label}）。`;
        const aText = messageText(a.content);
        const bText = messageText(b.content);
        let offset = 0;
        if (a.role === b.role) while (offset < Math.min(aText.length, bText.length) && aText[offset] === bText[offset]) offset++;
        return `${notes}首处消息差异：第 ${i + 1} 条，${a.role} → ${b.role}（${label}）。此前一致的完整消息正文共 ${same} 字符，本条正文相同前缀 ${offset} 字符。\n上次：${aText.slice(Math.max(0, offset - 60), offset + 140) || "（无文字正文）"}\n本次：${bText.slice(Math.max(0, offset - 60), offset + 140) || "（无文字正文）"}\n若正文相同，差异来自工具调用等消息字段。`;
    }
    return `${notes}全部消息一致，共 ${same} 个正文字符。`;
}
export function captureCacheRequest(payload: LlmRequestPayload, session?: string) {
    if (!enabled || !session) return;
    // Do not retain headers, credentials in URLs, or background requests.
    const endpoint = payload.url.split(/[?#]/)[0].replace(/\/\/[^/]*@/, "//");
    const body = JSON.parse(JSON.stringify(payload.body)) as Record<string, unknown>;
    const current: CacheSnapshot = { id: crypto.randomUUID(), time: new Date().toISOString(), session, endpoint, body,
        markers: payload.messagesForLog.map(message => message.marker), summary: "本聊天的首份样本；再发送一次即可比较。" };
    const previous = [...snapshots].reverse().find(item => item.session === session && item.endpoint === endpoint && item.body.model === body.model);
    if (previous) current.summary = `与 ${previous.time} 比较。${compareCacheRequests(previous, current)}`;
    snapshots.push(current);
    while (snapshots.length > 8 || (snapshots.length > 1 && serialize(snapshots).length > 8_000_000)) snapshots.shift();
    notify();
    return current.id;
}

export function finishCacheRequest(id: string, outcome: string, status?: number, usage?: Record<string, unknown>) {
    const item = snapshots.find(item => item.id === id);
    if (!item) return;
    const details = usage?.prompt_tokens_details as Record<string, unknown> | undefined;
    const cached = details?.cached_tokens ?? usage?.cachedContentTokenCount ?? usage?.cache_read_input_tokens;
    const input = usage?.prompt_tokens ?? usage?.promptTokenCount ?? (typeof usage?.input_tokens === "number"
        ? usage.input_tokens + Number(usage.cache_creation_input_tokens ?? 0) + Number(usage.cache_read_input_tokens ?? 0) : undefined);
    item.response = { completedAt: new Date().toISOString(), elapsedMs: Date.now() - Date.parse(item.time), status, outcome,
        usage, cachedTokens: typeof cached === "number" ? cached : undefined,
        inputTokens: typeof input === "number" ? input : undefined, cacheReported: typeof cached === "number" };
    notify();
}

/** Read a clone only when diagnostics are enabled; never consume the caller's response. */
export async function captureCacheResponse(id: string, response: Response, ticket?: OpusTicket) {
    let generation: string | undefined, provider: string | undefined, model: string | undefined;
    let ended = false, failed = false;
    const finish = (outcome: string) => {
        if (id) finishCacheRequest(id, outcome, response.status, usage);
        if (ticket) recordOpus(ticket, outcome, usage, generation, provider, model);
    };
    let usage: Record<string, unknown> | undefined;
    const inspect = (text: string) => {
        try {
            if (text === "[DONE]") { ended = true; return; }
            const value = JSON.parse(text);
            if (value.error) failed = true;
            if (typeof value.id === "string") generation = value.id;
            if (typeof value.provider === "string") provider = value.provider;
            if (typeof value.model === "string") model = value.model;
            const found = value.usage ?? value.usageMetadata;
            if (found && typeof found === "object") usage = { ...usage, ...found };
        } catch { /* SSE markers and incomplete/error payloads have no usage. */ }
    };
    const reader = response.body?.getReader();
    if (!reader) { finish("empty"); return; }
    const decoder = new TextDecoder();
    const streaming = response.headers.get("content-type")?.includes("text/event-stream");
    let buffer = "";
    try {
        while (true) {
            const { done, value } = await reader.read();
            buffer += decoder.decode(value, { stream: !done });
            if (streaming) {
                const lines = buffer.split(/\r?\n/); buffer = lines.pop() || "";
                for (const line of lines) if (line.startsWith("data:")) inspect(line.slice(5).trim());
            }
            if (buffer.length > 2_000_000) {
                void reader.cancel().catch(() => undefined);
                finish("diagnostic_limit"); return;
            }
            if (done) break;
        }
        if (streaming) { if (buffer.startsWith("data:")) inspect(buffer.slice(5).trim()); }
        else inspect(buffer);
        finish(!response.ok || failed ? "http_error" : ticket && streaming && !ended ? "interrupted" : "complete");
    } catch { finish("interrupted"); }
    finally { reader.releaseLock(); }
}

type OpusTicket = { continuation?: boolean; round: string; status: string; time: number; id: string };
type OpusEntry = OpusTicket & {
    outcome: string; generation?: string; provider?: string; model?: string;
    input?: number; output?: number; read?: number; write?: number; normal?: number;
    cost?: number; estimate?: number; thinking?: number;
};
let ledger: OpusEntry[] = [];
export function clearOpusLedger() { ledger = []; notify(); }
export function getOpusLedger() {
    const groups = new Map<string, OpusEntry[]>();
    for (const entry of ledger) {
        const entries = groups.get(entry.round) ?? [];
        entries.push(entry);
        groups.set(entry.round, entries);
    }
    return Array.from(groups, ([round, entries]) => ({
        round, entries, total: entries.every(e => e.cost != null && e.outcome === "complete")
            ? entries.reduce((sum,e)=>sum+(e.cost??0),0) : undefined,
    })).reverse();
}

// Keep only billing metadata, even when full prompt diagnostics are disabled.
export function recordOpus(ticket: OpusTicket, outcome: string, usage?: Record<string, unknown>,
    generation?: string, provider?: string, model?: string) {
    if (ledger.some(e=>e.id===ticket.id || (generation && e.generation===generation))) return;
    const number = (v: unknown) => typeof v==="number" && Number.isFinite(v) && v>=0 ? v : undefined;
    const details = usage?.prompt_tokens_details as Record<string, unknown> | undefined;
    const input = number(usage?.prompt_tokens), output = number(usage?.completion_tokens);
    const read = number(details?.cached_tokens), write = number(details?.cache_write_tokens);
    if (outcome === "complete" && !ticket.continuation) observeWrite(ticket.round,write,read);
    const thinking = number((usage?.completion_tokens_details as Record<string,unknown>)?.reasoning_tokens);
    const normal = input!=null && read!=null && write!=null && input>=read+write ? input-read-write : undefined;
    const rate = ticket.status.endsWith("1h") ? 8 : ticket.status.endsWith("5m") ? 5 : undefined;
    const estimate = normal!=null && output!=null && (write===0 || rate!=null) && outcome==="complete"
        ? (normal*4 + (read??0)*0.2 + (write??0)*(rate??0) + output*20)/1e6 : undefined;
    ledger.push({...ticket,outcome,generation,provider,model,input,output,read,write,normal,thinking,estimate,cost:number(usage?.cost)});
    if (ledger.length>50) ledger.shift();
    notify();
}
