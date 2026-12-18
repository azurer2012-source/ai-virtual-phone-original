// Exercise the production scheduler and save path with synthetic storage and model output.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const rows = [];
const schedules = new Map();
const conversations = new Map();
const requests = [];
const sessions = ["follow", "idle", "cancel", "cancel-rejected", "fail", "empty"].map(id => ({ id, contactId: id, alias: id }));
const sentAt = Date.now() - 600_000;
for (const { id } of sessions) conversations.set(id, [
    { id: `${id}-user`, sessionId: id, role: "user", content: "synthetic-private-input", createdAt: new Date(sentAt).toISOString() },
    { id: `${id}-assistant`, sessionId: id, role: "assistant", content: "synthetic-private-previous", createdAt: new Date(sentAt + 50).toISOString() },
]);
global.window = new EventTarget();

let sequence = 0;
let cancellation;
let rejectCancelledRequest;
const imports = {
    "./chat-storage": {
        loadChatSessions: () => sessions,
        loadChatMessages: id => conversations.get(id),
        getLatestCharacterStateValues: () => [],
        createResponseBatchId: () => "batch-" + ++sequence,
        loadAllFollowUpSchedules: () => [...schedules.values()],
        saveFollowUpSchedule: schedule => schedules.set(schedule.sessionId, schedule),
        clearFollowUpSchedule: id => schedules.delete(id),
        pushChatMessage: draft => {
            const message = { ...draft, id: "output-" + ++sequence };
            conversations.get(draft.sessionId).push(message);
            return message;
        },
    },
    "./chat-diagnostic-trace": {
        startChatDiagnostic(id, sessionId, mode, inputIds, _retryId, { proactive }) {
            const row = { id, sessionId, mode, inputIds, proactive, outputIds: [], failureMessageIds: [], steps: [] };
            rows.push(row);
            return {
                id,
                setProactiveApiMode: mode => row.proactive.apiMode = mode,
                startStep: kind => row.steps.push(kind),
                linkOutput: messageId => row.outputIds.push(messageId),
                linkFailure: messageId => row.failureMessageIds.push(messageId),
                finish: outcome => row.outcome = outcome,
            };
        },
    },
    "./chat-engine": {
        generateChatCompletion: async (session, _messages, options, callbacks) => {
            requests.push({ sessionId: session.id, tags: options.appTags });
            options.trace.setProactiveApiMode(options.appTags.includes("idle_wake") ? "independent" : "inherit");
            options.trace.startStep("request");
            if (session.id === "cancel") await new Promise(resolve => { cancellation = resolve; });
            if (session.id === "cancel-rejected") await new Promise((_, reject) => { rejectCancelledRequest = reject; });
            if (session.id === "fail") throw new Error("synthetic-private-upstream-error");
            if (session.id !== "empty") await callbacks.onTextPart("synthetic-private-reply");
            return {};
        },
        flattenCompletionResult: () => "",
    },
    "./settings-storage": { loadFollowUpConfig: () => ({ anxietyFieldName: "anxiety", anxietyThreshold: 50, anxietyMaxDelay: 60, anxietyMinDelay: 1 }) },
    "./push-bailout-client": {
        startBailoutHeartbeat: () => () => {},
        armFollowUpBailout: () => {},
        cancelFollowUpBailout: () => {},
        armIdleReconnectBailout: () => {},
        cancelBailoutPrefix: () => {},
    },
    "./idle-reconnect-storage": {
        markIdleReconnectFired: () => {},
        loadIdleReconnectRules: () => [],
        suppressIdleReconnectUntil: () => undefined,
    },
    "./rich-message-parser": { parseAIResponse: text => ({ parts: [{ content: text }], stateValues: [], freshStateValues: [] }) },
    "./character-storage": { loadCharacters: () => [] },
    "./generated-image-retry": { isPendingChatGeneratedImageMessage: () => false },
    "./bg-timer": { bgSetTimeout: fn => fn() },
    "./chat-notification-events": { dispatchChatMessageNotice: () => {} },
    "./browser-notification": { sendBrowserNotification: () => {} },
};
const source = fs.readFileSync("lib/follow-up-service.ts", "utf8") + "\nexport { fireFollowUp, fireIdleReconnect };";
const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const diagnosticModule = ts.transpileModule(fs.readFileSync("lib/proactive-diagnostics.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
imports["./proactive-diagnostics"] = {};
new Function("exports", "require", diagnosticModule)(imports["./proactive-diagnostics"], name => imports[name] ?? {});
const service = {};
new Function("exports", "require", compiled)(service, name => imports[name] ?? {});

(async () => {
    service.scheduleFollowUp("follow", 0, [{ name: "anxiety", value: 95 }]);
    assert.equal(schedules.get("follow").diagnosticAnchorMessageId, "follow-assistant");
    const rules = id => ({ id: id + "-rule", sessionId: id, characterId: id, intervalMinutes: 8 });
    await Promise.all([service.fireFollowUp(schedules.get("follow")), service.fireIdleReconnect(rules("idle"), sentAt, "idle-user")]);
    assert.deepEqual(requests.map(item => item.tags.at(-1)), ["followup", "idle_wake"]);
    const [follow, idle] = rows;
    assert.equal(follow.proactive.kind, "followup");
    assert.equal(idle.proactive.kind, "idle_wake");
    assert.equal(follow.proactive.followUpNumber, 1);
    assert.equal(idle.proactive.apiMode, "independent");
    assert.deepEqual(follow.inputIds, ["follow-assistant"]);
    assert.deepEqual(idle.inputIds, ["idle-user"]);
    for (const row of [follow, idle]) {
        assert.equal(row.outcome, "complete");
        assert.deepEqual(row.steps, ["request"]);
        assert.equal(row.outputIds.length, 1);
        assert(conversations.get(row.sessionId).some(message => message.id === row.outputIds[0]));
    }
    const pending = service.fireFollowUp({ sessionId: "cancel", fireAt: Date.now(), count: 0 });
    service.cancelBackgroundGeneration("cancel");
    cancellation();
    await pending;
    assert.equal(rows.at(-1).outcome, "cancelled");
    assert.deepEqual(rows.at(-1).outputIds, []);
    const settled = [];
    window.addEventListener("followup-fired", event => settled.push(event.detail.sessionId));
    const rejected = service.fireFollowUp({ sessionId: "cancel-rejected", fireAt: Date.now(), count: 0 });
    service.cancelBackgroundGeneration("cancel-rejected");
    rejectCancelledRequest(Object.assign(new Error("synthetic-private HTTP 503"), { status: 503 }));
    await rejected;
    assert.equal(rows.at(-1).outcome, "cancelled");
    assert.deepEqual(rows.at(-1).outputIds, []);
    assert.deepEqual(rows.at(-1).failureMessageIds, []);
    assert.equal(conversations.get("cancel-rejected").length, 2);
    assert(settled.includes("cancel-rejected"), "late rejection must still clear the UI's generating state");
    const originalError = console.error;
    console.error = () => {};
    try { await service.fireIdleReconnect(rules("fail"), sentAt, "fail-user"); }
    finally { console.error = originalError; }
    assert.equal(rows.at(-1).outcome, "failed");
    assert.deepEqual(rows.at(-1).outputIds, []);
    console.error = () => {};
    try {
        await service.fireFollowUp({ sessionId: "fail", fireAt: Date.now(), count: 0, diagnosticAnchorMessageId: "fail-assistant" });
    } finally { console.error = originalError; }
    const failedFollowUp = rows.at(-1);
    assert.equal(failedFollowUp.outcome, "failed");
    assert.deepEqual(failedFollowUp.outputIds, []);
    assert.equal(failedFollowUp.failureMessageIds.length, 1);
    assert(conversations.get("fail").some(message => message.role === "system" && message.id === failedFollowUp.failureMessageIds[0]));
    await service.fireIdleReconnect(rules("empty"), sentAt, "empty-user");
    assert.equal(rows.at(-1).outcome, "no_output");
    assert.doesNotMatch(JSON.stringify(rows), /synthetic-private/);
    console.log("PASS · proactive triggers, anchor and output linkage, cancellation, failure, empty output, privacy");
})().catch(error => { console.error(error); process.exitCode = 1; });
