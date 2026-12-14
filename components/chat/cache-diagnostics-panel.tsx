"use client";

import { HistoryPauseNotice } from "./history-pause-notice";
import { useEffect, useState } from "react";
import { cacheDiagnosticsEvent, clearCacheDiagnostics, getCacheDiagnostics, getOpusLedger, clearOpusLedger, setCacheDiagnostics } from "@/lib/cache-diagnostics";

export function CacheDiagnosticsPanel() {
    const ledger = getOpusLedger();
    const [state, setState] = useState(getCacheDiagnostics);
    useEffect(() => {
        const refresh = () => setState(getCacheDiagnostics());
        window.addEventListener(cacheDiagnosticsEvent, refresh);
        refresh();
        return () => window.removeEventListener(cacheDiagnosticsEvent, refresh);
    }, []);
    const download = () => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(state.snapshots, null, 2)], { type: "application/json" }));
        const link = document.createElement("a");
        link.href = url; link.download = "cache-diagnostics.json";
        link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    return <section className="p-4 space-y-3" aria-label="缓存诊断">
        <HistoryPauseNotice />
        {ledger.length > 0 && <section className="space-y-2 text-sm">
            <div className="flex justify-between"><strong>Opus 5.5 · 本页费用</strong><button type="button" onClick={clearOpusLedger}>清除统计</button></div>
            <p className="ts-12">最近 50 次请求，按生成轮次合并。刷新后清空。估算采用标准价，接口费用请在 OpenRouter Logs 核对。</p>
            {ledger.map(({round,entries,total})=><details key={round} className="ts-12">
                <summary>{new Date(entries[0].time).toLocaleTimeString()} · {entries.length} 次请求 · {total==null?"费用不完整":"$"+total.toFixed(7)}
                    {entries.some(e => e.status.includes("已暂停")) && <span className="ui-status-tag ml-2" data-variant="warning">当轮 B 已暂停</span>}
                </summary>
                {entries.map(e=><div key={e.id} className="py-2 border-b border-current/10 break-all">
                    <p>{e.provider??"未知上游"} · {e.model??"模型未知"} · {e.status}</p>
                    <p>{e.generation??"无请求编号"} · {e.outcome==="complete"?"已完成":"不完整 · "+e.outcome}</p>
                    <p>输入 {e.input??"?"} · 普通 {e.normal??"?"} · 写入 {e.write??"?"} · 读取 {e.read??"?"} {e.input && e.read!=null ? "("+ (100*e.read/e.input).toFixed(1)+"%)":""}</p>
                    <p>输出 {e.output??"?"} · 其中思考 {e.thinking??"?"}</p>
                    <p>估算 {e.estimate==null?"未知":"$"+e.estimate.toFixed(7)} · 接口 {e.cost==null?"未知":"$"+e.cost.toFixed(7)}</p>
                </div>)}
            </details>)}
        </section>}
        <label className="flex items-center gap-2">
            <input type="checkbox" checked={state.enabled} onChange={event => setCacheDiagnostics(event.target.checked)} />
            <span>缓存诊断（临时）</span>
        </label>
        <p className="ts-12">开启后回到聊天连续发送两轮，再来查看首处变化。只在当前页面内存保留最近最多 8 次请求，关闭或刷新即清除。字符数不是缓存 token 数，也不代表服务端命中率。</p>
        {state.enabled && <>
            <p className="ts-12">导出包含完整聊天和预设，请仅分享给可信的人；不包含请求头和地址中的密钥。捕获的是浏览器发出的请求，服务端仍可能转换参数。</p>
            <div className="flex gap-4">
                <button type="button" disabled={!state.snapshots.length} onClick={download}>导出请求与缓存统计</button>
                <button type="button" onClick={clearCacheDiagnostics}>清除样本</button>
            </div>
            {!state.snapshots.length && <p>等待开启后的聊天请求。</p>}
            {[...state.snapshots].reverse().map(item => <details key={item.id} className="ts-12">
                <summary>{new Date(item.time).toLocaleTimeString()} · {String(item.body.model || "模型")} · 查看差异</summary>
                <p className="whitespace-pre-wrap break-words">{item.summary}</p>
                <p>发送：{new Date(item.time).toLocaleTimeString()}；{item.response
                    ? <>完成：{new Date(item.response.completedAt).toLocaleTimeString()}，耗时 {(item.response.elapsedMs / 1000).toFixed(1)} 秒。{item.response.outcome === "complete" ? "已完成" : "响应未正常完成或诊断不完整"}。{item.response.cacheReported
                        ? <>缓存读取：{item.response.cachedTokens} tokens{item.response.inputTokens ? ` / 输入 ${item.response.inputTokens}（${((item.response.cachedTokens || 0) / item.response.inputTokens * 100).toFixed(1)}%）` : ""}</>
                        : "未返回缓存读取字段（不等于明确为零）"}</>
                    : "等待响应结束"}</p>
            </details>)}
        </>}
    </section>;
}
