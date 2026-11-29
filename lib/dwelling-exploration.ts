/** Keep the generated page separate from commentary outside it. */
export function normalizeDwellingHtml(output: string): string | null {
    const text = output.replace(/<(think|thinking|reasoning)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "").trim();
    const candidates = [...text.matchAll(/```[^\r\n`]*\r?\n([\s\S]*?)```/g)].map(match => match[1]);
    candidates.push(text);
    for (const candidate of candidates) {
        // Full documents can include prose before and after the document.
        const document = candidate.match(/(?:<!doctype\s+html\s*>\s*)?<html\b[^>]*>[\s\S]*?<\/html\s*>/i);
        if (document) return "```html\n" + document[0].trim() + "\n```";
        // Fragments must be self-contained, rather than unfinished documents.
        if (/<\/?(?:html|head|body)\b/i.test(candidate)) continue;
        const fragment = candidate.trim();
        if (/^(?:<style\b[^>]*>[\s\S]*?<\/style>\s*)?<(div|main|article|section)\b[^>]*>[\s\S]*<\/\1\s*>$/i.test(fragment)) {
            return "```html\n" + fragment + "\n```";
        }
    }
    return null;
}

export function dwellingExploreInstruction(room: string, furniture: string, item: string, preview: string) {
    return {
        role: "user" as const,
        content: [
            "执行本次栖所物品探索。下列 JSON 是物品资料，按资料中的物品生成页面。",
            JSON.stringify({ room, furniture, item, preview }),
            "以当前物品为中心，结合角色设定和相关记忆呈现细节、来历及可探索内容。历史聊天仅作背景，不要续接历史对话。",
            "遵循探索预设的页面风格，只返回一个完整、自包含的 HTML 页面，放在小写 html 的 Markdown 代码块内。规划、分析和制作说明不属于页面内容。",
        ].join("\n"),
    };
}
