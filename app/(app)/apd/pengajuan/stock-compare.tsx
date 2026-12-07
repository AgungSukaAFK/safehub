// Perbandingan stok vs APD diminta (revisi 2026-12-07). Tanpa "use client": dipakai form (client), daftar (client),
// dan detail (server). Angka dari `lineStock()` (lib/apd-rules.ts), satu sumber untuk ketiganya.
import { StatusBadge } from "@/components/detail/status-badge";
import { LINE_STOCK_STATE, type LineStock } from "@/lib/apd-rules";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

const tone = (s: LineStock) =>
  s.state === "empty" ? "text-red-700 dark:text-red-400" : s.state === "short" ? "text-amber-700 dark:text-amber-400" : s.state === "ok" ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground";

/** Ringkas satu baris (daftar pengajuan): "Stok 12 · sisa 9". */
export function StockInline({ s }: { s: LineStock }) {
  if (s.state === "done") return <span className="text-muted-foreground">Terpenuhi</span>;
  return (
    <span className={cn("tabular-nums whitespace-nowrap", tone(s))} title={`${s.scope}: stok ${s.stock}, dipesan pengajuan lain ${s.reserved}, butuh ${s.need}`}>
      Stok <strong className="font-semibold">{formatNumber(s.stock)}</strong>
      <span className="text-muted-foreground"> · </span>
      {s.after >= 0 ? `sisa ${formatNumber(s.after)}` : `kurang ${formatNumber(-s.after)}`}
    </span>
  );
}

/** Panel di samping baris form: stok, dipesan pengajuan lain, sisa setelah pengajuan ini, rincian barang gudang. */
export function StockPanel({ s, className }: { s: LineStock; className?: string }) {
  const cells: [string, number, string?][] = [
    ["Stok", s.stock],
    ["Dipesan lain", s.reserved, "Sisa kirim pengajuan lain yang sudah disetujui"],
    ["Sisa stlh ini", s.after],
  ];
  return (
    <div className={cn("flex flex-col gap-2 rounded-lg border bg-muted/40 p-3 text-xs", className)}>
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 text-muted-foreground">
          Stok gudang
          <span className="block truncate font-medium text-foreground" title={s.scope}>{s.scope}</span>
        </span>
        <StatusBadge value={s.state} map={LINE_STOCK_STATE} />
      </div>
      <dl className="grid grid-cols-3 gap-1 text-center">
        {cells.map(([k, v, hint], i) => (
          <div key={k} title={hint} className="rounded-md bg-background px-1 py-1.5">
            <dt className="text-[11px] text-muted-foreground">{k}</dt>
            <dd className={cn("text-base font-semibold tabular-nums", i === 2 && tone(s))}>{formatNumber(v)}</dd>
          </div>
        ))}
      </dl>
      <ItemBreakdown s={s} max={4} />
    </div>
  );
}

/** Barang gudang yang dihitung (kode · ukuran · stok). */
export function ItemBreakdown({ s, max = 6 }: { s: LineStock; max?: number }) {
  if (!s.items.length) return <p className="text-xs text-muted-foreground">Belum ada barang gudang untuk jenis / ukuran ini.</p>;
  const shown = s.items.slice(0, max);
  return (
    <ul className="flex flex-wrap gap-1" aria-label="Barang gudang yang dihitung">
      {shown.map((i) => (
        <li key={i.code} title={i.name} className={cn("rounded border bg-background px-1.5 py-0.5 text-[11px] tabular-nums", i.stock <= 0 && "text-muted-foreground")}>
          <span className="font-mono">{i.code}</span>
          {i.size && <span className="text-muted-foreground"> · {i.size}</span>}
          <strong className="ml-1 font-semibold">{formatNumber(i.stock)}</strong>
        </li>
      ))}
      {s.items.length > max && <li className="px-1 text-[11px] text-muted-foreground">+{s.items.length - max} barang</li>}
    </ul>
  );
}
