"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Bookmark, UserRound } from "lucide-react";
import { kvGet, kvSet } from "@/lib/kv-db";
import "./photo-shelf.css";

const STORAGE_KEY = "diary_photo_styles_v2";
const styles = ["flax", "clover", "fern", "lavender", "wheat", "rose"] as const;
type Style = typeof styles[number];
type Card = {
  id: string;
  key?: string;
  name: string;
  avatar?: string | null;
  count: number;
  date?: string;
  status?: ReactNode;
  onOpen: () => void;
};

const columns: readonly (readonly Style[])[] = [
  ["flax", "fern", "wheat"],
  ["clover", "lavender", "rose"],
];
const clusters = new Set<Style>(["flax", "lavender", "wheat"]);

// Remember both sides independently. The two shelves can sort the same
// character into different columns, and new entries can change their order.
function assignStyles(keys: string[]) {
  const saved = new Map<string, Style>();
  try {
    const current = kvGet(STORAGE_KEY);
    for (const [key, style] of JSON.parse(current || kvGet("diary_photo_styles_v1") || "[]")) {
      if (typeof key !== "string" || !styles.includes(style)) continue;
      // A legacy preference belongs only to the side its plant fits.
      const side = columns[0].includes(style) ? 0 : 1;
      saved.set(current ? key : JSON.stringify([key, side]), style);
    }
  } catch { /* Ignore malformed decoration preferences. */ }

  const counts = new Map<Style, number>(styles.map(style => [style, 0]));
  keys.forEach((key, index) => {
    const style = saved.get(key);
    if (style && columns[index % 2].includes(style)) counts.set(style, counts.get(style)! + 1);
    else saved.delete(key);
  });
  let changed = false;
  keys.forEach((key, index) => {
    if (saved.has(key)) return;
    const column = columns[index % 2];
    const min = Math.min(...column.map(style => counts.get(style)!));
    const pool = column.filter(style => counts.get(style) === min);
    const neighbor = saved.get(keys[index ^ 1]);
    const contrast = neighbor ? pool.filter(style => clusters.has(style) !== clusters.has(neighbor)) : [];
    const choices = contrast.length ? contrast : pool;
    const style = choices[Math.floor(Math.random() * choices.length)];
    saved.set(key, style);
    counts.set(style, min + 1);
    changed = true;
  });
  if (changed) kvSet(STORAGE_KEY, JSON.stringify([...saved]));
  return saved;
}

export function PhotoShelf({ cards }: { cards: Card[] }) {
  const keys = cards.map((card, index) => JSON.stringify([card.id, index % 2]));
  const signature = JSON.stringify(keys);
  const [assigned, setAssigned] = useState(new Map<string, Style>());
  useEffect(() => { setAssigned(assignStyles(JSON.parse(signature))); }, [signature]);
  return (
    <div className="photo-shelf">
      {cards.map((card, index) => (
        <PhotoCard key={card.key ?? card.id} card={card} style={assigned.get(keys[index])} />
      ))}
    </div>
  );
}

function PhotoCard({ card, style }: { card: Card; style?: Style }) {
  const [failed, setFailed] = useState<string>();
  const Icon = card.date ? UserRound : Bookmark;
  return (
    <button type="button" className="shelf-print" data-plant={style} onClick={card.onOpen}>
      <span className="shelf-photo">
        {card.avatar && card.avatar !== failed
          ? <img src={card.avatar} alt="" loading="lazy" draggable={false} onError={() => setFailed(card.avatar ?? undefined)} />
          : <Icon size="32%" strokeWidth={1} aria-hidden="true" />}
      </span>
      <strong>{card.name}</strong>
      {card.status}
      <span className="shelf-caption">
        {card.date ? <><span>{card.count} 篇</span><time>{card.date}</time></> : <span>{card.count} 条收藏</span>}
      </span>
      <span aria-hidden="true" className="shelf-plant">
        {style && ["fern", "wheat", "lavender"].includes(style) && <span className="shelf-fastener" />}
      </span>
      {style === "flax" && <span aria-hidden="true" className="shelf-fastener" />}
    </button>
  );
}
