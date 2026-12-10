"use client";

// Editor butir checklist template inspeksi: satu kartu per butir (nomor, teks, naik/turun, hapus) + jenis butir
// dan syaratnya (jumlah min/maks + satuan, pilihan kondisi). Butir baru mewarisi jenis, satuan, dan pilihan kondisi
// butir di atasnya (jumlah dikosongkan).
// Enter = butir baru di bawahnya; Backspace di butir kosong = hapus; tempel teks banyak baris = dipecah per baris.
import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, Check, ListPlus, Plus, Trash2, X } from "lucide-react";
import { SearchableSelect, type SelectOption } from "@/components/form/searchable-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  DEFAULT_ITEM_OPTIONS,
  formatQty,
  hasOptions,
  hasQty,
  ITEM_KINDS,
  MAX_ITEM_OPTIONS,
  parseQty,
  templateItemSchema,
  type ItemKind,
  type ItemOption,
  type TemplateItemInput,
} from "@/lib/inspeksi-rules";
import { cn } from "@/lib/utils";

/** `inactive` = satuan nonaktif: hanya tampil di butir yang sudah memakainya. */
export type UnitOption = SelectOption & { inactive?: boolean };

/** min/max = teks apa adanya (diubah ke angka saat validasi/simpan). */
export type ItemRow = { key: string; text: string; kind: ItemKind; min: string; max: string; unit: string | null; options: ItemOption[] };

export const toItemRow = (i: TemplateItemInput, key: string): ItemRow => ({
  key,
  text: i.text,
  kind: i.kind,
  min: typeof i.qty_min === "number" ? formatQty(i.qty_min) : "",
  max: typeof i.qty_max === "number" ? formatQty(i.qty_max) : "",
  unit: i.unit_code ?? null,
  options: i.options?.length ? i.options : DEFAULT_ITEM_OPTIONS,
});

export const toItemInput = (r: ItemRow): TemplateItemInput => ({
  text: r.text.trim(),
  kind: r.kind,
  qty_min: hasQty(r.kind) ? parseQty(r.min) : null,
  qty_max: hasQty(r.kind) ? parseQty(r.max) : null,
  unit_code: hasQty(r.kind) ? r.unit : null,
  options: hasOptions(r.kind) ? r.options : null,
});

/** Masalah pertama pada satu butir; null = siap disimpan (butir tanpa teks & tanpa jumlah diabaikan). */
export function itemProblem(r: ItemRow): string | null {
  const filled = hasQty(r.kind) && !!(r.min.trim() || r.max.trim());
  if (!r.text.trim()) return filled ? "Tulis teks butirnya" : null;
  if (filled && ((r.min.trim() && parseQty(r.min) === null) || (r.max.trim() && parseQty(r.max) === null))) return "Jumlah harus angka 0 ke atas, maksimal 3 desimal";
  const res = templateItemSchema.safeParse(toItemInput(r));
  return res.success ? null : res.error.issues[0].message;
}

/** Butir baru: jenis, satuan, dan pilihan kondisi mengikuti butir acuan. */
const rowLike = (from: ItemRow | undefined, key: string, text = ""): ItemRow => ({
  key,
  text,
  kind: from?.kind ?? "check",
  min: "",
  max: "",
  unit: from?.unit ?? null,
  options: from?.options ?? DEFAULT_ITEM_OPTIONS,
});

export const MAX_ITEMS = 100;

export function ChecklistItemsEditor({
  rows,
  onChange,
  units,
  error,
  showProblems,
}: {
  rows: ItemRow[];
  onChange: (rows: ItemRow[]) => void;
  /** satuan (Master Data → Satuan) */
  units: UnitOption[];
  error?: string;
  /** tampilkan masalah per butir (setelah mencoba menyimpan) */
  showProblems?: boolean;
}) {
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
  // satuan nonaktif tidak diwariskan ke butir baru
  const like = (from: ItemRow | undefined, key: string, text?: string): ItemRow => {
    const r = rowLike(from, key, text);
    return units.some((u) => u.value === r.unit && !u.inactive) ? r : { ...r, unit: null };
  };
  const full = rows.length >= MAX_ITEMS;

  const update = (i: number, p: Partial<ItemRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));

  const insertAfter = (i: number, texts: string[] = [""]) => {
    const room = MAX_ITEMS - rows.length;
    if (room <= 0) return;
    const added = texts.slice(0, room).map((text) => like(rows[i], newKey(), text));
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
        onChange([...rows.slice(0, i), { ...rows[i], text: head }, like(rows[i], key, tail), ...rows.slice(i + 1)]);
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
    const added = rest.slice(0, Math.max(room, 0)).map((text) => like(rows[i], newKey(), text));
    if (added.length) focusNext.current = { key: added[added.length - 1].key, at: "end" };
    onChange([...rows.slice(0, i), { ...rows[i], text: first }, ...added, ...rows.slice(i + 1)]);
  };

  const addAtEnd = () => {
    if (full) return;
    const key = newKey();
    focusNext.current = { key, at: "end" };
    onChange([...rows, like(rows[rows.length - 1], key)]);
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
          {rows.map((r, i) => {
            const problem = showProblems ? itemProblem(r) : null;
            return (
              <li key={r.key} className={cn("rounded-lg border bg-card p-2", !r.text.trim() && "border-dashed", problem && "border-destructive")}>
                <div className="flex items-start gap-2">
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
                    onChange={(e) => update(i, { text: e.target.value.replace(/\r?\n/g, " ") })}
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
                </div>
                <ItemRuleFields row={r} no={i + 1} units={units} onChange={(p) => update(i, p)} />
                {problem ? <p className="mt-1.5 text-sm text-destructive sm:pl-8">{problem}</p> : null}
              </li>
            );
          })}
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

function ItemRuleFields({ row, no, units, onChange }: { row: ItemRow; no: number; units: UnitOption[]; onChange: (p: Partial<ItemRow>) => void }) {
  const setOption = (j: number, p: Partial<ItemOption>) => onChange({ options: row.options.map((o, k) => (k === j ? { ...o, ...p } : o)) });
  return (
    <div className="mt-1.5 space-y-2 sm:pl-8">
      <div className="flex flex-wrap items-center gap-2">
        <Select items={ITEM_KINDS.map((k) => ({ value: k.value, label: k.label }))} value={row.kind} onValueChange={(v) => v && onChange({ kind: v as ItemKind })}>
          <SelectTrigger size="sm" className="w-48" aria-label={`Jenis butir ${no}`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ITEM_KINDS.map((k) => (
              <SelectItem key={k.value} value={k.value}>
                {k.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {hasQty(row.kind) && (
          <>
            <Input value={row.min} inputMode="decimal" maxLength={16} placeholder="Minimal" aria-label={`Jumlah minimal butir ${no}`} onChange={(e) => onChange({ min: e.target.value })} className="h-8 w-24 text-base md:text-sm" />
            <span className="text-xs text-muted-foreground">sampai</span>
            <Input value={row.max} inputMode="decimal" maxLength={16} placeholder="Maksimal" aria-label={`Jumlah maksimal butir ${no}`} onChange={(e) => onChange({ max: e.target.value })} className="h-8 w-24 text-base md:text-sm" />
            <div className="w-36">
              <SearchableSelect id={`unit-${row.key}`} value={row.unit} onValueChange={(v) => onChange({ unit: v })} options={units.filter((u) => !u.inactive || u.value === row.unit)} placeholder="Satuan" emptyText="Satuan tidak ditemukan." clearable={false} />
            </div>
          </>
        )}
      </div>
      {hasOptions(row.kind) && (
        <div className="space-y-1.5" role="group" aria-label={`Pilihan kondisi butir ${no}`}>
          {row.options.map((o, j) => (
            <div key={j} className="flex items-center gap-2">
              <Input value={o.label} maxLength={60} placeholder="Nama kondisi" aria-label={`Kondisi ${j + 1} butir ${no}`} onChange={(e) => setOption(j, { label: e.target.value })} className="h-8 max-w-56 text-base md:text-sm" />
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Kondisi ${o.label || j + 1} dinilai ${o.ok ? "Sesuai" : "Tidak Sesuai"}. Klik untuk mengubah`}
                onClick={() => setOption(j, { ok: !o.ok })}
                className={cn("w-32 shrink-0", o.ok ? "text-green-700 dark:text-green-300" : "text-red-700 dark:text-red-300")}
              >
                {o.ok ? <Check /> : <X />} {o.ok ? "Sesuai" : "Tidak Sesuai"}
              </Button>
              <Button type="button" size="icon-sm" variant="ghost" aria-label={`Hapus kondisi ${o.label || j + 1}`} disabled={row.options.length <= 2} onClick={() => onChange({ options: row.options.filter((_, k) => k !== j) })}>
                <Trash2 />
              </Button>
            </div>
          ))}
          <Button type="button" size="sm" variant="ghost" disabled={row.options.length >= MAX_ITEM_OPTIONS} onClick={() => onChange({ options: [...row.options, { label: "", ok: false }] })}>
            <Plus /> Tambah kondisi
          </Button>
        </div>
      )}
    </div>
  );
}
