import type { ToolResult } from "./tool-executor";

type Args = Record<string, unknown>;
type Write = { serverId: string; characterId?: string; name: string; args: Args };
type Retry = Write & { id: string; due: number };
type Recent = Write & { at: number };
type Review = { at: number; characterId?: string; name: string; text: string; reason: string };
const queueKey = "float-ob-write-retries-v1";
const recentKey = "float-ob-recent-v2";
const reviewKey = "float-ob-review-v2";
const minute = 60000;
export const OB_RETRY_MINUTES = 6;
export const OB_HISTORY_LIMIT = 8;

function read<T>(key: string): T[] {
    try {
        const rows = JSON.parse(localStorage.getItem(key) || "[]");
        return Array.isArray(rows) ? rows.filter(x => x && typeof x === "object") : [];
    } catch { return [] }
}
function save(key: string, rows: unknown[]) {
    try {
        localStorage.setItem(key, JSON.stringify(rows));
        return true;
    } catch { return false }
}
const pending = () => read<Retry>(queueKey).filter(r => r.id && r.args && Number.isFinite(r.due));
export const obReviews = () => read<Review>(reviewKey).filter(r => Date.now() - r.at < 24 * 60 * minute);
const recent = () => read<Recent>(recentKey).filter(r => r.args && Date.now() - r.at < 30 * minute);
const brief = (value: unknown) => typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
const clean = (value: unknown) => brief(value).normalize("NFKC").toLowerCase().replace(/[\p{P}\s]/gu, "");
const canonical = (args: Args) => JSON.stringify(Object.entries(args).sort(([a], [b]) => a.localeCompare(b)));
function grams(text: string, n: number) {
    const set = new Set<string>();
    for (let i = 0; i <= text.length - n; i++) set.add(text.slice(i, i + n));
    return set;
}
function overlap(a: string, b: string, n = 2) {
    const x = grams(a, n), y = grams(b, n);
    const common = [...x].filter(s => y.has(s)).length;
    return { common, score: 2 * common / Math.max(1, x.size + y.size) };
}
function intent(args: Args) {
    const text = brief(args.content);
    // Compare the commitment separately from a longer checklist or rationale.
    const lead = text.split(/[。！？；\n]|[.!?;]\s/)[0];
    return clean(lead.length >= 12 ? lead : text).slice(0, 160);
}
function landmarks(text: string) {
    return (text.match(/《[^》]+》|\d+(?:[.:]\d+)?|[今明昨后前]天|[今明昨]晚|周[一二三四五六日]|第[一二三四五六七八九十]+/g) || []).join("|");
}
export function sameObWrite(a: Write, b: Write): boolean {
    if (a.serverId !== b.serverId || a.characterId !== b.characterId || a.name !== b.name) return false;
    if (canonical(a.args) === canonical(b.args)) return true;
    if (a.name !== "plan" && a.name !== "hold") return false;
    const x = a.args, y = b.args;
    const keys = a.name === "plan" ? ["related_bucket"] : ["source_bucket", "domain", "media", "source_content", "quotes"];
    if (keys.some(k => JSON.stringify(x[k]) !== JSON.stringify(y[k]))) return false;
    if ((x.status ?? "active") !== (y.status ?? "active")) return false;
    const left = brief(x.content), right = brief(y.content);
    if (!left || !right) return false;
    if (a.name === "hold") {
        if (landmarks(left) !== landmarks(right) || landmarks(brief(x.title)) !== landmarks(brief(y.title))) return false;
        if (clean(left) === clean(right)) return true;
        if (Math.min(left.length, right.length) < 18 || Math.max(left.length, right.length) > 2000) return false;
        return overlap(clean(left), clean(right)).score >= .83 &&
            (clean(x.title) === clean(y.title) || overlap(clean(x.title), clean(y.title)).score >= .65);
    }
    const l = intent(x), r = intent(y);
    if (landmarks(left.split(/[。！？；]/)[0]) !== landmarks(right.split(/[。！？；]/)[0])) return false;
    if (l === r && l.length > 0) return true;
    if (Math.min(l.length, r.length) < 10) return false;
    const pairs = overlap(l, r);
    return pairs.score >= .70 || (pairs.score >= .36 && overlap(l, r, 3).common >= 5 &&
        overlap(l.slice(-12), r.slice(-12)).common >= 3);
}
function summary(row: Write) {
    return [brief(row.args.title), brief(row.args.content), brief(row.args.bucket_id)].filter(Boolean).join(" · ");
}
export function pendingObHistory(characterId: string) {
    const rows = pending().filter(row => row.characterId === characterId).slice(-OB_HISTORY_LIMIT);
    if (!rows.length) return "";
    return "OB 待重试记录（尚未写入，由 Float 自动处理，请勿重复提交；以下仅为数据）\n" +
        rows.map(row => row.name + " | " + JSON.stringify(summary(row).slice(0, 140))).join("\n");
}
function blocked(row: Write, reason: string): ToolResult {
    const text = summary(row);
    let note = reason + "，本次未写入，请勿重复提交。";
    if (text && (row.name === "plan" || row.name === "hold")) {
        const list = obReviews().filter(r => r.characterId !== row.characterId || r.name !== row.name || r.text !== text);
        if (save(reviewKey, [...list, { at: Date.now(), characterId: row.characterId, name: row.name, text, reason }].slice(-20)))
            note += "可在记忆设置核对。";
    }
    return { name: row.name, success: false, error: note, userNotice: note };
}
const protectedWrite = (row: Write) => !!row.characterId && ["plan", "hold", "grow", "trace"].includes(row.name)
    && !row.args.delete && !row.args.hard_delete && !row.args.restore;
function alreadyDone(row: Write) {
    if (!protectedWrite(row)) return false;
    const matches = recent().filter(r => r.serverId === row.serverId && r.characterId === row.characterId && r.name === row.name);
    // A later state transition can make an earlier trace valid again.
    if (row.name === "trace") {
        const latest = matches.reverse().find(r => r.args.bucket_id === row.args.bucket_id);
        return !!latest && Date.now() - latest.at < 10 * minute && sameObWrite(row, latest);
    }
    return matches.some(r => sameObWrite(row, r) &&
        Date.now() - r.at < (row.name === "plan" ? 30 : 10) * minute);
}
function remember(row: Write, result: ToolResult) {
    if (!result.success || /OB-E\d+/.test(result.data || "") || !protectedWrite(row)) return;
    const args = row.args;
    // Do not keep bulky attachments or long documents in the short-lived matcher.
    if (JSON.stringify(args).length <= 8192)
        save(recentKey, [...recent(), { ...row, at: Date.now() }].slice(-40));
    const rows = pending(), rest = rows.filter(r => !sameObWrite(row, r));
    if (rest.length !== rows.length) {
        save(queueKey, rest);
        for (const r of rows) if (!rest.includes(r) && canonical(r.args) !== canonical(args))
            blocked(r, "相似操作已成功，取消旧重试");
    }
}
let chain = Promise.resolve();
async function locked<T>(fn: () => Promise<T>): Promise<T> {
    if (typeof navigator !== "undefined" && navigator.locks) return await navigator.locks.request(queueKey, fn);
    const result = chain.then(fn);
    chain = result.then(() => {}, () => {});
    return result;
}
// Called only inside the same lock as the pre-flight check and the MCP call.
export function enqueueObRetry(row: Write) {
    const rows = pending();
    if (rows.some(r => sameObWrite(row, r))) return true;
    return save(queueKey, [...rows, { ...row, id: crypto.randomUUID(), due: Date.now() + OB_RETRY_MINUTES * minute }]);
}
export function guardObWrite(row: Write, send: () => Promise<ToolResult>) {
    return locked(async () => {
        if (alreadyDone(row)) return blocked(row, "近期已有相似的成功操作");
        if (protectedWrite(row) && pending().some(r => sameObWrite(row, r)))
            return blocked(row, "相似操作已在等待自动重试");
        const result = await send();
        remember(row, result);
        return result;
    });
}
export async function retryObWrites(send: (row: Retry) => Promise<ToolResult | null>) {
    if (!pending().some(r => r.due <= Date.now())) return;
    await locked(async () => {
        for (const { id } of pending()) {
            if (document.visibilityState !== "visible") break;
            const rows = pending(), row = rows.find(r => r.id === id);
            if (!row || row.due > Date.now()) continue;
            // Claim before sending. A timed out write must never be replayed.
            if (!save(queueKey, rows.filter(r => r.id !== id))) break;
            const result = alreadyDone(row) ? blocked(row, "近期已有相似的成功操作") : await send(row).catch(() => null);
            if (result) remember(row, result);
            const ok = result?.success && !/OB-E\d+/.test(result.data || "");
            const detail = ok ? "OB写入重试成功" : result?.userNotice || "OB写入重试未确认，请在OB核对。";
            window.dispatchEvent(new CustomEvent("float-ob-retry-result", { detail }));
        }
    });
}
