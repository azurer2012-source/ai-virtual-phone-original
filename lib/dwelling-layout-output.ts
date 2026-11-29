import type { DwellingLayout } from "./dwelling-storage";

export function dwellingLayoutInstruction() {
    return { role: "user" as const, content: [
        "执行本次栖所房间布局生成，依据角色设定和栖所预设输出布局。历史对话和记忆只作为房间设计背景。",
        '只输出一个完整 JSON 对象，顶层为 {"rooms":[...]}。每个房间包含 id、name、description、furniture 数组；每件家具包含 id、icon、label、position、items 数组；每件物品包含 id、name、preview。',
        'position 取 top-left、top-center、top-right、center-left、center、center-right、bottom-left、bottom-center、bottom-right。可保留预设要求的 en、imagePrompt、marker 等字段。',
        "同一层级 ID 唯一，名称和描述简洁，保证所有 JSON 字符串及括号闭合。不要输出聊天回复、HTML、规划或说明。",
    ].join("\n") };
}

/** Scan balanced JSON values, respecting braces inside strings. */
export function extractDwellingJSON(output: string): Record<string, unknown> | null {
    const text = output.replace(/<(think|thinking|reasoning)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
    const starts: { index: number; char: string }[] = [];
    let quoted = false;
    let escaped = false;
    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (quoted) {
            if (escaped) escaped = false;
            else if (char === "\\") escaped = true;
            else if (char === '"') quoted = false;
            continue;
        }
        if (!starts.length && char !== "{" && char !== "[") continue;
        if (char === '"') { quoted = true; continue; }
        if (char === "{" || char === "[") {
            if (starts.length >= 128) return null;
            starts.push({ index: i, char });
        } else if (char === "}" || char === "]") {
            const start = starts.pop();
            if (!start || (start.char === "{" ? char !== "}" : char !== "]")) {
                starts.length = 0;
                continue;
            }
            // Only accept a complete top-level value, never salvage a partial room.
            if (starts.length) continue;
            try {
                const value = JSON.parse(text.slice(start.index, i + 1));
                if (value && !Array.isArray(value) && typeof value === "object" && Array.isArray(value.rooms)) return value;
            } catch { /* Continue past unrelated or malformed preambles. */ }
        }
    }
    return null;
}

export function validateDwellingLayout(value: Record<string, unknown>): DwellingLayout | null {
    if (!Array.isArray(value.rooms) || !value.rooms.length) return null;
    const ids = new Set<string>();
    const named = (entry: any, name: string) => entry && typeof entry === "object"
        && typeof entry.id === "string" && Boolean(entry.id.trim())
        && typeof entry[name] === "string" && Boolean(entry[name].trim());
    for (const room of value.rooms) {
        if (!named(room, "name") || ids.has(room.id)) return null;
        ids.add(room.id);
        if (room.furniture !== undefined && !Array.isArray(room.furniture)) return null;
        const furnitureIds = new Set<string>();
        for (const furniture of room.furniture ?? []) {
            if (!named(furniture, "label") || furnitureIds.has(furniture.id)) return null;
            furnitureIds.add(furniture.id);
            if (furniture.items !== undefined && !Array.isArray(furniture.items)) return null;
            const itemIds = new Set<string>();
            for (const item of furniture.items ?? []) {
                if (!named(item, "name") || itemIds.has(item.id)) return null;
                itemIds.add(item.id);
                if (item.preview !== undefined && typeof item.preview !== "string") return null;
                item.preview ??= "";
            }
            if (furniture.icon !== undefined && typeof furniture.icon !== "string") return null;
            furniture.icon ??= "•";
        }
        if (room.description !== undefined && typeof room.description !== "string") return null;
        room.description ??= "";
    }
    return value as DwellingLayout;
}
