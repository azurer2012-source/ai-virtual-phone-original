import { startChatDiagnostic, type ProactiveDiagnostic } from "./chat-diagnostic-trace";

export function startLocalProactiveDiagnostic(sessionId: string, anchorId: string | undefined,
    proactive: Omit<ProactiveDiagnostic, "delivery">,
) {
    try {
        return startChatDiagnostic(crypto.randomUUID(), sessionId, "online", anchorId ? [anchorId] : [], undefined, {
            proactive: { ...proactive, delivery: "local" },
        });
    } catch {
        return;
    }
}

export function proactiveKindFromTriggerKey(key: string | null): ProactiveDiagnostic["kind"] | undefined {
    if (key?.startsWith("followup:")) return "followup";
    if (key?.startsWith("idle:")) return "idle_wake";
}

export function startOutboxProactiveDiagnostic(entry: { id: string; triggerKey: string | null },
    sessionId: string, anchorId?: string, followUpNumber?: number, characterId?: string,
) {
    const kind = proactiveKindFromTriggerKey(entry.triggerKey);
    if (!kind || !/^[\w-]{1,128}$/.test(entry.id)) return;
    const id = `outbox:${entry.id}`;
    try {
        return startChatDiagnostic(id, sessionId, "online", anchorId ? [anchorId] : [], undefined, {
            proactive: { kind, delivery: "outbox", characterId, followUpNumber: kind === "followup"
                && followUpNumber !== undefined && Number.isSafeInteger(followUpNumber) && followUpNumber > 0 ? followUpNumber : undefined },
        });
    } catch {
        // Outbox delivery must still work when local diagnostics storage is unavailable.
        return;
    }
}
