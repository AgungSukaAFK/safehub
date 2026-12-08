"use client";

// Editor butir checklist template inspeksi: satu kartu per butir (nomor, teks, naik/turun, hapus).
// Enter = butir baru di bawahnya; Backspace di butir kosong = hapus; tempel teks banyak baris = dipecah per baris.
import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, ListPlus, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export type ItemRow = { key: string; text: string };

export const MAX_ITEMS = 100;

export function ChecklistItemsEditor({ rows, onChange, error }: { rows: ItemRow[]; onChange: (rows: ItemRow[]) => void; error?: string }) {
  const seq = useRef(0);
  const inputs = useRef(new Map<string, HTMLTextAreaElement>());
  const focusNext = useRef<{ key: string; at: "start" | "end" } | null>(null);

  // Fokus dipindah setelah baris baru/terhapus ter-render.
  useEffect(() => {
    const f = focusNext.current;
    if (!f) return;
    focusNext.current = null;
    const el = inputs.current.get(f.key);
    if (!el) return;
    el.focus();
    const pos = f.at === "start" ? 0 : el.value.length;
    el.setSelectionRange(pos, pos);
  }, [rows]);

  const newKey = () => `n${++seq.current}`;
  const full = rows.length >= MAX_ITEMS;

  const update = (i: number, text: string) => onChange(rows.map((r, j) => (j === i ? { ...r, text } : r)));

  const insertAfter = (i: number, texts: string[] = [""]) => {
    const room = MAX_ITEMS - rows.length;
    if (room <= 0) return;
    const added = texts.slice(0, room).map((text) => ({ key: newKey(), text }));
    focusNext.current = { key: added[added.length - 1].key, at: "end" };
    onChange([...rows.slice(0, i + 1), ...added, ...rows.slice(i + 1)]);
  };

  const remove = (i: number) => {
    const prev = rows[i - 1] ?? rows[i + 1];
    if (prev) focusNext.current = { key: prev.key, at: "end" };
    onChange(rows.filter((_, j) => j !== i));
  };

  const move = (i: number, d: -1 | 1, keepFocus = false) => {
    const j = i + d;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    focusNext.current = keepFocus ? { key: rows[i].key, at: "end" } : null;
    onChange(next);
  };

  const onKeyDown = (i: number) => (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    const el = e.currentTarget;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      // Enter di tengah teks memecah butir; di akhir = butir kosong baru.
      const head = el.value.slice(0, el.selectionStart).trimEnd();
      const tail = el.value.slice(el.selectionEnd).trimStart();
      if (tail) {
        if (full) return;
        const key = newKey();
        focusNext.current = { key, at: "start" };
        onChange([...rows.slice(0, i), { ...rows[i], text: head }, { key, text: tail }, ...rows.slice(i + 1)]);
      } else insertAfter(i);
    } else if (e.key === "Backspace" && el.value === "" && rows.length > 1) {
      e.preventDefault();
      remove(i);
    } else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      move(i, e.key === "ArrowUp" ? -1 : 1, true);
    }
  };

  const onPaste = (i: number) => (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const lines = e.clipboardData
      .getData("text")
      .split(/\r?\n/)
      .map((t) => t.replace(/^\s*(?:[-*•▪◦]|\d+[.)])\s+/, "").trim())
      .filter(Boolean);
    if (lines.length < 2) return;
    e.preventDefault();
    const el = e.currentTarget;
    const before = el.value.slice(0, el.selectionStart);
    const after = el.value.slice(el.selectionEnd);
    const first = (before + lines[0]).trim();
    const rest = lines.slice(1);
    rest[rest.length - 1] = (rest[rest.length - 1] + after).trim();
    const room = MAX_ITEMS - rows.length;
    const added = rest.slice(0, Math.max(room, 0)).map((text) => ({ key: newKey(), text }));
    if (added.length) focusNext.current = { key: added[added.length - 1].key, at: "end" };
    onChange([...rows.slice(0, i), { ...rows[i], text: first }, ...added, ...rows.slice(i + 1)]);
  };

  const addAtEnd = () => {
    if (full) return;
    const key = newKey();
    focusNext.current = { key, at: "end" };
    onChange([...rows, { key, text: "" }]);
  };

  return (
    <div className="flex flex-col gap-3">
      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-6 text-center">
          <ListPlus className="size-6 text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">Belum ada butir. Tambahkan butir pertama, atau tempel daftar (satu baris per butir).</p>
        </div>
      ) : (
        <ol className="flex flex-col gap-2" aria-label="Daftar butir checklist">
          {rows.map((r, i) => (
            <li key={r.key} className={cn("group flex items-start gap-2 rounded-lg border bg-card p-2", !r.text.trim() && "border-dashed")}>
              <span className="mt-1.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular-nums text-muted-foreground" aria-hidden>
                {i + 1}
              </span>
              <Textarea
                ref={(el) => {
                  if (el) inputs.current.set(r.key, el);
                  else inputs.current.delete(r.key);
                }}
                rows={1}
                value={r.text}
                maxLength={500}
                placeholder="Tulis butir pemeriksaan, mis. Segel dan pin pengaman utuh"
                aria-label={`Butir ${i + 1}`}
                aria-invalid={!!error && rows.every((x) => !x.text.trim())}
                onChange={(e) => update(i, e.target.value.replace(/\r?\n/g, " "))}
                onKeyDown={onKeyDown(i)}
                onPaste={onPaste(i)}
                className="min-h-8 flex-1 resize-none border-transparent bg-transparent px-2 py-1.5 text-base shadow-none hover:border-input focus-visible:border-ring md:text-sm dark:bg-transparent"
              />
              <div className="flex shrink-0 items-center gap-0.5">
                <Button type="button" size="icon-sm" variant="ghost" aria-label={`Naikkan butir ${i + 1}`} disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowUp />
                </Button>
                <Button type="button" size="icon-sm" variant="ghost" aria-label={`Turunkan butir ${i + 1}`} disabled={i === rows.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDown />
                </Button>
                <Button type="button" size="icon-sm" variant="ghost" aria-label={`Hapus butir ${i + 1}`} onClick={() => remove(i)}>
                  <Trash2 />
                </Button>
              </div>
            </li>
          ))}
        </ol>
      )}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" variant="outline" size="sm" onClick={addAtEnd} disabled={full}>
          <Plus /> Tambah butir
        </Button>
        <p className="text-xs text-muted-foreground">
          {full ? "Batas 100 butir tercapai." : "Enter = butir baru · tempel daftar = dipecah per baris · Alt+↑/↓ = pindah urutan"}
        </p>
      </div>
    </div>
  );
}
