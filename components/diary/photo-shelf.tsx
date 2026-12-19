"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Bookmark, UserRound } from "lucide-react";
import { kvGet, kvSet } from "@/lib/kv-db";
import "./photo-shelf.css";

const STORAGE_KEY = "diary_photo_styles_v1";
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

// Pick from the least-used designs first. Preserve old assignments when
// adding a new entry reorders the shelf or a character appears in both apps.
function assignStyles(ids: string[]) {
  const saved = new Map<string, Style>();
  try {
    for (const [id, style] of JSON.parse(kvGet(STORAGE_KEY) || "[]")) {
      if (typeof id === "string" && styles.includes(style)) saved.set(id, style);
    }
  } catch { /* Ignore malformed decoration preferences. */ }
  const counts = new Map<Style, number>(styles.map(style => [style, 0]));
  for (const id of new Set(ids)) {
    const style = saved.get(id);
    if (style) counts.set(style, counts.get(style)! + 1);
  }
  const clusters = new Set<Style>(["flax", "lavender", "wheat"]);
  let changed = false;
  ids.forEach((id, index) => {
    if (saved.has(id)) return;
    const min = Math.min(...counts.values());
    const pool = styles.filter(style => counts.get(style) === min);
    const neighbor = saved.get(ids[index ^ 1]) ?? saved.get(ids[index - 2]);
    const contrast = neighbor ? pool.filter(style => clusters.has(style) !== clusters.has(neighbor)) : [];
    const choices = contrast.length ? contrast : pool;
    const style = choices[Math.floor(Math.random() * choices.length)];
    saved.set(id, style);
    counts.set(style, min + 1);
    changed = true;
  });
  if (changed) kvSet(STORAGE_KEY, JSON.stringify([...saved]));
  return saved;
}

export function PhotoShelf({ cards }: { cards: Card[] }) {
  const ids = JSON.stringify(cards.map(card => card.id));
  const [assigned, setAssigned] = useState(new Map<string, Style>());
  useEffect(() => { setAssigned(assignStyles(JSON.parse(ids))); }, [ids]);
  return (
    <div className="photo-shelf">
      {cards.map(card => (
        <PhotoCard key={card.key ?? card.id} card={card} style={assigned.get(card.id)} />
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
