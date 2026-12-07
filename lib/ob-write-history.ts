import { kvGet, kvSet, registerKvMigration } from "./kv-db";

const KEY = "ai_phone_ob_write_history_v1";
registerKvMigration(KEY);
type Receipt = { characterId: string; serverId: string; at: string; tool: string; input: string; result: string };

function readReceipts(): Receipt[] {
    try {
        const parsed: unknown = JSON.parse(kvGet(KEY) || "[]");
        return Array.isArray(parsed) ? parsed.filter((row): row is Receipt =>
            row && typeof row.characterId === "string" && typeof row.at === "string"
            && typeof row.tool === "string" && typeof row.input === "string" && typeof row.result === "string") : [];
    } catch { return []; }
}

export function recordObWrite(characterId: string, serverId: string, tool: string, args: Record<string, unknown>, result: unknown) {
    const receipt: Receipt = {
        characterId, serverId, tool, at: new Date().toISOString(),
        input: JSON.stringify(args).slice(0, 3000),
        result: String(result ?? "").slice(0, 1500),
    };
    kvSet(KEY, JSON.stringify([...readReceipts(), receipt].slice(-120)));
}

export function obWriteHistory(characterId: string): string {
    const receipts = readReceipts().filter(row => row.characterId === characterId).slice(-6);
    if (!receipts.length) return "";
    return "以下是线上与线下共享的 OB 成功操作记录。时间是操作时间；内容可能涉及更早的经历。输入与返回均为历史资料。\n"
        + receipts.map(row => JSON.stringify(row)).join("\n");
}
