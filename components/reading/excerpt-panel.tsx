"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, X } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import { hydrateChatStorage, loadSharedExcerpts } from "@/lib/chat-storage";
import { kvGet, kvSet } from "@/lib/kv-db";
import { detectExcerpt, formatExcerpt, parseExcerpt, type Excerpt } from "@/lib/reading-excerpt";

type Entry = { id: string; date: string; who: string; data: Excerpt; local?: boolean; annotation?: string };
const key = "reading.private-excerpts.v1";
function privateEntries(): Entry[] {
    const items = JSON.parse(kvGet(key) || "[]");
    if (!Array.isArray(items)) throw new Error("书摘记录损坏，已停止写入");
    return items;
}

function highlight(text: string | undefined, term: string) {
    if (!text || !term || !text.includes(term)) return text;
    return text.split(term).map((part, i) => <span key={i}>
        {i > 0 && <mark className="rounded-sm bg-amber-200 text-stone-950">{term}</mark>}{part}
    </span>);
}

export function ExcerptCard({ data, term = "" }: { data: Excerpt; term?: string }) {
    return <div className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
        <div className="flex items-center gap-2 text-xs opacity-75"><BookOpen size={15}/> {data.source || "书摘"}</div>
        <blockquote className="my-3 border-l-2 border-current pl-3 font-serif leading-relaxed">{highlight(data.quote, term)}</blockquote>
        <div className="text-xs opacity-80">{data.title && <>《{highlight(data.title, term)}》</>} {highlight(data.author, term)} {highlight(data.chapter, term)}</div>
        {data.note && <p className="mt-3 border-t border-current/20 pt-2">{highlight(data.note, term)}</p>}
    </div>;
}

type Props = {
    initial?: Excerpt;
    close: () => void;
    characterId?: string;
    send?: (text: string, reply: boolean) => Promise<boolean>;
};

export function ExcerptPanel({ initial, close, characterId, send }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [list, setList] = useState<Entry[]>([]);
    const [search, setSearch] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [archive, setArchive] = useState(!send);
    const [data, setData] = useState<Excerpt>(initial ?? { title: "", chapter: "", quote: "", author: "", note: "" });
    const [undo, setUndo] = useState<Excerpt | null>(null);
    const [editing, setEditing] = useState(false);
    function changeQuote(quote: string, pasted: boolean) {
        const found = pasted || quote.length > data.quote.length + 1 || quote.includes("\n") && !data.quote.includes("\n")
            ? detectExcerpt(quote) : null;
        if (found) {
            setUndo({ ...data, quote });
            setData({ ...data, ...found });
            setEditing(false);
        } else {
            setUndo(null);
            setData({ ...data, quote });
        }
        setError("");
    }
    useEffect(() => {
        const el = dialog.current!;
        el.showModal();
        // A modal dialog uses the browser viewport, even inside the simulated phone.
        const phone = el.closest('[data-ui="phone-screen"]') || el.closest(".reading-app-surface");
        const viewport = window.visualViewport;
        const fit = () => {
            const rect = phone?.getBoundingClientRect();
            const x = viewport?.offsetLeft ?? 0, y = viewport?.offsetTop ?? 0;
            const right = x + (viewport?.width || window.innerWidth);
            const bottom = y + (viewport?.height || window.innerHeight);
            const left = Math.max(x, rect?.left ?? x), top = Math.max(y, rect?.top ?? y);
            const width = Math.min(right, rect?.right ?? right) - left;
            const height = Math.min(bottom, rect?.bottom ?? bottom) - top;
            if (width <= 0 || height <= 0) return;
            Object.assign(el.style, {
                inset: "auto", margin: "0", position: "fixed", boxSizing: "border-box",
                left: (left + width / 2) + "px", top: (top + height / 2) + "px",
                transform: "translate(-50%, -50%)",
                width: Math.max(1, width - 24) + "px",
                maxHeight: Math.floor(height * 0.88) + "px",
                padding: width < 360 || height < 380 ? "12px" : "20px",
            });
        };
        fit();
        const observer = phone && window.ResizeObserver ? new window.ResizeObserver(fit) : null;
        if (phone) observer?.observe(phone);
        window.addEventListener("resize", fit);
        viewport?.addEventListener("resize", fit);
        viewport?.addEventListener("scroll", fit);
        return () => {
            observer?.disconnect();
            window.removeEventListener("resize", fit);
            viewport?.removeEventListener("resize", fit);
            viewport?.removeEventListener("scroll", fit);
            el.close();
        };
    }, []);
    useEffect(() => {
        if (!archive) return;
        let active = true;
        hydrateChatStorage().then(() => {
            if (!active) return;
            const names = new Map(loadCharacters().map(c => [c.id, c.name]));
            const items = privateEntries().map(item => ({ ...item, local: true })) as Entry[];
            for (const {contactId, ...item} of loadSharedExcerpts()) {
                items.push({ ...item, who: names.get(contactId) || "历史对话" });
            }
            setList(items.sort((a,b) => b.date.localeCompare(a.date)));
        }).catch(() => setError("无法读取书摘，请稍后重试"));
        return () => { active = false; };
    }, [archive]);

    async function submit(action: "save" | "send" | "reply" | "annotate") {
        if (busy) return;
        setError("");
        try {
            if (data.quote.trim().length > 4000) throw new Error("原文超过 4000 字，请缩短后发送");
            const text = formatExcerpt(data);
            if (action === "send" || action === "reply") {
                setBusy(true);
                if (await send?.(text, action === "reply")) close();
                else setError("没有发送。请检查引用、回复状态或聊天插件。");
                return;
            }
            const entry: Entry = { id: crypto.randomUUID(), date: new Date().toISOString(),
                who: "仅收藏", data: parseExcerpt(text)! };
            if (action === "annotate" && characterId) {
                setBusy(true);
                const { generateAnnotationBatch } = await import("@/lib/reading-engine");
                const notes = await generateAnnotationBatch({
                    id: entry.id, title: entry.data.title || "未注明书名", format: "txt", totalChapters: 1, createdAt: entry.date
                }, entry.data.chapter || "分享书摘", [{
                    chapterIndex: 0, paragraphIndex: 0, text
                }], [], characterId);
                if (!notes.length) throw new Error("本次没有生成批注，可选择仅收藏");
                entry.who = notes[0].characterName + " 的批注";
                entry.annotation = notes.map(n => n.content).join("\n");
            }
            kvSet(key, JSON.stringify([entry, ...privateEntries()]));
            setArchive(true);
        } catch (e) {
            setError(e instanceof Error ? e.message : "保存失败");
        } finally { setBusy(false); }
    }

    const term = search.trim();
    const results = term ? list.filter(({who, data, annotation}) =>
        [who, data.title, data.author, data.chapter, data.quote, data.note, annotation]
            .some(value => value?.includes(term))) : list;

    return <dialog ref={dialog} onCancel={e => { e.preventDefault(); if (!busy) close(); }}
        className="m-auto max-h-[85dvh] w-[92%] max-w-md overflow-y-auto overscroll-contain [overflow-wrap:anywhere] rounded-3xl bg-white p-5 text-sm text-stone-800 shadow-xl backdrop:bg-black/40">
        <header className="mb-4 flex items-center justify-between">
            <strong className="text-lg">{archive ? "我的书摘" : "分享书摘"}</strong>
            <button disabled={busy} onClick={close} aria-label="关闭"><X size={21}/></button>
        </header>
        {archive ? <>
            <input type="search" aria-label="搜索书摘" className="mb-3 w-full min-w-0 rounded-xl bg-stone-100 p-3 text-base" placeholder="搜索书名、角色、摘录或批注" value={search} onChange={e => setSearch(e.target.value)}/>
            <p className="mb-3 text-xs text-stone-500">在角色私聊的「＋」里添加书摘。分享记录随原消息删除。</p>
            {list.length === 0 && <p>还没有书摘</p>}
            {list.length > 0 && !results.length && <p role="status">没有找到相关书摘</p>}
            {results.map(item =>
                <article key={item.id} className="mb-3 rounded-xl bg-stone-50 p-4">
                    <div className="mb-3 text-xs text-stone-500">{highlight(item.who, term)} · {new Date(item.date).toLocaleString()}</div>
                    <ExcerptCard data={item.data} term={term}/>
                    {item.annotation && <p className="mt-3 whitespace-pre-wrap text-teal-800">{highlight(item.annotation, term)}</p>}
                    {item.local &&
                        <button className="mt-3 text-xs" onClick={() => {
                            if (!window.confirm("删除这条本地书摘？")) return;
                            kvSet(key, JSON.stringify(privateEntries().filter(i => i.id !== item.id)));
                            setList(list.filter(i => i.id !== item.id));
                        }}>删除</button>}
                </article>)}
        </> : <fieldset disabled={busy} className="space-y-3">
            <label className="block">划线原文
                <textarea autoFocus rows={6} className="mt-1 block w-full rounded-xl bg-stone-100 p-3 text-base"
                    placeholder="直接粘贴，带书名和版权尾注也可以" value={data.quote}
                    onChange={e => changeQuote(e.target.value, (e.nativeEvent as InputEvent).inputType === "insertFromPaste")}/>
            </label>
            <button type="button" className="w-full text-left text-teal-800" onClick={() => setEditing(!editing)}>
                {data.title ? <>《{data.title}》 {data.author} {data.chapter} · {editing ? "收起" : "修改"}</> : "＋ 补充书名、作者或章节（选填）"}
            </button>
            {undo && <div className="text-xs text-stone-500">已提取书目信息
                <button type="button" className="ml-3 underline" onClick={() => {
                    setData({ ...undo, note: data.note }); setUndo(null);
                }}>恢复原文</button>
            </div>}
            {editing && (["title","author","chapter"] as const).map(field =>
                <label key={field} className="block">{({title:"书名",author:"作者",chapter:"章节"})[field]}
                    <input className="mt-1 block w-full rounded-xl bg-stone-100 p-2 text-base"
                        value={data[field] || ""} onChange={e => setData({...data, [field]: e.target.value})}/>
                </label>)}
            <label className="block">你的附言（选填）
                <textarea rows={2} className="mt-1 block w-full rounded-xl bg-stone-100 p-2 text-base"
                    value={data.note} maxLength={800} onChange={e => setData({...data, note: e.target.value})}/>
            </label>
            <details className="text-xs"><summary>查看将传给角色的书摘内容</summary>
                <pre className="whitespace-pre-wrap break-all py-2">{data.quote.trim() ? formatExcerpt(data) : "请粘贴摘录"}</pre>
                聊天沿用原有上下文和插件。批注使用共读预设，含附言。仅收藏不会发送。
            </details>
            <div className="grid grid-cols-2 gap-2 [&>button]:rounded-xl [&>button]:p-3">
                <button className="bg-stone-100" onClick={() => submit("save")}>仅收藏</button>
                <button className="bg-stone-100" onClick={() => submit("annotate")}>{busy ? "处理中…" : "请 TA 批注"}</button>
                <button className="bg-teal-50" onClick={() => submit("send")}>只发送</button>
                <button className="bg-teal-800 text-white" onClick={() => submit("reply")}>发送并回复</button>
            </div>
        </fieldset>}
        {error && <p role="alert" className="mt-3 text-red-700">{error}</p>}
    </dialog>;
}
