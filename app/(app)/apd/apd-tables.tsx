"use client";

// Tabel tab /apd dengan kit list (cari ke DB/loader, filter berchip, urut, halaman). Kolom di client (urutan bisa digeser),
// data & chip disusun server (lib/apd.ts). Semua kontrol di dalam ApdListShell → <ListProvider keep={["tab"]}> supaya Reset
// filter tidak keluar dari tab.
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowDownToLine, MoreHorizontal, Pencil, Truck } from "lucide-react";
import { StatusBadge } from "@/components/detail/status-badge";
import { DataTable, type Column } from "@/components/list/data-table";
import { FilterPanel, type FilterChip } from "@/components/list/filter-panel";
import { ListPendingBar, ListProvider } from "@/components/list/list-context";
import { ListSearchInput } from "@/components/list/list-search-input";
import { ListToolbar } from "@/components/list/list-toolbar";
import { Hl } from "@/components/list/search-highlight";
import { TablePaginationFooter } from "@/components/list/table-pagination-footer";
import type { SelectOption } from "@/components/form/searchable-select";
import { Button, buttonVariants } from "@/components/ui/button";
import type { ApdType, ItemRow, MoveRow, OpsRequest, RequestRow, StockRow } from "@/lib/apd";
import { FULFILLMENT, intervalText, MOVE_KIND, MR_STATE, mrState, REASON_LABELS, REQUEST_STATUS, SIZE_KIND_LABELS, type Reason } from "@/lib/apd-rules";
import { StockInline } from "./pengajuan/stock-compare";
import { formatDate, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ApdItemSheet, ApdTypeSheet, VoidMoveButton } from "./apd-sheets";
import { MrButton, RequestMovesSheet, type OpsItem, type OpsWarehouse } from "./ops-sheets";

const muted = "block text-xs text-muted-foreground";
const num = (v: number) => <span className="tabular-nums">{formatNumber(v)}</span>;

// ---------------------------------------------------------------- bingkai bersama
export function ApdListShell({
  search,
  chips,
  filters,
  page,
  size,
  total,
  itemLabel,
  children,
}: {
  search: { placeholder: string; fields: readonly string[] };
  chips: FilterChip[];
  /** FilterFields / FilterRanges (client) */
  filters: ReactNode;
  page: number;
  size: number;
  total: number;
  itemLabel: string;
  children: ReactNode;
}) {
  return (
    <ListProvider keep={["tab"]}>
      <div className="space-y-3">
        <ListToolbar>
          <ListSearchInput placeholder={search.placeholder} searchableFields={search.fields} advanced hotkey />
        </ListToolbar>
        <FilterPanel chips={chips}>{filters}</FilterPanel>
        <ListPendingBar />
        {children}
        <TablePaginationFooter page={page} pageSize={size} total={total} itemLabel={itemLabel} />
      </div>
    </ListProvider>
  );
}

// ---------------------------------------------------------------- pengajuan
const REQUEST_COLUMNS: Column<RequestRow>[] = [
  {
    id: "nomor",
    label: "Nomor",
    sort: "desc",
    className: "w-32 whitespace-nowrap",
    cell: (r) => (
      <Link href={`/apd/pengajuan/${r.id}`} className="font-mono text-xs font-semibold text-primary underline-offset-4 hover:underline">
        <Hl text={r.code} />
      </Link>
    ),
  },
  {
    id: "karyawan",
    label: "Karyawan",
    sort: "asc",
    className: "min-w-48",
    cell: (r) => (
      <>
        {r.employeeId ? (
          <Link href={`/manpower/${r.employeeId}`} className="underline underline-offset-2">
            <Hl text={r.recipient} />
          </Link>
        ) : (
          <Hl text={r.recipient} />
        )}
        <small className={muted}>
          {r.jobTitle ? <Hl text={r.jobTitle} /> : r.source === "import" ? "Data lama Excel" : "-"}
        </small>
      </>
    ),
  },
  { id: "apd", label: "APD diminta & stok", className: "min-w-80", cell: (r) => <RequestItems r={r} /> },
  { id: "site", label: "Site", sort: "asc", className: "w-36", cell: (r) => r.site },
  { id: "alasan", label: "Alasan", className: "w-36", cell: (r) => REASON_LABELS[r.reason as Reason] ?? r.reason },
  {
    id: "tanggal",
    label: "Tanggal",
    sort: "desc",
    className: "w-28 whitespace-nowrap tabular-nums",
    cell: (r) =>
      r.requestedOn ? formatDate(r.requestedOn) : <span className="text-muted-foreground">{r.source === "import" ? "Tidak tercatat" : `Draf ${formatDate(r.createdAt)}`}</span>,
  },
  {
    id: "rencana",
    label: "Rencana kirim",
    sort: "asc",
    className: "w-32 whitespace-nowrap tabular-nums",
    cell: (r) =>
      r.plannedOn ? (
        <>
          {formatDate(r.plannedOn)}
          {r.planLateDays != null && r.planLateDays > 0 && (
            <small className="block text-xs font-medium text-red-700 dark:text-red-400">Lewat {formatNumber(r.planLateDays)} hari</small>
          )}
        </>
      ) : (
        <span className="text-muted-foreground">-</span>
      ),
  },
  {
    id: "status",
    label: "Status",
    className: "w-40",
    cell: (r) => (
      <>
        <StatusBadge value={r.status} map={REQUEST_STATUS} />
        {r.status === "approved" && <StatusBadge value={r.fulfillment} map={FULFILLMENT} className="mt-1" />}
      </>
    ),
  },
  {
    id: "mr",
    label: "MR",
    className: "w-44 text-xs",
    cell: (r) =>
      r.status === "approved" ? (
        <>
          {r.mrNo && (
            <span className="block font-mono">
              <Hl text={r.mrNo} />
            </span>
          )}
          <StatusBadge value={mrState(r.mrNo, r.received, r.qtyTotal)} map={MR_STATE} />
        </>
      ) : (
        "-"
      ),
  },
  {
    id: "os",
    label: "OS",
    sort: "desc",
    className: "w-24 text-right tabular-nums",
    cell: (r) =>
      r.status === "approved" ? (
        <span className={cn(r.outstanding > 0 && "font-semibold text-amber-700 dark:text-amber-400")}>
          {formatNumber(r.outstanding)}/{formatNumber(r.qtyTotal)}
        </span>
      ) : (
        "-"
      ),
  },
];

/**
 * APD diminta + stok gudang per baris. Satu jenis = satu baris ringkas; lebih dari satu = panel rincian yang selalu
 * terbuka (tidak bisa dilipat), diawali ringkasan jumlah jenis & yang stoknya kurang.
 */
function RequestItems({ r }: { r: RequestRow }) {
  if (!r.items.length) return <span className="text-muted-foreground">-</span>;
  const withStock = r.items.filter((l) => l.stock);
  const short = withStock.filter((l) => l.stock!.state === "short" || l.stock!.state === "empty").length;
  const row = (l: RequestRow["items"][number]) => (
    <>
      <span className="min-w-0">
        <span className="font-medium">{l.typeName}</span>
        {(l.size || l.itemCode) && <span className="text-muted-foreground"> · {[l.size, l.itemCode].filter(Boolean).join(" · ")}</span>}
        <span className="text-muted-foreground tabular-nums"> ×{formatNumber(l.qty)}</span>
      </span>
      {l.stock && <StockInline s={l.stock} />}
    </>
  );
  if (r.items.length === 1) return <div className="flex flex-col gap-0.5 text-xs">{row(r.items[0])}</div>;
  return (
    <div className="overflow-hidden rounded-md border text-xs">
      <p className="flex items-center justify-between gap-2 border-b bg-muted/50 px-2 py-1 text-muted-foreground">
        <span>{r.items.length} jenis APD · {formatNumber(r.qtyTotal)} unit</span>
        {withStock.length > 0 && (
          <span className={cn("font-medium", short ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400")}>
            {short ? `${short} stok kurang` : "Stok cukup"}
          </span>
        )}
      </p>
      <ul className="divide-y">
        {r.items.map((l) => (
          <li key={l.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-2 py-1">{row(l)}</li>
        ))}
      </ul>
    </div>
  );
}

export function RequestsTable({
  rows,
  page,
  size,
  filtered,
  canManage,
  ops,
}: {
  rows: RequestRow[];
  page: number;
  size: number;
  filtered: boolean;
  canManage: boolean;
  ops: { requests: OpsRequest[]; items: OpsItem[]; warehouses: OpsWarehouse[]; stock: Record<string, number> };
}) {
  return (
    <DataTable
      tableKey="apd-pengajuan"
      columns={REQUEST_COLUMNS}
      rows={rows}
      rowKey={(r) => r.id}
      numberOffset={(page - 1) * size}
      rowHref={(r) => `/apd/pengajuan/${r.id}`}
      emptyText="Belum ada pengajuan APD."
      emptyAction={
        <Link href="/apd/pengajuan/baru" className={buttonVariants({ size: "sm" })}>
          Ajukan APD
        </Link>
      }
      filtered={filtered}
      className="min-w-[1480px]"
      actions={(r) => {
        const approved = r.status === "approved";
        const editable = r.source === "app" && ["draft", "rejected"].includes(r.status);
        const ms = mrState(r.mrNo, r.received, r.qtyTotal);
        return (
          <span className="flex justify-end gap-1 whitespace-nowrap">
            {editable && (
              <Link href={`/apd/pengajuan/${r.id}/ubah`} className={buttonVariants({ variant: "outline", size: "xs" })}>
                <Pencil /> Edit
              </Link>
            )}
            {canManage && approved && (
              <MrButton requestId={r.id} code={r.code} current={r.mrNo} trigger={<Button size="xs" variant="outline"><MoreHorizontal /> {r.mrNo ? "Ubah MR" : "Lengkapi MR"}</Button>} />
            )}
            {canManage && approved && r.mrNo && ms !== "full" && (
              <RequestMovesSheet kind="in" trigger={<Button size="xs" variant="outline"><ArrowDownToLine /> Terima MR</Button>} defaultRequestId={r.id} {...ops} />
            )}
            {canManage && approved && r.outstanding > 0 && (
              <RequestMovesSheet kind="out" trigger={<Button size="xs"><Truck /> Kirim</Button>} defaultRequestId={r.id} {...ops} />
            )}
          </span>
        );
      }}
    />
  );
}

// ---------------------------------------------------------------- stok
const NumCol = (id: keyof StockRow & string, label: string, sort?: "asc" | "desc"): Column<StockRow> => ({
  id,
  label,
  sort,
  className: "w-24 text-right",
  cell: (r) => num(r[id] as number),
});
const STOCK_COLUMNS: Column<StockRow>[] = [
  {
    id: "kode",
    label: "Kode",
    sort: "asc",
    className: "w-28",
    cell: (r) => (
      <Link href={`/apd?tab=mutasi&barang=${r.itemId}`} title="Lihat In / Out barang ini" className="font-mono text-xs underline underline-offset-2">
        <Hl text={r.code} />
      </Link>
    ),
  },
  {
    id: "barang",
    label: "Barang",
    sort: "asc",
    className: "min-w-52",
    cell: (r) => (
      <>
        <Hl text={r.name} />
        <small className={muted}>
          <Hl text={r.typeName} />
          {r.brand && <> · <Hl text={r.brand} /></>}
          {r.size && <> · <Hl text={r.size} /></>}
          {!r.isActive && " · nonaktif"}
        </small>
      </>
    ),
  },
  NumCol("opening", "Stok awal"),
  NumCol("inQty", "Masuk"),
  NumCol("outQty", "Keluar"),
  NumCol("returnQty", "Kembali"),
  NumCol("adjustQty", "Penyesuaian"),
  {
    id: "stok",
    label: "Stok",
    sort: "asc",
    className: "w-24 text-right",
    cell: (r) => (
      <span className={cn("font-semibold tabular-nums", r.stock < 0 && "text-red-700 dark:text-red-400")}>
        {formatNumber(r.stock)} <small className="font-normal text-muted-foreground">{r.uom}</small>
      </span>
    ),
  },
  {
    id: "status",
    label: "Status",
    className: "w-36 whitespace-nowrap text-xs",
    cell: (r) =>
      r.stock < 0 ? (
        <span className="font-medium text-red-700 dark:text-red-400">Minus: cek opname</span>
      ) : r.stock === 0 ? (
        <span className="font-medium text-amber-700 dark:text-amber-400">Kosong</span>
      ) : r.minStock > 0 && r.stock < r.minStock ? (
        <span className="font-medium text-amber-700 dark:text-amber-400">Di bawah min. {r.minStock}</span>
      ) : (
        <span className="text-green-700 dark:text-green-400">Tersedia</span>
      ),
  },
  {
    id: "os",
    label: "OS pengajuan",
    sort: "desc",
    className: "w-28 text-right",
    cell: (r) => <span className={cn("tabular-nums", r.outstanding > Math.max(r.stock, 0) && "font-semibold text-red-700 dark:text-red-400")}>{formatNumber(r.outstanding)}</span>,
  },
  { id: "terakhir", label: "In / Out terakhir", sort: "desc", className: "w-32 whitespace-nowrap text-muted-foreground", cell: (r) => (r.lastMoveOn ? formatDate(r.lastMoveOn) : "-") },
];

export function StockTable({ rows, page, size, filtered }: { rows: StockRow[]; page: number; size: number; filtered: boolean }) {
  return (
    <DataTable
      tableKey="apd-stok"
      columns={STOCK_COLUMNS}
      rows={rows}
      rowKey={(r) => r.itemId}
      numberOffset={(page - 1) * size}
      rowHref={(r) => `/apd?tab=mutasi&barang=${r.itemId}`}
      rowClassName={(r) => (!r.isActive ? "opacity-60" : undefined)}
      emptyText="Belum ada barang APD."
      filtered={filtered}
      className="min-w-[1180px]"
    />
  );
}

// ---------------------------------------------------------------- in / out
const MOVE_COLUMNS: Column<MoveRow>[] = [
  { id: "tanggal", label: "Tanggal", sort: "desc", className: "w-28 whitespace-nowrap tabular-nums", cell: (m) => formatDate(m.movedOn) },
  {
    id: "jenis",
    label: "Jenis",
    sort: "asc",
    className: "w-32",
    cell: (m) => (
      <>
        <StatusBadge value={m.kind} map={MOVE_KIND} />
        {m.voidedAt && <span className="mt-1 block text-[11px] font-medium text-red-700 dark:text-red-400">Dibatalkan</span>}
      </>
    ),
  },
  {
    id: "barang",
    label: "Barang",
    className: "min-w-48",
    cell: (m) => (
      <>
        <span className="font-mono text-xs">
          <Hl text={m.itemCode} />
        </span>
        <span className="block text-xs">
          <Hl text={m.itemName} />
        </span>
      </>
    ),
  },
  {
    id: "qty",
    label: "Qty",
    sort: "desc",
    className: "w-20 text-right tabular-nums",
    cell: (m) => `${m.kind === "out" ? "−" : m.qty > 0 ? "+" : ""}${formatNumber(Math.abs(m.qty))}`,
  },
  {
    id: "penerima",
    label: "Penerima / tujuan",
    className: "min-w-44",
    cell: (m) => (
      <>
        {m.employeeId ? (
          <Link href={`/manpower/${m.employeeId}`} className="underline underline-offset-2">
            <Hl text={m.recipient} />
          </Link>
        ) : m.recipient ? (
          <Hl text={m.recipient} />
        ) : (
          "-"
        )}
        {m.destSite && <small className={muted}>{m.destSite}</small>}
        {m.requestId && (
          <Link href={`/apd/pengajuan/${m.requestId}`} className="block text-xs underline underline-offset-2">
            {m.requestCode}
          </Link>
        )}
      </>
    ),
  },
  { id: "ref", label: "No ref", className: "w-32 text-xs", cell: (m) => (m.refNo ? <Hl text={m.refNo} /> : "-") },
  { id: "pic", label: "PIC", className: "w-32 text-xs", cell: (m) => (m.pic ? <Hl text={m.pic} /> : "-") },
  { id: "gudang", label: "Gudang", className: "w-36 text-xs", cell: (m) => m.warehouse },
  {
    id: "catatan",
    label: "Catatan",
    className: "min-w-48 text-xs text-muted-foreground",
    cell: (m) => (
      <>
        {m.voidedAt ? `Alasan batal: ${m.voidReason ?? "-"}` : <Hl text={m.note} />}
        {m.source === "import" && <span className="ml-1 rounded border px-1 text-[10px]">Excel</span>}
      </>
    ),
  },
];

export function MovesTable({ rows, page, size, filtered, canManage }: { rows: MoveRow[]; page: number; size: number; filtered: boolean; canManage: boolean }) {
  return (
    <DataTable
      tableKey="apd-mutasi"
      columns={MOVE_COLUMNS}
      rows={rows}
      rowKey={(m) => m.id}
      numberOffset={(page - 1) * size}
      rowClassName={(m) => (m.voidedAt ? "text-muted-foreground [&_td]:line-through [&_td]:decoration-1" : undefined)}
      emptyText="Belum ada transaksi In / Out."
      filtered={filtered}
      className="min-w-[1240px]"
      actions={
        canManage
          ? (m) =>
              !m.voidedAt ? (
                <VoidMoveButton id={m.id} label={`${MOVE_KIND[m.kind as keyof typeof MOVE_KIND]?.label ?? m.kind} ${m.itemCode} ${formatDate(m.movedOn)}`} />
              ) : null
          : undefined
      }
    />
  );
}

// ---------------------------------------------------------------- matrix APD (jenis)
const TYPE_COLUMNS: Column<ApdType>[] = [
  {
    id: "nama",
    label: "Jenis APD",
    sort: "asc",
    className: "min-w-52",
    cell: (t) => (
      <>
        <span className="font-medium">
          <Hl text={t.name} />
        </span>
        {t.spec && (
          <small className={muted}>
            <Hl text={t.spec} />
          </small>
        )}
      </>
    ),
  },
  {
    id: "periodik",
    label: "Periodik penggantian",
    sort: "asc",
    className: "min-w-52",
    cell: (t) => (
      <>
        <Hl text={t.intervalLabel ?? intervalText(t.intervalDays)} />
        <small className={muted}>{t.tracked ? `${intervalText(t.intervalDays)} · jatuh tempo dilacak` : "Tidak dilacak (habis pakai / tanpa periodik)"}</small>
      </>
    ),
  },
  { id: "peringatan", label: "Peringatan", sort: "asc", className: "w-28 tabular-nums", cell: (t) => (t.tracked ? `${t.warnDays} hari` : "-") },
  { id: "ukuran", label: "Ukuran", className: "w-44", cell: (t) => SIZE_KIND_LABELS[t.sizeKind as keyof typeof SIZE_KIND_LABELS] ?? t.sizeKind },
  {
    id: "keterangan",
    label: "Keterangan",
    className: "min-w-52 text-muted-foreground",
    cell: (t) => (
      <>
        {t.note ? <Hl text={t.note} /> : "-"}
        {!t.isActive && " (nonaktif)"}
      </>
    ),
  },
];

export function TypesTable({ rows, page, size, filtered, canPolicy }: { rows: ApdType[]; page: number; size: number; filtered: boolean; canPolicy: boolean }) {
  return (
    <DataTable
      tableKey="apd-matrix"
      columns={TYPE_COLUMNS}
      rows={rows}
      rowKey={(t) => t.id}
      numberOffset={(page - 1) * size}
      rowClassName={(t) => (!t.isActive ? "opacity-60" : undefined)}
      emptyText="Belum ada jenis APD."
      filtered={filtered}
      className="min-w-[900px]"
      actions={canPolicy ? (t) => <ApdTypeSheet trigger={<Button size="icon-sm" variant="ghost" aria-label={`Ubah ${t.name}`}><Pencil /></Button>} type={t} /> : undefined}
    />
  );
}

// ---------------------------------------------------------------- barang
const ITEM_COLUMNS: Column<ItemRow>[] = [
  { id: "kode", label: "Kode", sort: "asc", className: "w-28 font-mono text-xs", cell: (i) => <Hl text={i.code} /> },
  {
    id: "nama",
    label: "Nama",
    sort: "asc",
    className: "min-w-52 font-medium",
    cell: (i) => (
      <>
        <Hl text={i.name} />
        {!i.isActive && <small className="ml-1 font-normal text-muted-foreground">(nonaktif)</small>}
      </>
    ),
  },
  { id: "jenis", label: "Jenis", sort: "asc", className: "w-40", cell: (i) => i.typeName },
  { id: "merek", label: "Merek", className: "w-32", cell: (i) => (i.brand ? <Hl text={i.brand} /> : "-") },
  { id: "ukuran", label: "Ukuran", className: "w-24", cell: (i) => (i.size ? <Hl text={i.size} /> : "-") },
  { id: "satuan", label: "Satuan", className: "w-20", cell: (i) => i.uom },
  { id: "min", label: "Stok min.", sort: "desc", className: "w-24 text-right", cell: (i) => num(i.minStock) },
];

export function ItemsTable({ rows, page, size, filtered, canManage, types }: { rows: ItemRow[]; page: number; size: number; filtered: boolean; canManage: boolean; types: SelectOption[] }) {
  return (
    <DataTable
      tableKey="apd-barang"
      columns={ITEM_COLUMNS}
      rows={rows}
      rowKey={(i) => i.id}
      numberOffset={(page - 1) * size}
      rowHref={(i) => `/apd?tab=stok&q=${encodeURIComponent(i.code)}`}
      rowClassName={(i) => (!i.isActive ? "opacity-60" : undefined)}
      emptyText="Belum ada barang APD."
      filtered={filtered}
      className="min-w-[900px]"
      actions={canManage ? (i) => <ApdItemSheet trigger={<Button size="icon-sm" variant="ghost" aria-label={`Ubah ${i.code}`}><Pencil /></Button>} item={i} types={types} /> : undefined}
    />
  );
}
