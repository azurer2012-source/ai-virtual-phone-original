export type PhotoTrace = (stage: string, status?: number) => void;
const key = "float.moment.photo.log.v1";
export const photoLogEvent = "moment-photo-log";
type Row = { id: string; time: number; manual: boolean; steps: string[] };
export function photoLogs(): Row[] {
    try {
        const value = JSON.parse(localStorage.getItem(key) || "[]");
        return Array.isArray(value) ? value.filter(r => r && Array.isArray(r.steps)).slice(-20) : [];
    } catch { return [] }
}
export function clearPhotoLogs() {
    try { localStorage.removeItem(key); window.dispatchEvent(new Event(photoLogEvent)) } catch {}
}
// Only internal stage labels, timings and numeric statuses. No prompts or response bodies.
export function startPhotoLog(manual: boolean): PhotoTrace {
    const row: Row = { id: crypto.randomUUID(), time: Date.now(), manual, steps: [] };
    return (stage, status) => {
        row.steps.push(((Date.now() - row.time) / 1000).toFixed(1) + "s " + stage +
            (Number.isInteger(status) ? " HTTP " + status : ""));
        try {
            const rows = photoLogs().filter(r => r.id !== row.id);
            localStorage.setItem(key, JSON.stringify([...rows, row].slice(-20)));
            window.dispatchEvent(new Event(photoLogEvent));
        } catch { /* diagnostics must never interrupt generation */ }
    };
}
