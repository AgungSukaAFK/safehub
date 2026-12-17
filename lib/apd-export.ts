// Ekspor Excel Monitoring APD (HANYA server). SATU sumber dengan tab /apd: filter, cari, dan urut memakai parser + loader yang
// sama (lib/apd.ts), hanya tanpa halaman. `mode=semua` = tanpa filter dan semua site dalam akses. Workbook lengkap = semua sheet
// (mirip Excel "Monitoring APD": Ringkasan, Pengajuan + Rincian (MTR MR), Stok, Stok per Gudang, In / Out, APD Karyawan, Matrix, Barang).
import "server-only";
import type { FilterChip } from "@/components/list/filter-panel";
import {
  getApdSummary,
  getStockByWarehouse,
  holdingChips,
  holdingMatrix,
  itemChips,
  listApdItems,
  listApdTypes,
  listHoldings,
  listOpenPlans,
  listRequests,
  listWarehouses,
  moveChips,
  pageItems,
  pageMoves,
  stockWarehouses,
  type LedgerScope,
  pageRequests,
  pageStock,
  pageTypes,
  parseHoldingParams,
  parseItemParams,
  parseMoveParams,
  parseRequestParams,
  parseStockParams,
  parseTypeParams,
  requestChips,
  stockChips,
  typeChips,
  type ApdItem,
  type ApdType,
  type HoldingGroup,
  type HoldingPerson,
  type ItemRow,
  type MoveRow,
  type RequestRow,
  type StockRow,
  type Warehouse,
} from "@/lib/apd";
import {
  ACTIVE_LABELS,
  FULFILLMENT,
  intervalText,
  MOVE_KIND,
  MR_STATE,
  mrState,
  REASON_LABELS,
  REQUEST_STATUS,
  SIZE_KIND_LABELS,
  SOURCE_LABELS,
  type MoveKind,
  type Reason,
} from "@/lib/apd-rules";
import type { ExcelColumn, ExcelSheet } from "@/lib/excel";
import { formatDate, formatDateTime } from "@/lib/format";
import type { SearchParams } from "@/lib/search-params";
import type { SiteChoice } from "@/lib/site-types";
import type { ServerClient } from "@/lib/supabase/server";

export const APD_EXPORT_TABS = ["pengajuan", "stok", "mutasi", "karyawan", "periodik", "barang", "lengkap"] as const;
export type ApdExportTab = (typeof APD_EXPORT_TABS)[number];
export const APD_EXPORT_MAX = 20_000;
export class TooManyApdRowsError extends Error {}

// warna sel status (ARGB, sama dengan nuansa badge di layar)
const RED = "FFFEE2E2";
const AMBER = "FFFEF3C7";
const GREEN = "FFDCFCE7";
const SKY = "FFE0F2FE";
const GRAY = "FFE5E7EB";
const COLOR_FILL: Record<string, string> = { red: RED, amber: AMBER, green: GREEN, sky: SKY, blue: SKY, gray: GRAY, violet: "FFEDE9FE", orange: "FFFFEDD5" };
const fillOf = (map: Record<string, { color?: string }>, key: string | null | undefined) => (key ? COLOR_FILL[map[key]?.color ?? ""] : undefined);
const label = (map: Record<string, { label: string }>, key: string | null | undefined) => (key ? (map[key]?.label ?? key) : "");

type Ctx = { supabase: ServerClient; site: SiteChoice; siteLabel: string; types: ApdType[]; items: ApdItem[]; warehouses: Warehouse[]; siteNames: Record<string, string>; locationIds: LedgerScope };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnySheet = ExcelSheet<any>;
export type ApdExport = { title: string; sheets: AnySheet[]; filters: string; count: number; fileLabel: string };

const filterText = (chips: FilterChip[], q: string) => {
  const parts = chips.map((c) => `${c.label}: ${c.value}`);
  if (q) parts.unshift(`Cari: "${q}"`);
  return parts.length ? parts.join("; ") : "Tanpa filter";
};
const guard = (n: number) => {
  if (n > APD_EXPORT_MAX) throw new TooManyApdRowsError(`Data terlalu banyak (${n.toLocaleString("id-ID")} baris, maks. ${APD_EXPORT_MAX.toLocaleString("id-ID")}). Persempit filter lalu coba lagi.`);
};

// ---------------------------------------------------------------- kolom
const REQUEST_COLUMNS: ExcelColumn<RequestRow>[] = [
  { header: "Nomor", value: (r) => r.code },
  { header: "Tanggal diajukan", type: "date", value: (r) => r.requestedOn },
  { header: "Rencana kirim", type: "date", value: (r) => r.plannedOn },
  { header: "Karyawan", value: (r) => r.recipient },
  { header: "Jabatan", value: (r) => r.jobTitle },
  { header: "Site", value: (r) => r.site },
  { header: "Alasan", value: (r) => REASON_LABELS[r.reason as Reason] ?? r.reason },
  { header: "Status", value: (r) => label(REQUEST_STATUS, r.status), fill: (r) => fillOf(REQUEST_STATUS, r.status) },
  { header: "No MR", value: (r) => r.mrNo },
  { header: "Status MR", value: (r) => (r.status === "approved" ? label(MR_STATE, mrState(r.mrNo, r.received, r.qtyTotal)) : ""), fill: (r) => (r.status === "approved" ? fillOf(MR_STATE, mrState(r.mrNo, r.received, r.qtyTotal)) : null) },
  { header: "Jenis APD", type: "number", value: (r) => r.lines },
  { header: "Qty", type: "number", value: (r) => r.qtyTotal },
  { header: "Diterima gudang", type: "number", value: (r) => (r.status === "approved" ? r.received : null) },
  { header: "Terkirim", type: "number", value: (r) => (r.status === "approved" ? r.supplied : null) },
  { header: "OS", type: "number", value: (r) => (r.status === "approved" ? r.outstanding : null) },
  { header: "Pemenuhan", value: (r) => (r.status === "approved" ? label(FULFILLMENT, r.fulfillment) : ""), fill: (r) => (r.status === "approved" ? fillOf(FULFILLMENT, r.fulfillment) : null) },
  { header: "Lead time (hari)", type: "number", value: (r) => r.leadDays },
  { header: "Disetujui", type: "date", value: (r) => r.approvedOn },
  { header: "Dibuat", type: "datetime", value: (r) => r.createdAt },
  { header: "Sumber", value: (r) => SOURCE_LABELS[r.source as keyof typeof SOURCE_LABELS] ?? r.source },
];

type LineRow = { req: RequestRow; lineNo: number; itemCode: string; itemName: string; size: string | null; qty: number; uom: string; received: number; supplied: number; outstanding: number; lastSupplyOn: string | null; note: string | null };
/** Mirip sheet "MTR MR": satu baris per baris APD pengajuan. */
const LINE_COLUMNS: ExcelColumn<LineRow>[] = [
  { header: "Nomor", value: (r) => r.req.code },
  { header: "Baris", type: "number", value: (r) => r.lineNo },
  { header: "Tanggal MR", type: "date", value: (r) => r.req.requestedOn },
  { header: "No MR", value: (r) => r.req.mrNo },
  { header: "Item code", value: (r) => r.itemCode },
  { header: "Item name", value: (r) => r.itemName },
  { header: "Ukuran", value: (r) => r.size },
  { header: "Qty", type: "number", value: (r) => r.qty },
  { header: "UOM", value: (r) => r.uom },
  { header: "Site", value: (r) => r.req.site },
  { header: "Karyawan", value: (r) => r.req.recipient },
  { header: "Status pengajuan", value: (r) => label(REQUEST_STATUS, r.req.status), fill: (r) => fillOf(REQUEST_STATUS, r.req.status) },
  { header: "Diterima gudang", type: "number", value: (r) => (r.req.status === "approved" ? r.received : null) },
  { header: "Date supply", type: "date", value: (r) => r.lastSupplyOn },
  { header: "Qty supply", type: "number", value: (r) => (r.req.status === "approved" ? r.supplied : null) },
  { header: "OS", type: "number", value: (r) => (r.req.status === "approved" ? r.outstanding : null) },
  {
    header: "Status",
    value: (r) => (r.req.status !== "approved" ? "" : r.outstanding <= 0 ? "Close" : "Open"),
    fill: (r) => (r.req.status !== "approved" ? null : r.outstanding <= 0 ? GREEN : AMBER),
  },
  { header: "Remark", value: (r) => r.note },
];

const stockState = (r: StockRow) => (r.stock <= 0 ? "Kosong" : r.minStock > 0 && r.stock < r.minStock ? "Di bawah minimum" : "Tersedia");
const STOCK_COLUMNS: ExcelColumn<StockRow>[] = [
  { header: "Item code", value: (r) => r.code },
  { header: "Item name", value: (r) => r.name },
  { header: "Jenis APD", value: (r) => r.typeName },
  { header: "Brand", value: (r) => r.brand },
  { header: "Ukuran", value: (r) => r.size },
  { header: "UOM", value: (r) => r.uom },
  { header: "SO (stok awal)", type: "number", value: (r) => r.opening },
  { header: "IN", type: "number", value: (r) => r.inQty },
  { header: "OUT", type: "number", value: (r) => r.outQty },
  { header: "Retur", type: "number", value: (r) => r.returnQty },
  { header: "Penyesuaian", type: "number", value: (r) => r.adjustQty },
  { header: "Stock", type: "number", value: (r) => r.stock, fill: (r) => (r.stock < 0 ? RED : null) },
  { header: "Stok minimum", type: "number", value: (r) => r.minStock },
  { header: "Status", value: stockState, fill: (r) => ({ Kosong: RED, "Di bawah minimum": AMBER, Tersedia: GREEN })[stockState(r)] },
  { header: "OS MR", type: "number", value: (r) => r.outstanding },
  { header: "Terakhir bergerak", type: "date", value: (r) => r.lastMoveOn },
  { header: "Barang", value: (r) => (r.isActive ? "Aktif" : "Nonaktif") },
];

const MOVE_COLUMNS: ExcelColumn<MoveRow>[] = [
  { header: "Date", type: "date", value: (r) => r.movedOn },
  { header: "Jenis", value: (r) => MOVE_KIND[r.kind as MoveKind]?.label ?? r.kind, fill: (r) => (r.voidedAt ? GRAY : fillOf(MOVE_KIND, r.kind)) },
  { header: "Gudang", value: (r) => r.warehouse },
  { header: "No PR/MR/BAST", value: (r) => r.refNo },
  { header: "Item code", value: (r) => r.itemCode },
  { header: "Item name", value: (r) => r.itemName },
  { header: "Qty", type: "number", value: (r) => (r.kind === "out" ? -r.qty : r.qty) },
  { header: "UOM", value: (r) => r.uom },
  { header: "Saldo sebelum", type: "number", value: (r) => r.balance?.before ?? null },
  { header: "Saldo sesudah", type: "number", value: (r) => r.balance?.after ?? null, fill: (r) => (r.balance && r.balance.after < 0 ? RED : null) },
  { header: "PIC", value: (r) => r.pic },
  { header: "Site tujuan", value: (r) => r.destSite },
  { header: "Karyawan / penerima", value: (r) => r.recipient },
  { header: "Pengajuan", value: (r) => r.requestCode },
  { header: "Remark", value: (r) => r.note },
  { header: "Sumber", value: (r) => SOURCE_LABELS[r.source as keyof typeof SOURCE_LABELS] ?? r.source },
  { header: "Status", value: (r) => (r.voidedAt ? "Dibatalkan" : "Berlaku"), fill: (r) => (r.voidedAt ? RED : null) },
  { header: "Alasan batal", value: (r) => r.voidReason },
  { header: "Dibatalkan oleh", value: (r) => r.voidedBy },
  { header: "Dicatat oleh", value: (r) => r.createdBy },
  { header: "Waktu dicatat", value: (r) => formatDateTime(r.createdAt) },
  { header: "Jumlah koreksi", type: "number", value: (r) => r.corrections },
];

const TYPE_COLUMNS: ExcelColumn<ApdType>[] = [
  { header: "Item APD", value: (t) => t.name },
  { header: "Spesifikasi / standar", value: (t) => t.spec },
  { header: "Masa periodik", value: (t) => t.intervalLabel ?? intervalText(t.intervalDays) },
  { header: "Periodik (hari)", type: "number", value: (t) => t.intervalDays },
  { header: "Jatuh tempo", value: (t) => (t.tracked ? "Dilacak" : "Tidak dilacak") },
  { header: "Peringatan MR (hari)", type: "number", value: (t) => (t.tracked ? t.warnDays : null) },
  { header: "Ukuran", value: (t) => SIZE_KIND_LABELS[t.sizeKind as keyof typeof SIZE_KIND_LABELS] ?? t.sizeKind },
  { header: "Keterangan", value: (t) => t.note },
  { header: "Status", value: (t) => (t.isActive ? ACTIVE_LABELS.aktif : ACTIVE_LABELS.nonaktif), fill: (t) => (t.isActive ? null : GRAY) },
];

const ITEM_COLUMNS: ExcelColumn<ItemRow>[] = [
  { header: "Item code", value: (i) => i.code },
  { header: "Item name", value: (i) => i.name },
  { header: "Jenis APD", value: (i) => i.typeName },
  { header: "Brand", value: (i) => i.brand },
  { header: "Ukuran", value: (i) => i.size },
  { header: "UOM", value: (i) => i.uom },
  { header: "Stok minimum", type: "number", value: (i) => i.minStock },
  { header: "Status", value: (i) => (i.isActive ? ACTIVE_LABELS.aktif : ACTIVE_LABELS.nonaktif), fill: (i) => (i.isActive ? null : GRAY) },
];

// Matriks APD Karyawan: grup kolom per jenis (seperti sheet "Populasi Manpower"); status Expired / MR / On Time berwarna.
const MATRIX_LABEL: Record<string, string> = { expired: "Expired", due_soon: "MR", ok: "On Time" };
const MATRIX_FILL: Record<string, string> = { expired: RED, due_soon: AMBER, ok: GREEN };
type PersonRow = HoldingPerson & { no: number; plans: string };
function holdingColumns(groups: HoldingGroup[]): ExcelColumn<PersonRow>[] {
  const cols: ExcelColumn<PersonRow>[] = [
    { header: "No", type: "number", value: (e) => e.no },
    { header: "Nama", value: (e) => e.name },
    { header: "NRP", value: (e) => e.code },
    { header: "Site", value: (e) => e.site },
    { header: "Jabatan", value: (e) => e.jobTitle },
    { header: "Terdekat (hari)", type: "number", value: (e) => (Number.isFinite(e.nearest) ? e.nearest : null), fill: (e) => (e.nearest < 0 ? RED : e.worst === 1 ? AMBER : null) },
  ];
  for (const g of groups) {
    const cell = (e: PersonRow) => e.cells.get(g.code);
    if (g.sizeLabel) cols.push({ group: g.name, header: g.sizeLabel, value: (e) => cell(e)?.size });
    if (g.qty) cols.push({ group: g.name, header: "QTY", type: "number", value: (e) => cell(e)?.lastQty });
    cols.push(
      { group: g.name, header: "Supply", type: "date", value: (e) => cell(e)?.lastOn },
      { group: g.name, header: "Duedate", type: "date", value: (e) => cell(e)?.nextDue },
      { group: g.name, header: "Days Left", type: "number", value: (e) => cell(e)?.daysLeft, fill: (e) => MATRIX_FILL[cell(e)?.state ?? ""] },
      { group: g.name, header: "Status", value: (e) => MATRIX_LABEL[cell(e)?.state ?? ""] ?? "", fill: (e) => MATRIX_FILL[cell(e)?.state ?? ""] },
    );
  }
  cols.push({ header: "Pengajuan / Rencana kirim", value: (e) => e.plans });
  return cols;
}

// ---------------------------------------------------------------- pembangun per tab
async function requestsExport(c: Ctx, sp: SearchParams): Promise<{ rows: RequestRow[]; lines: LineRow[]; chips: FilterChip[]; q: string }> {
  const p = parseRequestParams(sp);
  const all = await listRequests(c.supabase, p, c.site, APD_EXPORT_MAX + 1);
  guard(all.length);
  const rows = pageRequests(all, { ...p, page: 1, size: APD_EXPORT_MAX }).rows;
  const ids = rows.map((r) => r.id);
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 150) chunks.push(ids.slice(i, i + 150));
  const [lineRes, progRes] = await Promise.all([
    Promise.all(chunks.map((ch) => c.supabase.from("apd_request_lines").select("id, request_id, line_no, type_id, item_id, size, qty, note").in("request_id", ch))),
    Promise.all(chunks.map((ch) => c.supabase.from("apd_request_line_progress").select("line_id, received, supplied, outstanding, last_supply_on").in("request_id", ch))),
  ]);
  const prog = new Map(progRes.flatMap((r) => r.data ?? []).map((x) => [x.line_id, x]));
  const byReq = new Map<string, NonNullable<(typeof lineRes)[number]["data"]>>();
  for (const l of lineRes.flatMap((r) => r.data ?? [])) byReq.set(l.request_id, [...(byReq.get(l.request_id) ?? []), l]);
  const items = new Map(c.items.map((i) => [i.id, i]));
  const types = new Map(c.types.map((t) => [t.id, t]));
  const lines: LineRow[] = rows.flatMap((req) =>
    (byReq.get(req.id) ?? [])
      .sort((a, b) => a.line_no - b.line_no)
      .map((l) => {
        const it = l.item_id ? items.get(l.item_id) : undefined;
        const g = prog.get(l.id);
        return {
          req,
          lineNo: l.line_no,
          itemCode: it?.code ?? "",
          itemName: it?.name ?? types.get(l.type_id)?.name ?? "-",
          size: l.size ?? it?.size ?? null,
          qty: l.qty,
          uom: it?.uom ?? "",
          received: g?.received ?? 0,
          supplied: g?.supplied ?? 0,
          outstanding: g?.outstanding ?? l.qty,
          lastSupplyOn: g?.last_supply_on ?? null,
          note: l.note,
        };
      }),
  );
  return { rows, lines, chips: requestChips(p), q: p.q };
}

async function stockExport(c: Ctx, sp: SearchParams) {
  const p = parseStockParams(sp, { warehouses: c.warehouses.map((w) => w.id), types: c.types.map((t) => t.id) });
  const [{ rows }, by] = await Promise.all([pageStock(c.supabase, { ...p, page: 1, size: APD_EXPORT_MAX }), getStockByWarehouse(c.supabase)]);
  // sama dengan tab Stok: kolom per gudang hanya saat tidak difilter satu gudang
  const perWarehouse = (p.warehouse ? [] : stockWarehouses(c.warehouses, by, c.locationIds)).map(
    (w): ExcelColumn<StockRow> => ({
      header: `Stok ${w.name}`,
      type: "number",
      value: (r) => by[`${w.id}|${r.itemId}`] ?? null,
      fill: (r) => ((by[`${w.id}|${r.itemId}`] ?? 0) < 0 ? RED : null),
    }),
  );
  const at = STOCK_COLUMNS.findIndex((x) => x.header === "Stock");
  const columns = [...STOCK_COLUMNS.slice(0, at), ...perWarehouse, ...STOCK_COLUMNS.slice(at)];
  const chips = stockChips(p, { warehouses: new Map(c.warehouses.map((w) => [w.id, w.name])), types: new Map(c.types.map((t) => [t.id, t.name])) });
  return { rows, columns, chips, q: p.q, warehouse: p.warehouse ? (c.warehouses.find((w) => w.id === p.warehouse)?.name ?? "-") : "Semua gudang" };
}

async function movesExport(c: Ctx, sp: SearchParams) {
  const p = parseMoveParams(sp);
  const size = 1000; // batas baris PostgREST per permintaan
  const first = await pageMoves(c.supabase, { ...p, page: 1, size }, c.site, c.locationIds);
  guard(first.total);
  const pages = Math.ceil(first.total / size);
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => pageMoves(c.supabase, { ...p, page: i + 2, size }, c.site, c.locationIds)));
  const rows = [first, ...rest].flatMap((x) => x.rows);
  const chips = moveChips(p, { items: new Map(c.items.map((i) => [i.id, `${i.code} · ${i.name}`])), warehouses: new Map(c.warehouses.map((w) => [w.id, w.name])) });
  return { rows, chips, q: p.q };
}

async function holdingsExport(c: Ctx, sp: SearchParams) {
  const p = parseHoldingParams(sp);
  const [raw, plans] = await Promise.all([listHoldings(c.supabase, c.site, { state: "semua", q: "" }), listOpenPlans(c.supabase, c.site)]);
  const { people, groups } = holdingMatrix(raw, c.types, c.siteNames, p);
  const rows: PersonRow[] = people.map((e, i) => ({
    ...e,
    no: i + 1,
    plans: (plans.get(e.id) ?? []).map((x) => (x.plannedOn ? `${x.code} (rencana ${formatDate(x.plannedOn)})` : `${x.code} (${label(REQUEST_STATUS, x.status)})`)).join("; "),
  }));
  return { rows, columns: holdingColumns(groups), chips: holdingChips(p, new Map(c.types.map((t) => [t.code, t.name]))), q: p.q };
}

function typesExport(c: Ctx, sp: SearchParams) {
  const p = parseTypeParams(sp);
  return { rows: pageTypes(c.types, { ...p, page: 1, size: APD_EXPORT_MAX }).rows, chips: typeChips(p), q: p.q };
}
function itemsExport(c: Ctx, sp: SearchParams) {
  const p = parseItemParams(sp, c.types.map((t) => t.id));
  return { rows: pageItems(c.items, c.types, { ...p, page: 1, size: APD_EXPORT_MAX }).rows, chips: itemChips(p, new Map(c.types.map((t) => [t.id, t.name]))), q: p.q };
}

/** Stok per barang × gudang (hanya workbook lengkap). */
async function stockByWarehouseSheet(c: Ctx): Promise<AnySheet> {
  const by = await getStockByWarehouse(c.supabase);
  const whs = c.warehouses.filter((w) => w.isActive || c.items.some((i) => (by[`${w.id}|${i.id}`] ?? 0) !== 0));
  type R = ApdItem;
  const cols: ExcelColumn<R>[] = [
    { header: "Item code", value: (i) => i.code },
    { header: "Item name", value: (i) => i.name },
    ...whs.map((w): ExcelColumn<R> => ({ group: "Stok per gudang", header: w.name, type: "number", value: (i) => by[`${w.id}|${i.id}`] ?? 0, fill: (i) => ((by[`${w.id}|${i.id}`] ?? 0) < 0 ? RED : null) })),
    { header: "Total", type: "number", value: (i) => whs.reduce((s, w) => s + (by[`${w.id}|${i.id}`] ?? 0), 0) },
  ];
  return { name: "Stok per Gudang", columns: cols, rows: c.items.filter((i) => i.isActive), freezeColumns: 2 };
}

async function loadCtx(supabase: ServerClient, site: SiteChoice, siteLabel: string, siteNames: Record<string, string>, locationIds: LedgerScope): Promise<Ctx> {
  const [types, items, warehouses] = await Promise.all([listApdTypes(supabase), listApdItems(supabase), listWarehouses(supabase, true)]);
  return { supabase, site, siteLabel, types, items, warehouses, siteNames, locationIds };
}

/**
 * Bangun sheet ekspor. `mode = "semua"` → tanpa filter (sp kosong) dan semua site dalam akses; `lengkap` selalu tanpa filter
 * tab, tetapi ikut pilihan site (kecuali mode semua).
 */
export async function buildApdExport(
  supabase: ServerClient,
  tab: ApdExportTab,
  sp: SearchParams,
  scope: { site: SiteChoice; siteLabel: string; siteNames: Record<string, string>; locationIds: LedgerScope },
): Promise<ApdExport> {
  const c = await loadCtx(supabase, scope.site, scope.siteLabel, scope.siteNames, scope.locationIds);
  if (tab === "pengajuan") {
    const r = await requestsExport(c, sp);
    return {
      title: `Pengajuan APD · ${c.siteLabel}`,
      fileLabel: "Pengajuan_APD",
      sheets: [
        { name: "Pengajuan", columns: REQUEST_COLUMNS, rows: r.rows, freezeColumns: 1 },
        { name: "Rincian APD (MTR MR)", columns: LINE_COLUMNS, rows: r.lines, freezeColumns: 1 },
      ],
      filters: filterText(r.chips, r.q),
      count: r.rows.length,
    };
  }
  if (tab === "stok") {
    const r = await stockExport(c, sp);
    return { title: `Stok APD · ${r.warehouse}`, fileLabel: "Stok_APD", sheets: [{ name: "Stok", columns: r.columns, rows: r.rows, freezeColumns: 2 }], filters: filterText(r.chips, r.q), count: r.rows.length };
  }
  if (tab === "mutasi") {
    const r = await movesExport(c, sp);
    return { title: `In / Out APD · ${c.siteLabel}`, fileLabel: "In_Out_APD", sheets: [{ name: "In - Out", columns: MOVE_COLUMNS, rows: r.rows }], filters: filterText(r.chips, r.q), count: r.rows.length };
  }
  if (tab === "karyawan") {
    const r = await holdingsExport(c, sp);
    return { title: `APD Karyawan · ${c.siteLabel}`, fileLabel: "APD_Karyawan", sheets: [{ name: "APD Karyawan", columns: r.columns, rows: r.rows, freezeColumns: 2 }], filters: filterText(r.chips, r.q), count: r.rows.length };
  }
  if (tab === "periodik") {
    const r = typesExport(c, sp);
    return { title: "Matrix APD", fileLabel: "Matrix_APD", sheets: [{ name: "Matrix APD", columns: TYPE_COLUMNS, rows: r.rows }], filters: filterText(r.chips, r.q), count: r.rows.length };
  }
  if (tab === "barang") {
    const r = itemsExport(c, sp);
    return { title: "Barang APD", fileLabel: "Barang_APD", sheets: [{ name: "Master Barang APD", columns: ITEM_COLUMNS, rows: r.rows }], filters: filterText(r.chips, r.q), count: r.rows.length };
  }

  // workbook lengkap: semua sheet tanpa filter tab
  const none: SearchParams = {};
  const [summary, req, stock, byWh, moves, hold] = await Promise.all([
    getApdSummary(supabase, c.site),
    requestsExport(c, none),
    stockExport(c, none),
    stockByWarehouseSheet(c),
    movesExport(c, none),
    holdingsExport(c, none),
  ]);
  type KV = [string, string | number];
  const summaryRows: KV[] = [
    ["Site", c.siteLabel],
    ["Stok tersedia (semua gudang)", summary.stockTotal],
    ["Kode barang aktif", summary.itemsActive],
    ["Barang kosong", summary.itemsEmpty],
    ["Barang minus (perlu stock opname)", summary.itemsNegative],
    ["Di bawah stok minimum", summary.itemsBelowMin],
    ["Pengajuan menunggu approval", summary.requestsPending],
    ["Pengajuan belum terpenuhi", summary.requestsOpen],
    ["Unit outstanding (OS)", summary.outstandingQty],
    ["Rata-rata lead time (hari, 90 hari terakhir)", summary.leadDaysAvg ?? "Belum tersedia"],
    ["APD karyawan lewat jatuh tempo", summary.holdingsExpired],
    ["APD karyawan segera jatuh tempo (MR)", summary.holdingsDueSoon],
    ["APD keluar 30 hari terakhir (unit)", summary.out30d],
  ];
  const items = pageItems(c.items, c.types, { q: "", types: [], active: [], sort: { key: "kode", dir: "asc", isDefault: true }, page: 1, size: APD_EXPORT_MAX }).rows;
  return {
    title: `Monitoring APD (lengkap) · ${c.siteLabel}`,
    fileLabel: "Monitoring_APD",
    sheets: [
      {
        name: "Ringkasan",
        columns: [
          { header: "Ringkasan", value: (r: KV) => r[0] },
          { header: "Nilai", value: (r: KV) => r[1] },
        ],
        rows: summaryRows,
      },
      { name: "Pengajuan", columns: REQUEST_COLUMNS, rows: req.rows, freezeColumns: 1 },
      { name: "MTR MR", columns: LINE_COLUMNS, rows: req.lines, freezeColumns: 1 },
      { name: "Update Stock", columns: STOCK_COLUMNS, rows: stock.rows, freezeColumns: 2 },
      byWh,
      { name: "IN", columns: MOVE_COLUMNS, rows: moves.rows.filter((m) => m.kind === "in") },
      { name: "OUT", columns: MOVE_COLUMNS, rows: moves.rows.filter((m) => m.kind === "out") },
      { name: "RETUR", columns: MOVE_COLUMNS, rows: moves.rows.filter((m) => m.kind === "return") },
      { name: "SO & Penyesuaian", columns: MOVE_COLUMNS, rows: moves.rows.filter((m) => m.kind === "opening" || m.kind === "adjust") },
      { name: "Populasi Manpower", columns: hold.columns, rows: hold.rows, freezeColumns: 2 },
      { name: "Matrix APD", columns: TYPE_COLUMNS, rows: c.types },
      { name: "Master Barang APD", columns: ITEM_COLUMNS, rows: items },
    ],
    filters: "Semua data (tanpa filter tab)",
    count: req.rows.length + stock.rows.length + moves.rows.length + hold.rows.length,
  };
}
