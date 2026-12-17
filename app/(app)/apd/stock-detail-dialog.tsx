"use client";

// Modal detail barang di tab Stok: rincian stok, stok per gudang, dan transaksi terakhir (dimuat saat dibuka). Riwayat penuh = Kartu Stok.
import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, PackageCheck } from "lucide-react";
import { StatusBadge } from "@/components/detail/status-badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { MoveRow, StockRow } from "@/lib/apd";
import { MOVE_KIND } from "@/lib/apd-rules";
import { formatDate, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { loadStockMovesAction } from "./actions";
import { MoveTrace } from "./move-history";
import { StockAdjustSheet, type AdjustWarehouse } from "./stock-adjust-sheet";

export type StockWarehouse = { id: string; name: string; isActive: boolean };
const negative = (n: number) => n < 0 && "text-red-700 dark:text-red-400";

export function StockDetailDialog({
  row,
  onClose,
  warehouses,
  stock,
  warehouse,
  adjustWarehouses,
}: {
  /** null = tertutup */
  row: StockRow | null;
  onClose: () => void;
  warehouses: StockWarehouse[];
  stock: Record<string, number>;
  /** filter gudang yang sedang aktif di tab Stok */
  warehouse: string | null;
  /** diisi = pengelola APD */
  adjustWarehouses?: AdjustWarehouse[];
}) {
  return (
    <Dialog open={!!row} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-2xl">
        {row && <Detail key={row.itemId} row={row} warehouses={warehouses} stock={stock} warehouse={warehouse} adjustWarehouses={adjustWarehouses} />}
      </DialogContent>
    </Dialog>
  );
}

function Detail({ row: r, warehouses, stock, warehouse, adjustWarehouses }: { row: StockRow; warehouses: StockWarehouse[]; stock: Record<string, number>; warehouse: string | null; adjustWarehouses?: AdjustWarehouse[] }) {
  const [moves, setMoves] = useState<{ rows: MoveRow[]; total: number } | { error: string } | null>(null);
  // r.stock & r.lastMoveOn: muat ulang setelah stok disesuaikan dari modal ini
  useEffect(() => {
    let live = true;
    loadStockMovesAction(r.itemId, warehouse)
      .catch(() => ({ error: "Transaksi gagal dimuat. Periksa koneksi lalu buka lagi." }))
      .then((res) => live && setMoves(res));
    return () => {
      live = false;
    };
  }, [r.itemId, r.stock, r.lastMoveOn, warehouse]);

  const scopeName = warehouse ? (warehouses.find((w) => w.id === warehouse)?.name ?? "gudang terpilih") : "semua gudang";
  const perWarehouse = warehouses.filter((w) => w.isActive || (stock[`${w.id}|${r.itemId}`] ?? 0) !== 0);
  const info: [string, string][] = [
    ["Jenis APD", r.typeName],
    ["Merek", r.brand ?? "-"],
    ["Ukuran / warna", r.size ?? "-"],
    ["Stok minimum", r.minStock > 0 ? `${formatNumber(r.minStock)} ${r.uom}` : "Tanpa minimum"],
    ["OS pengajuan", formatNumber(r.outstanding)],
    ["In / Out terakhir", r.lastMoveOn ? formatDate(r.lastMoveOn) : "-"],
  ];
  const totals: [string, number][] = [["Stok awal", r.opening], ["Masuk", r.inQty], ["Keluar", r.outQty], ["Kembali", r.returnQty], ["Penyesuaian", r.adjustQty], ["Stok", r.stock]];
  const heading = "mb-2 text-sm font-semibold";

  return (
    <>
      <DialogHeader>
        <DialogTitle>{r.name}</DialogTitle>
        <DialogDescription>
          <span className="font-mono">{r.code}</span>
          {!r.isActive && " · nonaktif"}
        </DialogDescription>
      </DialogHeader>
      <div className="-mx-5 min-h-0 flex-1 space-y-5 overflow-y-auto px-5">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
          {info.map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>

        <section>
          <h3 className={heading}>Stok per gudang</h3>
          {perWarehouse.length === 0 ? (
            <p className="text-sm text-muted-foreground">Belum ada gudang APD.</p>
          ) : (
            <ul className="divide-y rounded-lg border text-sm">
              {perWarehouse.map((w) => {
                const n = stock[`${w.id}|${r.itemId}`];
                return (
                  <li key={w.id} className={cn("flex items-center justify-between gap-3 px-3 py-2", w.id === warehouse && "bg-muted/50")}>
                    <span>
                      {w.name}
                      {!w.isActive && <small className="text-muted-foreground"> (nonaktif)</small>}
                    </span>
                    {n === undefined ? (
                      <small className="text-muted-foreground">Belum ada transaksi</small>
                    ) : (
                      <span className={cn("font-semibold tabular-nums", negative(n))}>
                        {formatNumber(n)} <small className="font-normal text-muted-foreground">{r.uom}</small>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section>
          <h3 className={heading}>Rincian stok ({scopeName})</h3>
          <dl className="grid grid-cols-3 gap-2 text-sm sm:grid-cols-6">
            {totals.map(([label, n]) => (
              <div key={label} className="rounded-lg border p-2">
                <dt className="text-[11px] text-muted-foreground">{label}</dt>
                <dd className={cn("font-semibold tabular-nums", label === "Stok" && negative(n))}>{formatNumber(n)}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section>
          <h3 className={heading}>Transaksi terakhir ({scopeName})</h3>
          {moves === null ? (
            <div className="flex justify-center py-6" role="status" aria-label="Memuat transaksi">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          ) : "error" in moves ? (
            <p className="py-4 text-center text-sm text-destructive">{moves.error}</p>
          ) : moves.rows.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">Belum ada transaksi.</p>
          ) : (
            <ul className="divide-y rounded-lg border text-sm">
              {moves.rows.map((m) => (
                <li key={m.id} className="grid gap-x-3 gap-y-1 px-3 py-2 sm:grid-cols-[1fr_auto]">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="tabular-nums">{formatDate(m.movedOn)}</span>
                      <StatusBadge value={m.kind} map={MOVE_KIND} />
                      <span className={cn("font-semibold tabular-nums", m.voidedAt && "text-muted-foreground line-through")}>
                        {m.kind === "out" || m.qty < 0 ? "−" : "+"}
                        {formatNumber(Math.abs(m.qty))}
                      </span>
                      {m.balance && (
                        <span className="text-xs text-muted-foreground tabular-nums">
                          Saldo {formatNumber(m.balance.before)} → <b className={cn("text-foreground", negative(m.balance.after))}>{formatNumber(m.balance.after)}</b>
                        </span>
                      )}
                    </p>
                    <p className="text-xs break-words text-muted-foreground">
                      {[m.warehouse, m.recipient, m.destSite, m.requestCode, m.refNo, m.voidedAt ? `Alasan batal: ${m.voidReason ?? "-"}` : m.note].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <div className="text-xs sm:max-w-48">
                    <MoveTrace move={m} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
        <Link href={`/apd/stok/${r.itemId}${warehouse ? `?gudang=${warehouse}` : ""}`} className={buttonVariants({ variant: "outline" })}>
          {moves && "total" in moves && moves.total > moves.rows.length ? `Lihat semua ${formatNumber(moves.total)} transaksi` : "Buka Kartu Stok"}
        </Link>
        {adjustWarehouses && r.isActive && (
          <StockAdjustSheet
            trigger={<Button><PackageCheck /> Sesuaikan stok</Button>}
            item={{ id: r.itemId, code: r.code, name: r.name, uom: r.uom }}
            warehouses={adjustWarehouses}
            stock={stock}
            defaultWarehouse={warehouse}
          />
        )}
      </div>
    </>
  );
}
