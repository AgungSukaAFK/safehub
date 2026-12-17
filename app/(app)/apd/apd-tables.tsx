"use client";

// Tabel tab /apd dengan kit list (cari ke DB/loader, filter berchip, urut, halaman). Kolom di client (urutan bisa digeser),
// data & chip disusun server (lib/apd.ts). Semua kontrol di dalam ApdListShell → <ListProvider keep={["tab"]}> supaya Reset
// filter tidak keluar dari tab.
import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowDownToLine, History, MoreHorizontal, PackageCheck, Pencil, Truck } from "lucide-react";
import { ActivityLogDialog } from "@/components/detail/activity-log-dialog";
import { StatusBadge } from "@/components/detail/status-badge";
import { DataTable, type Column } from "@/components/list/data-table";
import { ExcelDownloadMenu } from "@/components/list/excel-download-menu";
import { FilterPanel, type FilterChip } from "@/components/list/filter-panel";
import { ListPendingBar, ListProvider } from "@/components/list/list-context";
import { ListSearchInput } from "@/components/list/list-search-input";
import { ListToolbar } from "@/components/list/list-toolbar";
import { Hl } from "@/components/list/search-highlight";
import { TablePaginationFooter } from "@/components/list/table-pagination-footer";
import type { SelectOption } from "@/components/form/searchable-select";
import { Button, buttonVariants } from "@/components/ui/button";
import type { ApdType, ItemRow, MoveRow, OpsRequest, RequestRow, StockRow } from "@/lib/apd";
import { APD_ITEM_FIELD_LABELS, APD_TYPE_FIELD_LABELS, FULFILLMENT, intervalText, MOVE_KIND, MR_STATE, mrState, REASON_LABELS, REQUEST_STATUS, SIZE_KIND_LABELS, type Reason } from "@/lib/apd-rules";
import { formatDate, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { countApdExportAction } from "./actions";
import { ApdItemSheet, ApdTypeSheet, MoveEditSheet, VoidMoveButton, type MoveEditOptions } from "./apd-sheets";
import { MoveHistoryButton, MoveTrace } from "./move-history";
import { StockAdjustSheet, type AdjustWarehouse } from "./stock-adjust-sheet";
import { StockDetailDialog, type StockWarehouse } from "./stock-detail-dialog";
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
  exportTab,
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
  /** tab ekspor Excel (route /apd/ekspor); kosong = tanpa tombol unduh */
  exportTab?: string;
  children: ReactNode;
}) {
  return (
    <ListProvider keep={["tab"]}>
      <div className="space-y-3">
        <ListToolbar>
          <ListSearchInput placeholder={search.placeholder} searchableFields={search.fields} advanced hotkey />
          {exportTab && (
            <ExcelDownloadMenu itemLabel={itemLabel} filteredCount={total} countAll={() => countApdExportAction(exportTab)} exportPath="/apd/ekspor" extraParams={{ tab: exportTab }} />
          )}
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
          {r.jobTitle ? <Hl text={r.jobTitle} /> : r.source === "import" ? "Data lama Excel" : "-"} · {r.lines} jenis
        </small>
      </>
    ),
  },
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
      className="min-w-[1300px]"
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
const ITEM_COLUMN: Column<StockRow> = {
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
  };
const STOCK_REST: Column<StockRow>[] = [
  NumCol("opening", "Stok awal"),
  NumCol("inQty", "Masuk"),
  NumCol("outQty", "Keluar"),
  NumCol("returnQty", "Kembali"),
  NumCol("adjustQty", "Penyesuaian"),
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
/** Kode (tombol pembuka modal) · Barang · satu kolom per gudang · Stok · rincian. `warehouses` kosong = sedang difilter satu gudang. */
function stockColumns(onOpen: (id: string) => void, warehouses: StockWarehouse[], stock: Record<string, number>): Column<StockRow>[] {
  return [
    {
      id: "kode",
      label: "Kode",
      sort: "asc",
      className: "w-28",
      cell: (r) => (
        <button type="button" onClick={() => onOpen(r.itemId)} aria-haspopup="dialog" title="Lihat detail barang" className="cursor-pointer font-mono text-xs underline underline-offset-2">
          <Hl text={r.code} />
        </button>
      ),
    },
    ITEM_COLUMN,
    ...warehouses.map((w): Column<StockRow> => ({
      id: `gudang-${w.id}`,
      label: w.isActive ? w.name : `${w.name} (nonaktif)`,
      className: "min-w-24 text-right",
      cell: (r) => {
        const n = stock[`${w.id}|${r.itemId}`];
        if (n === undefined) return <span className="text-muted-foreground" title="Belum ada transaksi di gudang ini">-</span>;
        return <span className={cn("tabular-nums", n < 0 && "font-semibold text-red-700 dark:text-red-400")}>{formatNumber(n)}</span>;
      },
    })),
    {
      id: "stok",
      label: warehouses.length ? "Total stok" : "Stok",
      sort: "asc",
      className: "w-24 text-right",
      cell: (r) => (
        <span className={cn("font-semibold tabular-nums", r.stock < 0 && "text-red-700 dark:text-red-400")}>
          {formatNumber(r.stock)} <small className="font-normal text-muted-foreground">{r.uom}</small>
        </span>
      ),
    },
    ...STOCK_REST,
  ];
}

/** Klik barang = modal detail. `adjustWarehouses` diisi = pengelola APD (tombol Sesuaikan stok). */
export function StockTable({
  rows,
  page,
  size,
  filtered,
  warehouse,
  warehouses,
  stock,
  adjustWarehouses,
}: {
  rows: StockRow[];
  page: number;
  size: number;
  filtered: boolean;
  /** filter gudang aktif (null = semua gudang, kolom per gudang tampil) */
  warehouse: string | null;
  warehouses: StockWarehouse[];
  stock: Record<string, number>;
  adjustWarehouses?: AdjustWarehouse[];
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const columns = useMemo(() => stockColumns(setOpenId, warehouse ? [] : warehouses, stock), [warehouse, warehouses, stock]);
  return (
    <>
      <DataTable
        tableKey="apd-stok"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.itemId}
        numberOffset={(page - 1) * size}
        onRowClick={(r) => setOpenId(r.itemId)}
        rowClassName={(r) => (!r.isActive ? "opacity-60" : undefined)}
        emptyText="Belum ada barang APD."
        filtered={filtered}
        className="min-w-[1260px]"
        actions={
          adjustWarehouses
            ? (r) =>
                r.isActive ? (
                  <StockAdjustSheet
                    trigger={<Button size="xs" variant="outline" aria-label={`Sesuaikan stok ${r.code}`}><PackageCheck /> Sesuaikan</Button>}
                    item={{ id: r.itemId, code: r.code, name: r.name, uom: r.uom }}
                    warehouses={adjustWarehouses}
                    stock={stock}
                    defaultWarehouse={warehouse}
                  />
                ) : null
            : undefined
        }
      />
      <StockDetailDialog
        row={rows.find((r) => r.itemId === openId) ?? null}
        onClose={() => setOpenId(null)}
        warehouses={warehouses}
        stock={stock}
        warehouse={warehouse}
        adjustWarehouses={adjustWarehouses}
      />
    </>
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
    id: "saldo",
    label: "Saldo gudang",
    className: "w-32 text-right whitespace-nowrap tabular-nums",
    cell: (m) =>
      m.balance ? (
        <>
          <span className="text-muted-foreground">{formatNumber(m.balance.before)} → </span>
          <span className={cn("font-semibold", m.balance.after < 0 && "text-red-700 dark:text-red-400")}>{formatNumber(m.balance.after)}</span>
        </>
      ) : (
        "-"
      ),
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
  { id: "dicatat", label: "Dicatat oleh", className: "min-w-44 text-xs", cell: (m) => <MoveTrace move={m} /> },
];

export function MovesTable({
  rows,
  page,
  size,
  filtered,
  canManage,
  editOptions,
}: {
  rows: MoveRow[];
  page: number;
  size: number;
  filtered: boolean;
  canManage: boolean;
  editOptions?: MoveEditOptions;
}) {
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
      className="min-w-[1540px]"
      actions={(m) => (
        <span className="flex items-center gap-1">
          {canManage && editOptions && !m.voidedAt && (
            <MoveEditSheet move={m} options={editOptions} trigger={<Button size="icon-sm" variant="ghost" aria-label={`Ubah transaksi ${m.itemCode} ${formatDate(m.movedOn)}`}><Pencil /></Button>} />
          )}
          <MoveHistoryButton move={m} />
          {canManage && !m.voidedAt && <VoidMoveButton id={m.id} label={`${MOVE_KIND[m.kind as keyof typeof MOVE_KIND]?.label ?? m.kind} ${m.itemCode} ${formatDate(m.movedOn)}`} />}
        </span>
      )}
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
      actions={(t) => (
        <span className="flex items-center gap-1">
          {canPolicy && <ApdTypeSheet trigger={<Button size="icon-sm" variant="ghost" aria-label={`Ubah ${t.name}`}><Pencil /></Button>} type={t} />}
          <ActivityLogDialog entity="apd_types" recordId={t.id} fieldLabels={APD_TYPE_FIELD_LABELS} trigger={<Button size="icon-sm" variant="ghost" aria-label={`Riwayat perubahan ${t.name}`}><History /></Button>} />
        </span>
      )}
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
      rowHref={(i) => `/apd/stok/${i.id}`}
      rowClassName={(i) => (!i.isActive ? "opacity-60" : undefined)}
      emptyText="Belum ada barang APD."
      filtered={filtered}
      className="min-w-[900px]"
      actions={(i) => (
        <span className="flex items-center gap-1">
          {canManage && <ApdItemSheet trigger={<Button size="icon-sm" variant="ghost" aria-label={`Ubah ${i.code}`}><Pencil /></Button>} item={i} types={types} />}
          <ActivityLogDialog entity="apd_items" recordId={i.id} fieldLabels={APD_ITEM_FIELD_LABELS} trigger={<Button size="icon-sm" variant="ghost" aria-label={`Riwayat perubahan ${i.code}`}><History /></Button>} />
        </span>
      )}
    />
  );
}
