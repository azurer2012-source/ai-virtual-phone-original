// lib/llm-http.ts
// LLM 请求的统一 fetch 出口。所有走 buildProviderRequest 的调用点统一经它发请求：
//  - 普通 provider：浏览器直连（现状不变）；
//  - serverProxy 标记（OpenCode 网关）：改发本站 /api/llm-proxy，由服务端转发，
//    绕过 opencode.ai 未开放浏览器 CORS 的问题。

import { recordOpus, captureCacheRequest, captureCacheResponse, finishCacheRequest } from "./cache-diagnostics";
import type { LlmRequestPayload } from "./llm-provider-adapter";

export type FetchLlmPayloadOptions = {
    signal?: AbortSignal;
    diagnosticSessionId?: string;
};

export function fetchLlmPayload(
    payload: LlmRequestPayload,
    options: FetchLlmPayloadOptions = {},
): Promise<Response> {
    const bodyText = JSON.stringify(payload.body);
    let diagnosticId: string | undefined;
    try { diagnosticId = captureCacheRequest(payload, options.diagnosticSessionId); } catch { /* Diagnostics must never interrupt a request. */ }
    const ticket = payload.opusRound && payload.opusStatus ? { round: payload.opusRound, status: payload.opusStatus, continuation: payload.opusContinuation, time: Date.now(), id: crypto.randomUUID() } : undefined;
    const observe = (pending: Promise<Response>): Promise<Response> => pending.then(response => {
        if (diagnosticId || ticket) {
            try { void captureCacheResponse(diagnosticId || "", response.clone(), ticket).catch(() => undefined); } catch { /* No effect on delivery. */ }
        }
        return response;
    }, error => {
        if (ticket) recordOpus(ticket, options.signal?.aborted ? "aborted" : "network_error");
        if (diagnosticId) finishCacheRequest(diagnosticId, options.signal?.aborted ? "aborted" : "network_error");
        throw error;
    });
    if (payload.serverProxy) {
        return observe(fetch("/api/llm-proxy", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                url: payload.url,
                headers: payload.headers,
                body: bodyText,
            }),
            signal: options.signal,
        }));
    }
    return observe(fetch(payload.url, {
        method: "POST",
        headers: payload.headers,
        body: bodyText,
        signal: options.signal,
    }));
}
