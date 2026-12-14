import type { ChatMessage } from "./chat-storage";
import type { LlmRequestMessage } from "./llm-provider-adapter";

type Item = { tokens: number } & ({ kind: "entry"; sourceTag: string; entryId: string; length?: number } | { kind: "history"; msgIdx: number });
type Anchor = { start: string; end: string; digest: string[]; version: string; writes: number; round: string; at: number };
export type WindowJob = { saved?: () => void };
type Wire = { role: string; content: unknown; tool_calls?: unknown };
type Draft = {
    key: string; version: string; mode: string; budget: number; growth: number; enabled: boolean;
    old?: Anchor; job: WindowJob; round: string; observe: boolean;
    start?: string; end?: string; ids?: string[]; size?: number; baseSize?: number;
    reason?: string; keep?: boolean; proposed?: Anchor; failed?: boolean;
    alternative?: LlmRequestMessage[]; original?: LlmRequestMessage[];
    stats?: string; sent?: LlmRequestMessage[]; first?: string[];
};
const latest = new Map<string, string>();
const observed = new Map<string, string[]>();
const prefix = "float.history.v1.";
// Local change detector only. Never used for authentication or sent to the provider.
function fingerprint(value: unknown) {
    const text = JSON.stringify(value) ?? "";
    let a = 2166136261, b = 5381;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        a = Math.imul(a ^ c, 16777619);
        b = Math.imul(b, 33) ^ c;
    }
    return (a >>> 0).toString(36) + "." + (b >>> 0).toString(36);
}
function read(key: string): Anchor | undefined {
    try {
        const data = JSON.parse(localStorage.getItem(key) || "null");
        if (data?.start && data.end && Array.isArray(data.digest)) return data;
    } catch { /* unavailable storage */ }
}
export function resumeHistory() {
    for (const key of Object.keys(localStorage)) {
        if (key.startsWith(prefix) && (read(key)?.writes ?? 0) >= 2) localStorage.removeItem(key);
    }
}
export function beginWindow(job: WindowJob, scope: unknown[], version: unknown, mode: string,
    budget: number, growth: number, enabled: boolean, observe: boolean, round: string): Draft {
    const key = prefix + fingerprint(scope);
    const old = enabled ? read(key) : undefined;
    const d: Draft = {
job, key, old, version: fingerprint([version, budget, growth]), mode, budget, growth,
        enabled, observe, round
};
    if (enabled) {
        try {
            const probe = prefix + "probe." + round;
            localStorage.setItem(probe, "1");
            localStorage.removeItem(probe);
        } catch {
            d.enabled = false;
            d.failed = true;
            d.reason = "无法保存锚点";
            return d;
        }
        latest.set(key, round);
        job.saved = () => {
            if (latest.get(key) !== round) return;
            latest.delete(key);
            try {
                if (read(key)?.round !== old?.round) return;
                if (d.proposed && !d.failed) {
                    localStorage.setItem(key, JSON.stringify(d.proposed));
                } else if (old && old.writes < 2 && d.failed) localStorage.removeItem(key);
            } catch { /* storage failure must not affect the saved chat */ }
        };
    }
    return d;
}
export function chooseStart(d: Draft, pool: Item[], history: ChatMessage[], base: number) {
    const id = (p: Item) => p.kind === "entry" ? fingerprint(["event", p.sourceTag, p.entryId]) : fingerprint(["msg", history[p.msgIdx].id]);
    const msg = (i: number) => pool[i]?.kind === "history" ? history[(pool[i] as { msgIdx: number }).msgIdx] : undefined;
    const sum = (i: number) => pool.slice(i).reduce((s, p) => s + p.tokens, 0);
    d.baseSize = sum(base);
    const old = d.old;
    const skip = (why: string) => { d.reason = why; d.end = undefined; return base };

    if (!Number.isSafeInteger(d.budget) || d.budget <= 0 || !Number.isSafeInteger(d.growth) || d.growth <= 0) return skip("预算未启用");
    if (d.failed) return base;
    if ((old?.writes ?? 0) >= 2) return skip("连续重写，已暂停，请在记忆设置恢复");
    if (!pool[base]) return skip("没有完整历史");
    const ids = pool.map(id);
    let start = base;
    if (d.enabled && old?.version === d.version) {
        const at = ids.indexOf(old.start);
        if (at < 0 || !ids.includes(old.end)) { d.failed = true; return skip("历史锚点已删除或隐藏") }
        if (sum(at) <= d.budget + d.growth) {
            start = at; d.keep = true;
        } else d.reason = "超过上限，批量换窗";
    } else d.reason = old ? "设置变化，重选窗口" : "首次建窗";
    // A cut through an assistant group / tool exchange must move back to the initiating user.
    const safe = (i: number) => {
        if (i === 0) return true;
        let j = i;
        while (j < pool.length && !msg(j)) j++;
        const next = msg(j);
        if (!next || next.role !== "user" || next.nativeToolResult) return false;
        // Keep a user group intact even when events occur between its bubbles.
        let previous = i - 1;
        while (previous >= 0 && !msg(previous)) previous--;
        return msg(previous)?.role !== "user";
    };
    if (!d.keep && d.enabled) {
        while (start > 0 && !safe(start)) start--;
        if (sum(start) > d.budget + d.growth) {
            start = base;
            while (start < pool.length && !safe(start)) start++;
        }
    }
    if (d.enabled && (start >= pool.length || !safe(start))) { d.failed = true; return skip("无安全分组边界") }
    const selected = pool.slice(start);
    const chats = selected.flatMap(p => p.kind === "history" ? [history[p.msgIdx]] : []);
    d.ids = chats.map(m => fingerprint(["msg", m.id]));
    d.size = sum(start);
    d.start = ids[start];
    if (new Set(ids.slice(start)).size !== selected.length) return skip("历史标识重复");
    // Last complete assistant text before the current input; never mark an unfinished tool exchange.
    const pending = new Set<string>();
    for (let i = 0; i < chats.length; i++) {
        const m = chats[i];
        for (const c of m.nativeToolCalls ?? []) pending.add(c.id);
        if (m.nativeToolResult && !pending.delete(m.nativeToolResult.toolCallId)) { d.end = undefined; return skip("孤立工具结果") };
        if (!d.keep && i < chats.length - 1 && !pending.size && m.role === "assistant" &&
            !m.nativeToolCalls?.length && m.content?.trim() && !m.isRetracted) d.end = d.ids[i];
    }
    if (pending.size) { d.end = undefined; return skip("工具链未闭合") }
    if (d.keep) {
        d.end = old?.end;
        if (d.ids.indexOf(d.end ?? "") >= chats.length - 1) {
            d.failed = true;
            return skip("历史终点不再早于本轮");
        }
    }
    if (d.enabled && !d.end) return skip("缺少稳定回复");
    if (d.observe) {
        let text = 0, events = 0, args = 0, result = 0, meta = 0, count = 0;
        const dream = new Set<string>(), notes: string[] = [];
        for (const p of selected) {
            if (p.kind === "entry") { events += p.length ?? 0; continue }
            const m = history[p.msgIdx];
            if (m.nativeToolResult) {
                result += m.nativeToolResult.content.length;
                if (dream.has(m.nativeToolResult.toolCallId)) notes.push("Dream #" + p.msgIdx + " 长" + m.content.length);
            } else text += m.content.length;
            for (const c of m.nativeToolCalls ?? []) {
                count++;
                args += JSON.stringify(c.args ?? {}).length;
                if (c.name.toLowerCase().includes("dream")) dream.add(c.id);
                meta += c.thoughtSignature?.length ?? 0;
            }
            meta += JSON.stringify(m.nativeToolOpenRouterReasoningDetails ?? "").length - 2;
        }
        d.stats = "候选历史字符数 事件 " + events + " / 正文 " + text + " / 历史调用 " + count + " 次 / 参数 " + args + " / 结果 " + result + " / 关联 " + meta + " " + notes.join(" ");
    }
    return start;
}
function source(m?: LlmRequestMessage) {
    if (m?.role === "tool") return "工具结果";
    if (m?.role === "assistant" && m.toolCalls?.length) return "工具参数或签名";
    if (m?.marker?.includes("ShortTerm Event")) return "近期事件";
    return "历史消息";
}
function region(messages: LlmRequestMessage[]) {
    const open = messages.findIndex(m => m.marker?.includes("shortTermMemory-open"));
    const close = messages.findIndex(m => m.marker?.includes("shortTermMemory-close"));
    return { open, close };
}
export function applyWindow(d: Draft, body: Record<string, unknown>, messages: LlmRequestMessage[],
    status: string, encode: (m: LlmRequestMessage) => Wire) {
    d.sent = undefined;
    const wire = body.messages as Wire[];
    const label = d.mode + " · ";
    const report = (why: string, used = false) => {
        const size = (used ? d.size : d.baseSize) ?? 0;
        const max = d.enabled ? d.budget + d.growth : d.budget;
        return label + why + (d.observe ? " · H " + d.budget + " / 上限 " + max + " / 当前估算 " + size + " / 余 " + Math.max(0, max - size)
            + " · " + (d.stats ?? "") : "") + " · " + status;
    };
    const fail = (why: string) => { d.failed = true; d.reason = why; return report("原窗口 · " + why) };
    const { open, close } = region(messages);
    if (d.observe && !d.enabled && !d.failed) {
        const before = observed.get(d.key);
        const hashes = [fingerprint(body.tools), ...wire.slice(0, close > 0 ? close : wire.length).map(fingerprint)];
        const at = before ? hashes.findIndex((v, i) => v !== before[i]) : -1;
        const diff = !before ? "首次观察" : at < 0 ? (before.length === hashes.length ? "历史未变" : "历史缩短") :
            at === 0 ? "工具定义变化" : at <= open + 1 ? "固定区变化" : "首处变化 " + source(messages[at - 1]) + " #" + (at - 1);
        observed.set(d.key, hashes);
        return report("仅观察 · " + diff);
    }
    if (d.failed || !d.end || !d.start || !d.ids) return report("原窗口 · " + (d.reason ?? "未启用"));
    if (status !== "固定前缀 1h" || open < 0 || close <= open) return fail("A 或历史标签无效");
    if (messages.slice(open + 1, close).some(m => m.marker?.includes("protocol:synthesized-tool-result")) && !d.alternative)
        return fail("工具配对不完整");
    const alt = d.alternative ?? messages;
    const r = region(alt);
    if (r.open < 0 || r.close <= r.open) return fail("扩窗标签丢失");
    if (d.alternative) {
        const original = d.original!;
        const o = region(original);
        // Fail closed if plugin edits or merging make the replacement range ambiguous.
        const same = (x: LlmRequestMessage[], y: LlmRequestMessage[]) => JSON.stringify(x.map(encode)) === JSON.stringify(y.map(encode));
        if (o.open < 0 || o.close <= o.open ||
            !same(original.slice(o.open, o.close + 1), messages.slice(open, close + 1)) ||
            !same(original.slice(o.open, o.open + 1), alt.slice(r.open, r.open + 1)) ||
            !same(original.slice(o.close, o.close + 1), alt.slice(r.close, r.close + 1)))
            return fail("插件或合并边界变化");
    }
    if (messages.slice(0, open + 1).every(m => !("opusEnd" in m && m.opusEnd))) return fail("A 位于历史之后");
    const mid = alt.slice(r.open + 1, r.close);
    if (mid.some(m => m.marker?.includes("protocol:synthesized-tool-result") || m.marker?.includes("protocol:orphan-tool-result")))
        return fail("历史工具配对变化");
    const end = d.ids.indexOf(d.end);
    // Mark only the final text of a complete, persisted group. Indexes here
    // map back to this slice's stable IDs; they never survive across turns.
    const pos = mid.findIndex(m => m.marker?.split(" + ").at(-1) === "History [" + end + "]");
    if (end < 0 || pos < 0) return fail("B 边界被合并或隐藏");
    const blocks = mid.map(encode);
    const last = blocks[pos];
    if (last.role !== "assistant" || last.tool_calls || typeof last.content !== "string" || !last.content.trim())
        return fail("B 无稳定文本");
    const digest = [fingerprint([body.tools, body.reasoning]), ...wire.slice(0, open + 1).map(fingerprint),
        ...blocks.slice(0, pos + 1).map(fingerprint)];
    const expected = d.first ?? (d.keep ? d.old?.digest : undefined);
    if (expected) {
        const index = digest.findIndex((v, i) => v !== expected[i]);
        if (index >= 0 || digest.length !== expected.length)
            return fail(index === 0 ? "工具或推理参数变化" : index > 0 && index <= open + 1 ? "固定区变化" : "历史前缀变化 " + source(mid[index - open - 2]) + " #" + (index < 0 ? digest.length : index));
    }
    d.first = digest;
    last.content = [{ type: "text", text: last.content, cache_control: { type: "ephemeral", ttl: "1h" } }];
    d.sent = [...messages.slice(0, open + 1), ...mid, ...messages.slice(close)];
    wire.splice(open + 1, close - open - 1, ...blocks);
    d.proposed ??= { start: d.start, end: d.end, digest, version: d.version, writes: d.keep ? (d.old?.writes ?? 0) : 0, round: d.round, at: Date.now() };
    if (d.keep && d.old && Date.now() - d.old.at < 3600000 && !tracking.has(d.round)) {
        tracking.set(d.round, { key: d.key, state: d.proposed });
        if (tracking.size > 100) tracking.delete(tracking.keys().next().value!);
    }
    return report((d.keep ? "起点及 B 保持" : d.reason + " · B 新建") + "（命中看用量）", true);
}
export type HistoryDraft = Draft;

// Only count repeated large rewrites for unchanged, still-warm windows.
// Responses may arrive before or after the UI confirms durable storage.
const tracking = new Map<string, { key: string; state: Anchor }>();
export function observeWrite(round: string, write?: number, readTokens?: number) {
    const item = tracking.get(round);
    if (!item || write == null || readTokens == null) return;
    tracking.delete(round);
    const { key, state } = item;
    state.writes = write >= 1024 ? state.writes + 1 : 0;
    if (read(key)?.round === round) {
        try { localStorage.setItem(key, JSON.stringify(state)) } catch { /* optional diagnostics */ }
    }
}
