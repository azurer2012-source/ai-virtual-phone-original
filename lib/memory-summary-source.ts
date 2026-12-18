import { chatDb } from "./chat-db";
import { hydrateChatStorage } from "./chat-storage";
import { kvReadPersisted } from "./kv-db";
import { parseChatOfflineTurns, loadChatOfflineProjectionEntries, type ChatOfflineTurn } from "./chat-offline-storage";
import { loadNativeTimeline } from "./short-term-assembler";

/** Only the summarizer consumes this fresh snapshot; chat/A/B/editor caches remain untouched. */
export async function loadFreshSummaryTimeline(characterId: string) {
    await hydrateChatStorage();
    const sessions = (await chatDb.sessions.toArray()).filter(s => s.isGroup ? s.participantIds?.includes(characterId) : s.contactId === characterId);
    const messages = sessions.length ? await chatDb.messages.where("sessionId").anyOf(sessions.map(s => s.id)).toArray() : [];
    const turnsBySession: Record<string, ChatOfflineTurn[]> = {};
    for (const session of sessions) turnsBySession[session.id] = parseChatOfflineTurns(await kvReadPersisted("ai_phone_chat_offline_turns:" + session.id));
    const offlineEntries = loadChatOfflineProjectionEntries(characterId, { sessions, turnsBySession });
    return loadNativeTimeline(characterId, { forSummarization: true, chatSnapshot: { sessions, messages, offlineEntries } });
}
