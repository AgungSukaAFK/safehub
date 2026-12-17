"use client";

// Pratinjau impor workbook APD: jumlah per sheet, stok sebelum → sesudah vs Excel, dan rincian per baris.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { WORKBOOK_ACT_LABELS, WORKBOOK_ACTS, WORKBOOK_SECTION_LABELS, type ApdWorkbookResult, type WorkbookSection } from "@/lib/apd-workbook";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

const PAGE = 50;
const th = "px-3 py-2 text-left font-medium";
const td = "px-3 py-2 tabular-nums";

export function WorkbookResultView({ result, sections }: { result: ApdWorkbookResult; sections: WorkbookSection[] }) {
  const [act, setAct] = useState<string>("");
  const [limit, setLimit] = useState(PAGE);
  const [allStock, setAllStock] = useState(false);
  const count = (s: WorkbookSection, a: string) => result.counts[`${s}.${a}`] ?? 0;
  const acts = WORKBOOK_ACTS.filter((a) => sections.some((s) => count(s, a) > 0));
  const rowActs = WORKBOOK_ACTS.filter((a) => result.rows.some((r) => r.a === a));
  const rows = result.rows.filter((r) => !act || r.a === act);
  const differ = result.stock.filter((s) => s.after !== s.excel);
  const minus = result.stock.filter((s) => s.after < 0);
  const stock = allStock ? result.stock : result.stock.filter((s) => s.before !== s.after || s.after !== s.excel || s.after < 0);

  return (
    <div className="space-y-6">
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[480px] text-sm">
          <thead className="bg-muted/40 text-xs text-muted-foreground">
            <tr><th scope="col" className={th}>Data</th>{acts.map((a) => <th key={a} scope="col" className={th}>{WORKBOOK_ACT_LABELS[a]}</th>)}</tr>
          </thead>
          <tbody>
            {sections.map((s) => (
              <tr key={s} className="border-t">
                <th scope="row" className="px-3 py-2 text-left font-medium whitespace-nowrap">{WORKBOOK_SECTION_LABELS[s]}</th>
                {acts.map((a) => <td key={a} className={cn(td, count(s, a) === 0 && "text-muted-foreground", a === "deleted" && count(s, a) > 0 && "font-medium text-red-700 dark:text-red-400")}>{formatNumber(count(s, a))}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.kept_requests > 0 && <p className="text-sm text-muted-foreground">{result.kept_requests} pengajuan lama tidak dihapus karena sudah punya penerimaan atau pengiriman di aplikasi.</p>}

      <section className="space-y-2">
        <h3 className="text-sm font-medium">Stok gudang setelah impor</h3>
        {minus.length > 0 && <p role="alert" className="text-sm text-amber-700 dark:text-amber-400">Stok minus: {minus.map((s) => `${s.code} (${s.after})`).join(", ")}. Biasanya stok awal (SO) belum diisi di Excel; tetap bisa diimpor, lalu dibetulkan lewat Sesuaikan stok.</p>}
        <p className="text-sm text-muted-foreground">
          {differ.length === 0 ? "Semua stok akan sama dengan Excel (SO + IN − OUT)." : `${differ.length} barang berbeda dengan Excel, karena ada transaksi atau koreksi di aplikasi yang tidak ada di Excel, atau ada data yang tidak dicentang / dilewati.`}
        </p>
        {stock.length > 0 && (
          <div className="max-h-96 overflow-auto rounded-lg border">
            <table className="w-full min-w-[480px] text-sm">
              <thead className="sticky top-0 bg-muted text-xs text-muted-foreground"><tr>{["Barang", "Sekarang", "Setelah impor", "Excel"].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}</tr></thead>
              <tbody>
                {stock.map((s) => (
                  <tr key={s.code} className="border-t">
                    <td className="px-3 py-2"><span className="font-mono text-xs">{s.code}</span> {s.name}</td>
                    <td className={td}>{formatNumber(s.before)}</td>
                    <td className={cn(td, "font-medium", s.after < 0 && "text-red-700 dark:text-red-400")}>{formatNumber(s.after)}</td>
                    <td className={cn(td, s.after !== s.excel && "text-amber-700 dark:text-amber-400")}>{formatNumber(s.excel)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Button variant="ghost" size="sm" onClick={() => setAllStock((v) => !v)}>{allStock ? "Hanya yang berubah" : `Tampilkan semua (${result.stock.length} barang)`}</Button>
      </section>

      {result.rows.length > 0 && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium">Rincian per baris</h3>
            <select aria-label="Saring hasil" value={act} onChange={(e) => { setAct(e.target.value); setLimit(PAGE); }} className="h-9 rounded-md border bg-background px-2 text-sm">
              <option value="">Semua ({result.rows.length})</option>
              {rowActs.map((a) => <option key={a} value={a}>{WORKBOOK_ACT_LABELS[a]} ({result.rows.filter((r) => r.a === a).length})</option>)}
            </select>
          </div>
          <div className="max-h-96 overflow-auto rounded-lg border">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="sticky top-0 bg-muted text-xs text-muted-foreground"><tr>{["Data", "Baris", "Hasil", "Isi"].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}</tr></thead>
              <tbody>
                {rows.slice(0, limit).map((r, i) => (
                  <tr key={i} className="border-t align-top">
                    <td className="px-3 py-2 whitespace-nowrap">{WORKBOOK_SECTION_LABELS[r.s]}</td>
                    <td className={td}>{r.n ?? "-"}</td>
                    <td className="px-3 py-2">{WORKBOOK_ACT_LABELS[r.a]}</td>
                    <td className="px-3 py-2">{r.t}{r.d && <small className="block text-xs text-muted-foreground">{r.d}</small>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > limit && <Button variant="ghost" size="sm" onClick={() => setLimit((n) => n + 200)}>Tampilkan lebih banyak ({rows.length - limit} lagi)</Button>}
        </section>
      )}
    </div>
  );
}
