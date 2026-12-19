import { openDiagnosticDatabase } from "./chat-diagnostic-trace";
import type { PhotoTrace } from "./moment-photo-log";

export type ImageDiagnosticTarget =
    | { kind: "chat"; sessionId: string; objectId: string }
    | { kind: "moment"; sessionId: ""; objectId: string };
type ImageOutcome = "pending" | "complete" | "failed" | "cancelled" | "skipped";
export type ImageDiagnostic = ImageDiagnosticTarget & {
    id: string;
    at: number;
    manual: boolean;
    roundId?: string;
    retryOf?: string;
    attempt: number;
    outcome: ImageOutcome | "unconfirmed";
    stages: { name: string; http?: number; elapsed: number }[];
};

const retention = 7 * 86400_000;
const allowedStages = new Set([
    "准备配图", "准备生图", "接收响应", "图片响应", "下载图片 URL", "Base64 响应",
    "专用代理提交", "浏览器直连提交", "站点服务端提交", "收到站点响应头", "上游响应",
    "图片下载失败", "服务端未返回图片", "URL 图片已下载", "NovelAI 直连", "NovelAI 转发",
    "校验图片", "解码图片", "保存图片", "回填帖子", "回填消息", "复用本页图片，不再生图",
    "配置未启用或不完整", "缺少图片描述", "对象已变化，未提交", "已有在途任务，未提交",
    "已取消", "超时或中断", "存储空间不足", "响应格式异常", "未完成", "完成",
]);

export async function loadImageDiagnostics(target?: ImageDiagnosticTarget): Promise<ImageDiagnostic[]> {
    const db = await openDiagnosticDatabase();
    return new Promise((resolve, reject) => {
        const store = db.transaction("images").objectStore("images");
        const query = target ? store.index("object").getAll([target.kind, target.sessionId, target.objectId]) : store.getAll();
        query.onerror = () => reject(query.error);
        query.onsuccess = () => resolve((query.result as ImageDiagnostic[])
            .filter(row => row.at >= Date.now() - retention)
            .sort((a, b) => b.at - a.at || b.attempt - a.attempt || b.id.localeCompare(a.id)));
    });
}

export function startImageDiagnostic(target: ImageDiagnosticTarget, manual: boolean, roundId?: string, redraw = false) {
    const entry: ImageDiagnostic = {
        ...target, id: crypto.randomUUID(), at: Date.now(), manual, roundId,
        attempt: 1, outcome: "pending", stages: [],
    };
    let storage: IDBDatabase | undefined;
    const persist = () => {
        try { storage?.transaction("images", "readwrite").objectStore("images").put(entry); }
        catch { /* Image generation does not depend on diagnostics. */ }
    };
    void openDiagnosticDatabase().then(db => {
        const tx = db.transaction("images", "readwrite");
        const store = tx.objectStore("images");
        const existing = store.index("object").getAll([target.kind, target.sessionId, target.objectId]);
        existing.onsuccess = () => {
            const previous = (existing.result as ImageDiagnostic[]).reduce<ImageDiagnostic | undefined>(
                (latest, row) => !latest || row.attempt > latest.attempt ? row : latest, undefined);
            if (previous) {
                entry.attempt = previous.attempt + 1;
                if (manual) {
                    const parent = (existing.result as ImageDiagnostic[])
                        .filter(row => row.outcome !== "skipped")
                        .reduce((latest, row) => !latest || row.attempt > latest.attempt ? row : latest, undefined as ImageDiagnostic | undefined);
                    if (parent && ((!redraw && parent.outcome === "failed") || (target.kind === "moment" && parent.outcome === "pending"))) entry.retryOf = parent.id;
                    entry.roundId ??= parent?.roundId;
                }
            }
            store.put(entry);
            const cursor = store.index("at").openCursor(null, "prev");
            let count = 0;
            cursor.onsuccess = () => {
                const row = cursor.result;
                if (!row) return;
                const value = row.value as ImageDiagnostic;
                if (value.id !== entry.id && (value.at < Date.now() - retention || (++count >= 500 && value.outcome !== "pending"))) row.delete();
                row.continue();
            };
        };
        tx.oncomplete = () => { storage = db; persist(); };
    }).catch(() => undefined);
    const trace: PhotoTrace = (name, status) => {
        if (!allowedStages.has(name) || entry.stages.length >= 48) return;
        entry.stages.push({
            name, http: typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined,
            elapsed: Date.now() - entry.at,
        });
        persist();
    };
    return {
        id: entry.id,
        trace,
        finish(outcome: Exclude<ImageOutcome, "pending">) {
            entry.outcome = outcome;
            persist();
        },
    };
}

export function imageFailureCategory(error: unknown, signal?: AbortSignal) {
    if (signal?.aborted) return "已取消";
    const message = error instanceof Error ? error.message : "";
    if (/未配置|配置未启用/.test(message)) return "配置未启用或不完整";
    if (/超时|中断|abort/i.test(message)) return "超时或中断";
    if (error instanceof Error && (error.name === "QuotaExceededError" || /QuotaExceeded/.test(message))) return "存储空间不足";
    if (/解析|图片字段/.test(message)) return "响应格式异常";
    return "未完成";
}
