import type { ApiConfig } from "./settings-types";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export type ProactiveKind = "followup" | "idle_wake";
export type ProactivePolicy = { mode: "inherit" | "off" | "independent"; apiId?: string };
const prefix = "float.proactive-api.v1.";
registerKvMigration(prefix + "followup");
registerKvMigration(prefix + "idle_wake");

export function loadProactivePolicy(kind: ProactiveKind): ProactivePolicy {
    try {
        const saved = JSON.parse(kvGet(prefix + kind) || "null");
        if (saved?.mode === "inherit" || saved?.mode === "off" || saved?.mode === "independent") return saved;
    } catch { /* use the per-trigger default */ }
    return { mode: kind === "followup" ? "inherit" : "off" };
}
export function saveProactivePolicy(kind: ProactiveKind, policy: ProactivePolicy) {
    kvSet(prefix + kind, JSON.stringify(policy));
}

// Both foreground and scheduled push snapshots resolve their model here.
// No API keys or full configuration copies are persisted in these preferences.
export function proactiveApi(base: ApiConfig | undefined, configs: ApiConfig[], tags?: string[], onMode?: (mode: ProactivePolicy["mode"]) => void) {
    const kind = tags?.includes("idle_wake") ? "idle_wake" : tags?.includes("followup") ? "followup" : undefined;
    if (!kind) return base;
    const policy = loadProactivePolicy(kind);
    onMode?.(policy.mode);
    if (policy.mode === "inherit") return base;
    const selected = policy.mode === "independent" ? configs.find(c => c.id === policy.apiId) : base;
    if (!selected) return undefined;
    return { ...selected, opusTTL: "off" as const, historyDraft: undefined, opusRound: undefined };
}
