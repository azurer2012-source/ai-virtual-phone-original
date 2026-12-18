type ReplyFailureDetails = {
    httpStatus?: number;
    timedOut?: boolean;
};

export class ChatEngineError extends Error {
    constructor(message: string, readonly details?: ReplyFailureDetails) {
        super(message);
        this.name = "ChatEngineError";
    }
}

export function formatOfflineReplyFailure(error: unknown, isRetry = false) {
    const details = error instanceof ChatEngineError ? error.details : undefined;
    const status = details?.httpStatus;
    let reason = "未收到可用回复";
    if (status === 429) reason = "请求过于频繁";
    else if (status === 408 || details?.timedOut) reason = "等待回复超时";
    else if (status !== undefined && status >= 500 && status <= 599) reason = "服务暂不可用";
    else if (status !== undefined && status >= 400 && status <= 499) reason = "请求被拒";
    const code = status !== undefined ? `（HTTP ${status}）` : "";
    return `${isRetry ? "线下重试失败" : "线下生成失败"} · ${reason}${code}，输入已保留。`;
}
