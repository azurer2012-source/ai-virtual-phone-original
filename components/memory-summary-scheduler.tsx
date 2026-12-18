"use client";
import { useEffect } from "react";
import { hydrateKvDb } from "@/lib/kv-db";
import { hydrateChatStorage, loadChatSessions, CHAT_MESSAGE_PUSHED_EVENT } from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import { loadMemoryConfig } from "@/lib/memory-storage";
import { inspectTimeSummary, maybeRunSummarization } from "@/lib/memory-summarizer";
import { MEMORY_SUMMARY_WAKE } from "@/lib/memory-summary-activity";

export function MemorySummaryScheduler() {
    useEffect(() => {
        let disposed = false, running = false;
        let debounce: ReturnType<typeof setTimeout> | undefined;
        const timers = new Map<string, ReturnType<typeof setTimeout>>();
        const pending = new Set<string>();
        const check = async (run = true) => {
            if (running || disposed) return;
            running = true;
            try {
                await hydrateKvDb(); await hydrateChatStorage();
                const config = loadMemoryConfig();
                if (!config.autoSummarizeEnabled) { pending.clear(); return; }
                for (const id of [...pending]) {
                    pending.delete(id);
                    if (disposed) break;
                    clearTimeout(timers.get(id)); timers.delete(id);
                    const char = loadCharacters().find(c => c.id === id);
                    if (!char) continue;
                    try {
                        if (config.summarizationMode !== "time") { if (run) await maybeRunSummarization(id, char.name); continue; }
                        let state = await inspectTimeSummary(id);
                        if (run && state.nextAt !== undefined && state.nextAt <= Date.now()) {
                            await maybeRunSummarization(id, char.name);
                            state = await inspectTimeSummary(id);
                        }
                        // 不对无材料或失败轮询；新材料和恢复前台会重新唤醒。
                        if (state.nextAt !== undefined && state.nextAt > Date.now()) {
                            timers.set(id, setTimeout(() => queue(id), Math.min(2147483647, state.nextAt - Date.now())));
                        }
                    } catch { /* 数据库不可用时不发起请求 */ }
                }
            } finally { running = false; if (pending.size && !disposed) debounce = setTimeout(() => void check(), 1500); }
        };
        const queue = (id?: string) => {
            if (disposed) return;
            if (id) pending.add(id); else loadCharacters().forEach(c => pending.add(c.id));
            clearTimeout(debounce); debounce = setTimeout(() => void check(), 1500);
        };
        let lastResume = 0;
        const resume = () => {
            if (document.visibilityState === "hidden" || Date.now() - lastResume < 30000) return;
            lastResume = Date.now(); queue();
        };
        const wake = (event: Event) => queue((event as CustomEvent).detail?.characterId);
        const pushed = (event: Event) => {
            const message = (event as CustomEvent).detail?.message;
            const session = loadChatSessions().find(s => s.id === message?.sessionId);
            if (!session) return;
            (session.isGroup ? session.participantIds || [] : [session.contactId]).forEach(id => id && queue(id));
        };
        const configChanged = () => {
            timers.forEach(clearTimeout); timers.clear(); pending.clear();
            clearTimeout(debounce);
            // 切换本身不执行总结，只安排尚未到期的检查。
            loadCharacters().forEach(c => pending.add(c.id));
            void check(false);
        };
        void hydrateKvDb().then(() => { if (!disposed) queue(); });
        window.addEventListener(MEMORY_SUMMARY_WAKE, wake);
        window.addEventListener(CHAT_MESSAGE_PUSHED_EVENT, pushed);
        window.addEventListener("memory-summary-config-changed", configChanged);
        window.addEventListener("focus", resume); window.addEventListener("pageshow", resume);
        document.addEventListener("visibilitychange", resume);
        return () => {
            disposed = true; clearTimeout(debounce); timers.forEach(clearTimeout);
            window.removeEventListener(MEMORY_SUMMARY_WAKE, wake);
            window.removeEventListener(CHAT_MESSAGE_PUSHED_EVENT, pushed);
            window.removeEventListener("memory-summary-config-changed", configChanged);
            window.removeEventListener("focus", resume); window.removeEventListener("pageshow", resume);
            document.removeEventListener("visibilitychange", resume);
        };
    }, []);
    return null;
}
