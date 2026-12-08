"use client";

// Stiker QR objek inspeksi: pratinjau + unduh PNG per unit, dan unduh banyak unit sekaligus (ZIP berisi PNG per unit).
// Gambar dibuat di browser (lib/sticker-draw.ts); QR = tautan halaman unit.
import { useEffect, useMemo, useState } from "react";
import { Download, Loader2, QrCode, Search } from "lucide-react";
import { SearchableSelect } from "@/components/form/searchable-select";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { StickerData } from "@/lib/objek-rules";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

/** Tombol "Stiker QR" di halaman unit: dialog pratinjau + unduh PNG. */
export function StickerButton({ data }: { data: StickerData }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    let made: string | null = null;
    import("@/lib/sticker-draw")
      .then(({ drawSticker }) => drawSticker(data))
      .then((b) => {
        made = URL.createObjectURL(b);
        if (alive) setUrl(made);
        else URL.revokeObjectURL(made);
      })
      .catch(() => toast.error("Pratinjau stiker gagal dibuat."));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [open, data]);

  const download = async () => {
    setBusy(true);
    try {
      const { downloadSticker } = await import("@/lib/sticker-draw");
      await downloadSticker(data);
    } catch {
      toast.error("Stiker gagal dibuat.");
    }
    setBusy(false);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}>
        <QrCode /> Stiker QR
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Stiker QR {data.code}</DialogTitle>
          <DialogDescription>PNG 1200×760 px (tajam untuk dicetak ±6×4 cm). QR membuka halaman unit ini (perlu login).</DialogDescription>
        </DialogHeader>
        <div className="flex aspect-[1200/760] items-center justify-center overflow-hidden rounded-lg border bg-muted">
          {url ? (
            // eslint-disable-next-line @next/next/no-img-element -- blob URL hasil canvas
            <img src={url} alt={`Pratinjau stiker ${data.code}`} className="size-full object-contain" />
          ) : (
            <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Membuat pratinjau" />
          )}
        </div>
        <DialogFooter>
          <Button type="button" onClick={download} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Download />} Unduh PNG
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Unduh stiker banyak unit (Master Data → Objek Inspeksi): saring, centang, unduh ZIP. */
export function StickerBulkButton({ units }: { units: StickerData[] }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [site, setSite] = useState<string | null>(null);
  const [kind, setKind] = useState<string | null>(null);
  const [activeOnly, setActiveOnly] = useState(true);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const sites = useMemo(() => [...new Set(units.map((u) => u.siteName))].sort().map((s) => ({ value: s, label: s })), [units]);
  const kinds = useMemo(() => [...new Set(units.map((u) => u.kindLabel))].sort().map((s) => ({ value: s, label: s })), [units]);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = units.filter(
    (u) =>
      (!activeOnly || u.isActive) &&
      (!site || u.siteName === site) &&
      (!kind || u.kindLabel === kind) &&
      words.every((w) => `${u.code} ${u.name} ${u.areaName}`.toLowerCase().includes(w)),
  );
  const chosen = shown.filter((u) => picked.has(u.id));
  const allShown = shown.length > 0 && chosen.length === shown.length;
  const toggle = (id: string) => setPicked((p) => (p.has(id) ? new Set([...p].filter((x) => x !== id)) : new Set([...p, id])));
  const toggleAll = () =>
    setPicked((p) => {
      const ids = shown.map((u) => u.id);
      return allShown ? new Set([...p].filter((x) => !ids.includes(x))) : new Set([...p, ...ids]);
    });

  const download = async () => {
    if (!chosen.length) return;
    setProgress({ done: 0, total: chosen.length });
    try {
      const { downloadSticker, downloadStickersZip } = await import("@/lib/sticker-draw");
      if (chosen.length === 1) await downloadSticker(chosen[0]);
      else await downloadStickersZip(chosen, `stiker-qr-${chosen.length}-unit.zip`, (done, total) => setProgress({ done, total }));
      toast.success(`${chosen.length} stiker diunduh.`);
    } catch {
      toast.error("Stiker gagal dibuat.");
    }
    setProgress(null);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !progress && setOpen(o)}>
      <DialogTrigger render={<Button variant="outline" />}>
        <QrCode /> Unduh Stiker QR
      </DialogTrigger>
      <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Unduh Stiker QR</DialogTitle>
          <DialogDescription>Pilih unit. Satu unit = PNG; beberapa unit = ZIP berisi PNG per unit.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <SearchableSelect id="st-site" value={site} onValueChange={setSite} options={[{ value: "", label: "Semua site" }, ...sites]} placeholder="Semua site" />
            <SearchableSelect id="st-kind" value={kind} onValueChange={setKind} options={[{ value: "", label: "Semua jenis" }, ...kinds]} placeholder="Semua jenis" />
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari ID, lokasi, area…" aria-label="Cari unit" className="h-8 pl-8 text-base md:text-sm" />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={activeOnly} onCheckedChange={setActiveOnly} aria-label="Hanya unit aktif" /> Hanya unit aktif
          </label>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden rounded-lg border">
          <label className="flex cursor-pointer items-center gap-2.5 border-b bg-muted/40 px-3 py-2 text-sm">
            <Checkbox checked={allShown} indeterminate={chosen.length > 0 && !allShown} onCheckedChange={toggleAll} disabled={shown.length === 0} />
            <span className="font-medium">Pilih semua yang tampil ({shown.length})</span>
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">{chosen.length} dipilih</span>
          </label>
          <ul className="max-h-80 overflow-y-auto" aria-label="Daftar unit">
            {shown.length === 0 && <li className="px-3 py-4 text-center text-sm text-muted-foreground">Tidak ada unit yang cocok.</li>}
            {shown.map((u) => (
              <li key={u.id}>
                <label className={cn("flex cursor-pointer items-start gap-2.5 px-3 py-2 text-sm hover:bg-accent/50", picked.has(u.id) && "bg-primary/5")}>
                  <Checkbox className="mt-0.5" checked={picked.has(u.id)} onCheckedChange={() => toggle(u.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2">
                      <span className="font-mono text-xs font-semibold">{u.code}</span>
                      <span className="text-xs text-muted-foreground">{u.kindLabel}</span>
                      {!u.isActive && <span className="rounded border px-1 text-[11px] text-muted-foreground">Nonaktif</span>}
                    </span>
                    <span className="block truncate">{u.name}</span>
                    <span className="block text-xs text-muted-foreground">{u.siteName} · {u.areaName}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
        <DialogFooter>
          <Button type="button" onClick={download} disabled={!chosen.length || !!progress}>
            {progress ? <Loader2 className="animate-spin" /> : <Download />}
            {progress ? `Membuat ${progress.done}/${progress.total}…` : chosen.length > 1 ? `Unduh ${chosen.length} stiker (ZIP)` : "Unduh stiker"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
