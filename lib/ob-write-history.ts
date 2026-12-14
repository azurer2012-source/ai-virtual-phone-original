import { pendingObHistory, OB_HISTORY_LIMIT } from "./ob-write-guard";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

const KEY = "ai_phone_ob_write_history_v1";
registerKvMigration(KEY);
type Receipt = { summary?: string; characterId: string; serverId: string; at: string; tool: string; input: string; result: string };

function readReceipts(): Receipt[] {
    try {
        const parsed: unknown = JSON.parse(kvGet(KEY) || "[]");
        return Array.isArray(parsed) ? parsed.filter((row): row is Receipt =>
            row && typeof row.characterId === "string" && typeof row.at === "string"
            && typeof row.tool === "string" && typeof row.input === "string" && typeof row.result === "string") : [];
    } catch { return []; }
}


function summarizeReceipt(tool: string, input: string, result: string): string {
    let args: Record<string, unknown> = {};
    try { args = JSON.parse(input); } catch { /* Older inputs may have been truncated. */ }
    const titles = [args.title, args.name];
    if ((tool === "plan" || (tool === "hold" && !args.title)) && typeof args.content === "string")
        titles.push(JSON.stringify(args.content.replace(/\s+/g, " ").slice(0, 140)));
    if (Array.isArray(args.items)) {
        for (const item of args.items) {
            if (item && typeof item === "object") titles.push(item.title, item.name);
        }
    }
    const fields = [args.bucket_id, ...titles]
        .filter((value): value is string => typeof value === "string" && Boolean(value.trim()));
    // OB success replies carry server-generated bucket titles and IDs.
    const lines = result.split(/\r?\n/).filter(line =>
        /新建|合并|桶|bucket|title|名称|标题|→/i.test(line)
        && !/content|正文|source_content/i.test(line));
    const details = [...new Set([...fields, ...lines])].join(" | ").slice(0, 420);
    return tool + " 成功" + (details ? " | " + details : "");
}

export function recordObWrite(characterId: string, serverId: string, tool: string, args: Record<string, unknown>, result: unknown) {
    const input = JSON.stringify(args);
    const response = String(result ?? "");
    const receipt: Receipt = {
        characterId, serverId, tool, at: new Date().toISOString(),
        summary: summarizeReceipt(tool, input, response),
        input: "",
        result: response.slice(0, 1500),
    };
    const compact = readReceipts().map(row => ({
        ...row,
        summary: row.summary || summarizeReceipt(row.tool, row.input, row.result),
        input: "",
    }));
    kvSet(KEY, JSON.stringify([...compact, receipt].slice(-120)));
}

export function obWriteHistory(characterId: string, visibleToolResults: string[] = []): string {
    const receipts = readReceipts().filter(row => row.characterId === characterId)
        .filter(row => !(row.result.length >= 12 && visibleToolResults.some(text => text.includes(row.result))))
        .slice(-OB_HISTORY_LIMIT);
    const pending = pendingObHistory(characterId);
    if (!receipts.length) return pending;
    return (pending ? pending + "\n" : "") + "OB 已成功操作记录（操作时间，非事件发生时间）：\n"
        + receipts.map(row => row.at + " | " + (row.summary || summarizeReceipt(row.tool, row.input, row.result))).join("\n");
}
