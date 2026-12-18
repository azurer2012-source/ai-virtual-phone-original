import { generateImageAsset } from "./image-generation-service";
import { saveChatImageToIndexedDB } from "./chat-asset-storage";
import { startPhotoLog, type PhotoTrace } from "./moment-photo-log";
import { loadMomentPosts, updateMomentPost, persistMomentPhoto } from "./moments-storage";
import type { MomentPost } from "./moments-types";
import { imageFailureCategory, startImageDiagnostic } from "./image-diagnostics";

const active = new Set<string>();
// A storage failure can be retried without another POST while this page stays open.
type Saved = { description: string; reference: boolean; blob: Blob; prompt: string; asset?: string };
const recoverable = new Map<string, Saved>();
const notify = () => window.dispatchEvent(new CustomEvent("moments-updated"));

export async function runMomentPhoto(post: MomentPost, description: string, reference: boolean, manual: boolean, signal?: AbortSignal) {
    const id = post.id;
    const busy = "此帖已有配图任务，未重复提交。";
    const redraw = description.trim() !== (post.photoDescription ?? "").trim() || reference !== (post.photoUseReferenceImage === true);
    const diagnostic = startImageDiagnostic({ kind: "moment", sessionId: "", objectId: id }, manual, undefined, redraw);
    const skip = (stage: string, reason: string): never => {
        diagnostic.trace(stage);
        diagnostic.finish("skipped");
        throw new Error(reason);
    };
    if (active.has(id)) return skip("已有在途任务，未提交", busy);
    active.add(id);
    const run = async () => {
        const current = loadMomentPosts().find(p => p.id === id);
        if (!current || current.photoUrl !== post.photoUrl || (!manual && current.photoUrl))
            return skip("对象已变化，未提交", "帖子已删除或配图已更新，未提交。");
        const log = startPhotoLog(manual);
        let stage = "准备配图";
        const trace: PhotoTrace = (step, status) => { stage = step; log(step, status); diagnostic.trace(step, status); };
        trace(stage);
        if (manual) {
            updateMomentPost(id, { photoGenerationStatus: "pending", photoGenerationError: undefined });
            notify();
        }
        try {
            let saved = recoverable.get(id);
            if (saved && saved.description === description && saved.reference === reference) {
                trace("复用本页图片，不再生图");
            } else {
                const image = await generateImageAsset({
                    description, useReferenceImage: reference, signal, trace,
                    characterId: post.authorType === "character" ? post.authorId : undefined,
                });
                if (!image) throw new Error("未配置");
                trace("校验图片");
                if (!image.blob.size) throw new Error("图片为空");
                if (typeof createImageBitmap === "function") (await createImageBitmap(image.blob)).close();
                saved = { description, reference, blob: image.blob, prompt: image.prompt };
                if (recoverable.size >= 4) recoverable.delete(recoverable.keys().next().value!);
                recoverable.set(id, saved);
            }
            trace("保存图片");
            saved.asset ??= await saveChatImageToIndexedDB(saved.blob);
            trace("回填帖子");
            const updated = await persistMomentPhoto(id, {
                photoUrl: "asset://" + saved.asset, photoDescription: description,
                photoUseReferenceImage: reference, photoGenerationPrompt: saved.prompt,
                photoGenerationStatus: "generated", photoGenerationError: undefined,
            });
            recoverable.delete(id);
            trace("完成");
            diagnostic.finish("complete");
            notify();
            return updated;
        } catch (err) {
            const cause = imageFailureCategory(err, signal);
            log(cause);
            diagnostic.trace(cause);
            diagnostic.finish(signal?.aborted ? "cancelled" : "failed");
            const reason = stage + " · " + cause + "。请先核对扣费，再决定是否重试。";
            updateMomentPost(id, { photoGenerationStatus: "failed", photoGenerationError: reason });
            notify();
            throw new Error(reason);
        }
    };
    try {
        if (typeof navigator === "undefined" || !navigator.locks) return await run();
        return await navigator.locks.request("float-photo-" + id, { ifAvailable: true }, async lock => {
            if (!lock) return skip("已有在途任务，未提交", busy);
            return run();
        });
    } finally { active.delete(id) }
}
