import type { DebugInfo } from "@/lib/api-log-store";

export function ApiLogEntry({ log }: { log: DebugInfo }) {
    return (
        <div className="api-log-panel">
            <div className="font-bold px-1 pt-3 pb-2 text-[var(--c-warning)]">
                Prompt ({log.messages.length} 条消息)
            </div>
            {log.messages.map((m, i) => (
                <div key={i} className="api-log-entry" data-role={m.role}>
                    <div className="flex items-center gap-[6px] mb-1 flex-wrap">
                        <span className="font-bold text-[var(--log-role-color)]">
                            [{i}] {m.role}
                        </span>
                        {m.marker && (
                            <span className="api-log-marker">
                                {m.marker}
                            </span>
                        )}
                    </div>
                    <div className="whitespace-pre-wrap break-all leading-[1.4]">
                        {m.content}
                    </div>
                </div>
            ))}
            {log.reasoning && (
                <>
                    <div className="font-bold px-1 pt-3 pb-2 text-[var(--c-warning)]">
                        思维链（Reasoning）
                    </div>
                    <div className="api-log-reasoning whitespace-pre-wrap break-all leading-[1.4]">
                        {log.reasoning}
                    </div>
                </>
            )}
            {log.streamEnd && <div className="mt-3">{log.streamEnd.requestId && <span>请求编号 {log.streamEnd.requestId} · </span>}流式结束原因 {log.streamEnd.finishReason ?? "未收到"} · [DONE] {log.streamEnd.doneMarker ? "已收到" : "未收到"} · 请求输出上限 {log.streamEnd.requestedMaxTokens ?? "未发送"} · 耗时 {(log.streamEnd.elapsedMs / 1000).toFixed(1)} 秒</div>}
            <div className="font-bold mt-3 mb-[6px] text-[var(--c-danger)]">AI 原始回复</div>
            <div className="api-log-response whitespace-pre-wrap break-all leading-[1.4]">
                {log.rawResponse}
            </div>
        </div>
    );
}
