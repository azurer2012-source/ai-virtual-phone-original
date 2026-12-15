"use client";

import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { pausedWindows, pauseEvent, resumeHistory } from "@/lib/history-window";

export function HistoryPauseNotice({ settings = false }: { settings?: boolean }) {
    const [paused, setPaused] = useState(() => new Map<string, "validation" | "rewrite">());
    const [error, setError] = useState(false);
    useEffect(() => {
        const refresh = () => setPaused(pausedWindows());
        const storage = (event: StorageEvent) => {
            if (!event.key || event.key.startsWith("float.history.")) refresh();
        };
        refresh();
        window.addEventListener(pauseEvent, refresh);
        window.addEventListener("storage", storage);
        return () => {
            window.removeEventListener(pauseEvent, refresh);
            window.removeEventListener("storage", storage);
        };
    }, []);
    if (!paused.size) return null;
    const reasons = new Set(paused.values());
    return <aside role="status" className={settings ? "mx-6 mb-4 rounded-xl p-3" : "rounded-xl p-3"} style={{
        border: "1px solid color-mix(in srgb, var(--c-warning) 65%, transparent)",
        background: "color-mix(in srgb, var(--c-warning) 10%, transparent)",
        color: "var(--c-text-title)",
    }}>
        <strong className="flex items-center gap-2 ts-14">
            <AlertTriangle size={18} style={{ color: "var(--c-warning)", flexShrink: 0 }} />
            历史缓存 B 已暂停（{paused.size} 个缓存区间）
        </strong>
        <div className="mt-2 space-y-1 ts-12 leading-relaxed">
            {reasons.has("validation") && <p>连续两轮无法确认历史内容一致，已停止复用这些历史。</p>}
            {reasons.has("rewrite") && <p>连续两轮出现大额缓存写入，已暂停以避免重复付费。</p>}
            <p>聊天可继续，固定缓存 A 不受影响。暂停区间的历史按普通输入计费。</p>
            {settings ? <>
                <p>恢复会清除本浏览器中全部暂停标记，不删除聊天。下次重建缓存 B可能产生写入费。</p>
                <button type="button" className="ui-btn ui-btn-outline w-full min-h-11" onClick={() => {
                    try { resumeHistory() } catch { setError(true) }
                }}>恢复全部暂停的历史缓存</button>
                {error && <p>无法恢复，请检查浏览器的存储权限。</p>}
            </> : <p className="font-semibold">恢复路径：记忆设置 → 缓存与写入 → 恢复全部暂停的历史缓存</p>}
        </div>
    </aside>;
}
