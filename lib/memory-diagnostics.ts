import type { MemoryEntry } from "./memory-types";

export type MemorySelection = {
    method: "read_error" | "selection_error" | "empty" | "no_context" | "all" | "vector" | "recent" | "core";
    fallback?: "disabled" | "unconfigured" | "no_query" | "no_vectors";
    total?: number;
    candidates?: number;
    budget: number;
    used?: number;
    selected: number;
    scores?: number[];
};

export type SelectionDraft = MemorySelection & { excerpts: string[]; alternatives: string[]; blocks: Set<string> };
type MemoryRecord = MemorySelection & { injection: "absent" | "included" | "unknown" };
export type RequestMemory = { long: MemoryRecord; core: MemoryRecord };
type Excerpts = Pick<SelectionDraft, "excerpts" | "alternatives">;
const recent = new Map<string, { long: Excerpts; core: Excerpts }>();
export const getMemoryExcerpts = (requestId: string) => recent.get(requestId);

export function memorySelection(budget: number): SelectionDraft {
    return { budget, selected: 0, method: "read_error", excerpts: [], alternatives: [], blocks: new Set() };
}

export function excerpt(entry: MemoryEntry) {
    return entry.content.slice(0, 42).trim() + (entry.content.length > 42 ? "…" : "");
}

// Only inspect provider text fields, never tool arguments, history metadata or log copies.
function submittedTexts(body: Record<string, unknown>) {
    const texts: string[] = [];
    function collect(value: unknown) {
        if (typeof value === "string") texts.push(value);
        else if (Array.isArray(value)) {
            for (const part of value) if (typeof part?.text === "string") texts.push(part.text);
        }
    }
    collect(body.system);
    collect((body.systemInstruction as { parts?: unknown } | undefined)?.parts);
    const messages = body.messages ?? body.contents;
    if (Array.isArray(messages)) for (const message of messages) {
        if (message?.role === "system" || message?.role === "developer")
            collect(message.content ?? message.parts);
    }
    return texts;
}

export function memoryCapture(long: SelectionDraft, core: SelectionDraft) {
    return (id: string, body: Record<string, unknown>, submitted: boolean): RequestMemory => {
        const texts = submitted ? submittedTexts(body) : [];
        function record(draft: SelectionDraft): MemoryRecord {
            const { blocks, method, fallback, total, candidates, budget, used, selected, scores } = draft;
            const selection = { method, fallback, total, candidates, budget, used, selected, scores };
            const matched = Array.from(blocks).some(block => texts.some(text => text.includes(block)));
            return { ...selection, injection: !blocks.size ? "absent" : matched ? "included" : "unknown" };
        }
        const snippets = ({ excerpts, alternatives }: SelectionDraft) => ({ excerpts, alternatives });
        recent.set(id, { long: snippets(long), core: snippets(core) });
        if (recent.size > 30) recent.delete(recent.keys().next().value!);
        return { long: record(long), core: record(core) };
    };
}
