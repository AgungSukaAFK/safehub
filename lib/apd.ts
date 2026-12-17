// Monitoring APD: loader SATU sumber untuk /apd (tab), /apd/pengajuan, detail, APD saya, Beranda.
// Baca = RLS + RPC invoker (apd_summary, apd_stock_overview, apd_holdings). Spesifikasi docs/spec/fase-6-apd.md.
import "server-only";
import type { FilterChip } from "@/components/list/filter-panel";
import {
  ACTIVE_FILTERS,
  ACTIVE_LABELS,
  FULFILLMENT,
  HOLDING_FILTERS,
  HOLDING_SORTS,
  HOLDING_STATE,
  ITEM_SORTS,
  MOVE_KIND,
  MOVE_KINDS,
  MOVE_SORTS,
  MR_STATE,
  mrState,
  REASON_LABELS,
  REASONS,
  REQUEST_FILTER_LABELS,
  REQUEST_SORTS,
  REQUEST_STATUS_FILTERS,
  runningBalances,
  SIZE_KIND_LABELS,
  SIZE_KINDS,
  SOURCE_LABELS,
  SOURCES,
  STOCK_FILTER_LABELS,
  STOCK_FILTERS,
  STOCK_SORTS,
  TRACKED_FILTERS,
  TRACKED_LABELS,
  TYPE_SORTS,
  VOID_FILTERS,
  VOID_LABELS,
  type StockCtx,
} from "@/lib/apd-rules";
import { BUCKET_LAMPIRAN } from "@/lib/app-config";
import type { ApprovalStepView } from "@/lib/approval-types";
import { getPeople } from "@/lib/people";
import { formatRange } from "@/lib/format";
import { dateParam, enumParam, listParam, pageParam, pageSizeParam, sortParam, textParam, type SearchParams } from "@/lib/search-params";
import type { SiteChoice } from "@/lib/site-types";
import type { ServerClient } from "@/lib/supabase/server";
import { escapeLike, orIlikeFilter } from "@/lib/utils";
import { ilikeValue, matchesSearch, parseSearch } from "@/lib/search-query";


// ---------------------------------------------------------------- kit daftar (cari, urut, halaman) untuk tab /apd
type Sort<K extends string> = { key: K; dir: "asc" | "desc"; isDefault: boolean };
export type Paged<T> = { rows: T[]; total: number; page: number; size: number };

/** Potong satu halaman; halaman di luar jangkauan dijepit ke halaman terakhir. */
export function pageOf<T>(all: T[], page: number, size: number): Paged<T> {
  const last = Math.max(1, Math.ceil(all.length / size));
  const p = Math.min(page, last);
  return { rows: all.slice((p - 1) * size, p * size), total: all.length, page: p, size };
}
/** Urut stabil; null/kosong selalu di bawah (naik maupun turun). */
export function sortBy<T>(rows: T[], get: (r: T) => string | number | null | undefined, dir: "asc" | "desc"): T[] {
  const m = dir === "asc" ? 1 : -1;
  return rows
    .map((r, i) => ({ r, i, v: get(r) }))
    .sort((a, b) => {
      const an = a.v == null || a.v === "";
      const bn = b.v == null || b.v === "";
      if (an || bn) return an === bn ? a.i - b.i : an ? 1 : -1;
      const c = typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : String(a.v).localeCompare(String(b.v), "id", { numeric: true });
      return c ? c * m : a.i - b.i;
    })
    .map((x) => x.r);
}
/** Cari di memori dengan aturan yang sama dengan kotak cari (kata, "frasa", -kecualikan). */
export function matchesTerms(haystack: (string | null | undefined)[], q: string): boolean {
  return matchesSearch(haystack, parseSearch(q));
}
const labelsOf = <T extends string>(vals: readonly T[], labels: Record<string, string | { label: string }>) =>
  vals.map((v) => {
    const l = labels[v];
    return typeof l === "string" ? l : (l?.label ?? v);
  }).join(", ");
const uuidParam = (sp: SearchParams, k: string) => {
  const v = textParam(sp, k);
  return /^[0-9a-f-]{36}$/.test(v) ? v : null;
};
/** `.in()` dengan daftar id panjang dipecah supaya URL PostgREST tidak terlalu panjang. */
async function inChunks<T>(ids: string[], run: (chunk: string[]) => PromiseLike<{ data: T[] | null }>, size = 150): Promise<T[]> {
  const parts: string[][] = [];
  for (let i = 0; i < ids.length; i += size) parts.push(ids.slice(i, i + size));
  const res = await Promise.all(parts.map((c) => run(c)));
  return res.flatMap((r) => r.data ?? []);
}

// ---------------------------------------------------------------- ringkasan
export type ApdSummary = {
  itemsActive: number;
  itemsEmpty: number;
  itemsNegative: number;
  itemsBelowMin: number;
  stockTotal: number;
  requestsPending: number;
  requestsOpen: number;
  outstandingQty: number;
  leadDaysAvg: number | null;
  holdingsExpired: number;
  holdingsDueSoon: number;
  out30d: number;
};
export async function getApdSummary(supabase: ServerClient, site: SiteChoice): Promise<ApdSummary> {
  const { data, error } = await supabase.rpc("apd_summary", { p_location: site ?? undefined });
  if (error) throw error;
  const s = (data ?? {}) as Record<string, number | null>;
  const n = (k: string) => Number(s[k] ?? 0);
  return {
    itemsActive: n("items_active"),
    itemsEmpty: n("items_empty"),
    itemsNegative: n("items_negative"),
    itemsBelowMin: n("items_below_min"),
    stockTotal: n("stock_total"),
    requestsPending: n("requests_pending"),
    requestsOpen: n("requests_open"),
    outstandingQty: n("outstanding_qty"),
    leadDaysAvg: s.lead_days_avg == null ? null : Number(s.lead_days_avg),
    holdingsExpired: n("holdings_expired"),
    holdingsDueSoon: n("holdings_due_soon"),
    out30d: n("out_30d"),
  };
}

// ---------------------------------------------------------------- master
export type ApdType = {
  id: string;
  code: string;
  name: string;
  spec: string | null;
  intervalDays: number | null;
  intervalLabel: string | null;
  warnDays: number;
  tracked: boolean;
  sizeKind: string;
  note: string | null;
  isActive: boolean;
};
export async function listApdTypes(supabase: ServerClient): Promise<ApdType[]> {
  const { data, error } = await supabase.from("apd_types").select("*").order("sort_order").order("name");
  if (error) throw error;
  return (data ?? []).map((t) => ({
    id: t.id,
    code: t.code,
    name: t.name,
    spec: t.spec,
    intervalDays: t.interval_days,
    intervalLabel: t.interval_label,
    warnDays: t.warn_days,
    tracked: t.tracked,
    sizeKind: t.size_kind,
    note: t.note,
    isActive: t.is_active,
  }));
}

export type ApdItem = { id: string; code: string; name: string; typeId: string; brand: string | null; size: string | null; uom: string; minStock: number; isActive: boolean };
export async function listApdItems(supabase: ServerClient): Promise<ApdItem[]> {
  const { data, error } = await supabase.from("apd_items").select("*").order("code");
  if (error) throw error;
  return (data ?? []).map((i) => ({ id: i.id, code: i.code, name: i.name, typeId: i.type_id, brand: i.brand, size: i.size, uom: i.uom, minStock: i.min_stock, isActive: i.is_active }));
}

// Tab Matrix APD & Barang: data master kecil, disaring/diurut/dipotong di server.
export type TypeParams = {
  q: string;
  tracked: (typeof TRACKED_FILTERS)[number][];
  sizeKinds: (typeof SIZE_KINDS)[number][];
  active: (typeof ACTIVE_FILTERS)[number][];
  sort: Sort<(typeof TYPE_SORTS)[number]>;
  page: number;
  size: number;
};
export function parseTypeParams(sp: SearchParams): TypeParams {
  return {
    q: textParam(sp, "q"),
    tracked: listParam(sp, "lacak", TRACKED_FILTERS),
    sizeKinds: listParam(sp, "ukuran", SIZE_KINDS),
    active: listParam(sp, "aktif", ACTIVE_FILTERS),
    sort: sortParam(sp, TYPE_SORTS, { key: "bawaan", dir: "asc" }),
    page: pageParam(sp),
    size: pageSizeParam(sp),
  };
}
export function pageTypes(all: ApdType[], p: TypeParams): Paged<ApdType> {
  let rows = all.filter(
    (t) =>
      (!p.tracked.length || p.tracked.includes(t.tracked ? "ya" : "tidak")) &&
      (!p.sizeKinds.length || (p.sizeKinds as string[]).includes(t.sizeKind)) &&
      (!p.active.length || p.active.includes(t.isActive ? "aktif" : "nonaktif")) &&
      matchesTerms([t.name, t.spec, t.note, t.intervalLabel], p.q),
  );
  if (!p.sort.isDefault) {
    const get: Record<(typeof TYPE_SORTS)[number], (t: ApdType) => string | number | null> = {
      bawaan: () => null,
      nama: (t) => t.name,
      periodik: (t) => t.intervalDays,
      peringatan: (t) => (t.tracked ? t.warnDays : null),
    };
    rows = sortBy(rows, get[p.sort.key], p.sort.dir);
  }
  return pageOf(rows, p.page, p.size);
}
export function typeChips(p: TypeParams): FilterChip[] {
  const chips: FilterChip[] = [];
  if (p.tracked.length) chips.push({ key: "lacak", label: "Jatuh tempo", value: labelsOf(p.tracked, TRACKED_LABELS), params: ["lacak"] });
  if (p.sizeKinds.length) chips.push({ key: "ukuran", label: "Ukuran", value: labelsOf(p.sizeKinds, SIZE_KIND_LABELS), params: ["ukuran"] });
  if (p.active.length) chips.push({ key: "aktif", label: "Status", value: labelsOf(p.active, ACTIVE_LABELS), params: ["aktif"] });
  return chips;
}

export type ItemRow = ApdItem & { typeName: string };
export type ItemParams = { q: string; types: string[]; active: (typeof ACTIVE_FILTERS)[number][]; sort: Sort<(typeof ITEM_SORTS)[number]>; page: number; size: number };
export function parseItemParams(sp: SearchParams, types: string[]): ItemParams {
  return {
    q: textParam(sp, "q"),
    types: listParam(sp, "jenis", types),
    active: listParam(sp, "aktif", ACTIVE_FILTERS),
    sort: sortParam(sp, ITEM_SORTS, { key: "kode", dir: "asc" }),
    page: pageParam(sp),
    size: pageSizeParam(sp),
  };
}
export function pageItems(items: ApdItem[], types: ApdType[], p: ItemParams): Paged<ItemRow> {
  const tn = new Map(types.map((t) => [t.id, t.name]));
  let rows: ItemRow[] = items
    .map((i) => ({ ...i, typeName: tn.get(i.typeId) ?? "-" }))
    .filter(
      (i) =>
        (!p.types.length || p.types.includes(i.typeId)) &&
        (!p.active.length || p.active.includes(i.isActive ? "aktif" : "nonaktif")) &&
        matchesTerms([i.code, i.name, i.brand, i.size], p.q),
    );
  const get: Record<(typeof ITEM_SORTS)[number], (i: ItemRow) => string | number | null> = {
    kode: (i) => i.code,
    nama: (i) => i.name,
    jenis: (i) => i.typeName,
    min: (i) => i.minStock,
  };
  rows = sortBy(rows, get[p.sort.key], p.sort.dir);
  return pageOf(rows, p.page, p.size);
}
export function itemChips(p: ItemParams, typeNames: Map<string, string>): FilterChip[] {
  const chips: FilterChip[] = [];
  if (p.types.length) chips.push({ key: "jenis", label: "Jenis APD", value: p.types.map((t) => typeNames.get(t) ?? t).join(", "), params: ["jenis"] });
  if (p.active.length) chips.push({ key: "aktif", label: "Status", value: labelsOf(p.active, ACTIVE_LABELS), params: ["aktif"] });
  return chips;
}

/** Semua lokasi (nama gudang / site tujuan; bisa di luar scope pemilih site). `activeOnly` = untuk isi dropdown. */
export async function getLocationNames(supabase: ServerClient, activeOnly = false): Promise<Map<string, string>> {
  let q = supabase.schema("public").from("locations").select("id, name");
  if (activeOnly) q = q.eq("is_active", true);
  const { data } = await q;
  return new Map((data ?? []).map((l) => [l.id, l.name]));
}

// ---------------------------------------------------------------- stok
export type StockRow = {
  itemId: string;
  code: string;
  name: string;
  typeId: string;
  typeName: string;
  brand: string | null;
  size: string | null;
  uom: string;
  minStock: number;
  isActive: boolean;
  opening: number;
  inQty: number;
  outQty: number;
  returnQty: number;
  adjustQty: number;
  stock: number;
  outstanding: number;
  lastMoveOn: string | null;
};
export async function listStock(supabase: ServerClient, warehouse: string | null): Promise<StockRow[]> {
  const { data, error } = await supabase.rpc("apd_stock_overview", { p_warehouse: warehouse ?? undefined });
  if (error) throw error;
  return (data ?? []).map((r) => ({
    itemId: r.item_id,
    code: r.code,
    name: r.name,
    typeId: r.type_id,
    typeName: r.type_name,
    brand: r.brand,
    size: r.size,
    uom: r.uom,
    minStock: r.min_stock,
    isActive: r.is_active,
    opening: r.opening,
    inQty: r.in_qty,
    outQty: r.out_qty,
    returnQty: r.return_qty,
    adjustQty: r.adjust_qty,
    stock: r.stock,
    outstanding: r.outstanding,
    lastMoveOn: r.last_move_on,
  }));
}

export type StockParams = {
  warehouse: string | null;
  status: (typeof STOCK_FILTERS)[number];
  types: string[];
  q: string;
  sort: Sort<(typeof STOCK_SORTS)[number]>;
  page: number;
  size: number;
};
export function parseStockParams(sp: SearchParams, allowed: { warehouses: string[]; types: string[] }): StockParams {
  const wh = textParam(sp, "gudang");
  return {
    warehouse: allowed.warehouses.includes(wh) ? wh : null,
    status: enumParam(sp, "status", STOCK_FILTERS, "semua"),
    types: listParam(sp, "jenis", allowed.types),
    q: textParam(sp, "q"),
    sort: sortParam(sp, STOCK_SORTS, { key: "bawaan", dir: "asc" }),
    page: pageParam(sp),
    size: pageSizeParam(sp),
  };
}
const stockState = (r: StockRow) => (r.stock <= 0 ? "kosong" : r.minStock > 0 && r.stock < r.minStock ? "minimum" : "tersedia");
/** Tab Stok: RPC apd_stock_overview (satu sumber) → filter, cari, urut, halaman di server. */
export async function pageStock(supabase: ServerClient, p: StockParams): Promise<Paged<StockRow>> {
  const all = await listStock(supabase, p.warehouse);
  let rows = all.filter(
    (r) =>
      (p.status === "semua" ||
        (p.status === "kosong" ? r.isActive && r.stock <= 0 : p.status === "minimum" ? r.minStock > 0 && r.stock < r.minStock : p.status === "os" ? r.outstanding > 0 : stockState(r) === "tersedia")) &&
      (!p.types.length || p.types.includes(r.typeId)) &&
      matchesTerms([r.code, r.name, r.typeName, r.brand, r.size], p.q),
  );
  if (!p.sort.isDefault) {
    const get: Record<(typeof STOCK_SORTS)[number], (r: StockRow) => string | number | null> = {
      bawaan: () => null,
      kode: (r) => r.code,
      barang: (r) => r.name,
      stok: (r) => r.stock,
      os: (r) => r.outstanding,
      terakhir: (r) => r.lastMoveOn,
    };
    rows = sortBy(rows, get[p.sort.key], p.sort.dir);
  }
  return pageOf(rows, p.page, p.size);
}
export function stockChips(p: StockParams, names: { warehouses: Map<string, string>; types: Map<string, string> }): FilterChip[] {
  const chips: FilterChip[] = [];
  if (p.warehouse) chips.push({ key: "gudang", label: "Gudang", value: names.warehouses.get(p.warehouse) ?? "-", params: ["gudang"] });
  if (p.status !== "semua") chips.push({ key: "status", label: "Status", value: STOCK_FILTER_LABELS[p.status], params: ["status"] });
  if (p.types.length) chips.push({ key: "jenis", label: "Jenis APD", value: p.types.map((t) => names.types.get(t) ?? t).join(", "), params: ["jenis"] });
  return chips;
}

export type Warehouse = { id: string; name: string; companyCode: string; locationId: string | null; locationName: string | null; isActive: boolean };
/** Gudang APD dari Master Data (terpisah dari site, 28). `all` = termasuk nonaktif (label mutasi lama). */
export async function listWarehouses(supabase: ServerClient, all = false): Promise<Warehouse[]> {
  let q = supabase.from("apd_warehouses").select("id, name, company_code, location_id, is_active").order("sort_order").order("name");
  if (!all) q = q.eq("is_active", true);
  const [{ data, error }, names] = await Promise.all([q, getLocationNames(supabase)]);
  if (error) throw error;
  return (data ?? []).map((w) => ({
    id: w.id,
    name: w.name,
    companyCode: w.company_code,
    locationId: w.location_id,
    locationName: w.location_id ? (names.get(w.location_id) ?? null) : null,
    isActive: w.is_active,
  }));
}

/** Stok per gudang per barang (ketersediaan di form IN/OUT): kunci `${gudang}|${barang}`. */
export async function getStockByWarehouse(supabase: ServerClient): Promise<Record<string, number>> {
  const { data, error } = await supabase.rpc("apd_stock_by_warehouse");
  if (error) throw error;
  return Object.fromEntries((data ?? []).map((r) => [`${r.warehouse_id}|${r.item_id}`, r.stock]));
}

/** Gudang untuk rincian stok: dalam batas site user, aktif atau nonaktif yang masih menyimpan stok. */
export function stockWarehouses(all: Warehouse[], stock: Record<string, number>, scope: LedgerScope): Warehouse[] {
  const held = new Set(Object.entries(stock).filter(([, n]) => n !== 0).map(([k]) => k.split("|")[0]));
  return all.filter((w) => inLedgerScope(scope, w.locationId) && (w.isActive || held.has(w.id)));
}

// ---------------------------------------------------------------- mutasi
/** Filter dasar mutasi (juga dipakai detail pengajuan lewat `ids`). */
export type MoveFilter = {
  kinds?: (typeof MOVE_KINDS)[number][];
  q?: string;
  item?: string | null;
  warehouse?: string | null;
  dari?: string | null;
  sampai?: string | null;
  sources?: (typeof SOURCES)[number][];
  void?: (typeof VOID_FILTERS)[number] | null;
  ids?: string[];
  /** karyawan penerima (halaman APD per karyawan) */
  employee?: string;
};
export type MoveParams = Required<Omit<MoveFilter, "ids" | "employee">> & { sort: Sort<(typeof MOVE_SORTS)[number]>; page: number; size: number };
export function parseMoveParams(sp: SearchParams): MoveParams {
  return {
    kinds: listParam(sp, "jenis", MOVE_KINDS),
    q: textParam(sp, "q"),
    item: uuidParam(sp, "barang"),
    warehouse: uuidParam(sp, "gudang"),
    dari: dateParam(sp, "dari"),
    sampai: dateParam(sp, "sampai"),
    sources: listParam(sp, "sumber", SOURCES),
    void: enumParam(sp, "batal", VOID_FILTERS),
    sort: sortParam(sp, MOVE_SORTS, { key: "tanggal", dir: "desc" }),
    page: pageParam(sp),
    size: pageSizeParam(sp),
  };
}
export function moveChips(p: MoveParams, names: { items: Map<string, string>; warehouses: Map<string, string> }): FilterChip[] {
  const chips: FilterChip[] = [];
  if (p.kinds.length) chips.push({ key: "jenis", label: "Jenis", value: labelsOf(p.kinds, MOVE_KIND), params: ["jenis"] });
  if (p.item) chips.push({ key: "barang", label: "Barang", value: names.items.get(p.item) ?? "-", params: ["barang"] });
  if (p.warehouse) chips.push({ key: "gudang", label: "Gudang", value: names.warehouses.get(p.warehouse) ?? "-", params: ["gudang"] });
  if (p.dari || p.sampai) chips.push({ key: "tanggal", label: "Tanggal", value: formatRange(p.dari, p.sampai), params: ["dari", "sampai"] });
  if (p.sources.length) chips.push({ key: "sumber", label: "Sumber", value: labelsOf(p.sources, SOURCE_LABELS), params: ["sumber"] });
  if (p.void) chips.push({ key: "batal", label: "Status", value: VOID_LABELS[p.void], params: ["batal"] });
  return chips;
}
export type MoveRow = {
  id: string;
  kind: string;
  movedOn: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  uom: string;
  qty: number;
  refNo: string | null;
  pic: string | null;
  warehouse: string;
  warehouseId: string;
  destSite: string | null;
  destLocationId: string | null;
  recipient: string | null;
  employeeId: string | null;
  requestLineId: string | null;
  requestId: string | null;
  requestCode: string | null;
  note: string | null;
  source: string;
  voidedAt: string | null;
  voidReason: string | null;
  voidedBy: string | null;
  createdAt: string;
  createdBy: string | null;
  /** berapa kali dikoreksi lewat Ubah transaksi */
  corrections: number;
  /** saldo barang di gudang itu sebelum/sesudah transaksi; null = dibatalkan, tidak diminta, atau gudang di luar batas site user */
  balance: { before: number; after: number } | null;
};
const MOVE_SELECT =
  "id, kind, moved_on, item_id, qty, ref_no, pic, location_id, warehouse_id, dest_location_id, recipient_name, employee_id, request_line_id, note, source, voided_at, void_reason, created_at, created_by, item:apd_items!inner(code, name, uom), warehouse:apd_warehouses!inner(name)";
const MOVE_SORT_COLUMN: Record<(typeof MOVE_SORTS)[number], string> = { tanggal: "moved_on", qty: "qty", jenis: "kind" };

/**
 * Kueri dasar mutasi + filter. Kata kunci juga mencari kode/nama barang (lewat id barang yang cocok, kueri kecil
 * ke apd_items). Mengembalikan pembuat kueri (bukan builder langsung: builder Supabase thenable, ter-await di async).
 */
const MOVE_TEXT_COLS = ["recipient_name", "ref_no", "pic", "note"];
async function movesQuery(supabase: ServerClient, p: MoveFilter, site: SiteChoice) {
  const s = parseSearch(p.q ?? "");
  const itemIds = async (t: string) => ((await supabase.from("apd_items").select("id").or(orIlikeFilter(["code", "name"], t)).limit(300)).data ?? []).map((i) => i.id);
  const [incIds, excIds] = await Promise.all([Promise.all(s.include.map(itemIds)), Promise.all(s.exclude.map(itemIds))]);
  return (count: boolean) => {
    let q = supabase.from("apd_stock_moves").select(MOVE_SELECT, count ? { count: "exact" } : undefined);
    if (p.kinds?.length) q = q.in("kind", p.kinds);
    if (p.item) q = q.eq("item_id", p.item);
    if (p.warehouse) q = q.eq("warehouse_id", p.warehouse);
    if (p.dari) q = q.gte("moved_on", p.dari);
    if (p.sampai) q = q.lte("moved_on", p.sampai);
    if (p.sources?.length) q = q.in("source", p.sources);
    if (p.void === "aktif") q = q.is("voided_at", null);
    if (p.void === "batal") q = q.not("voided_at", "is", null);
    if (p.employee) q = q.eq("employee_id", p.employee);
    if (p.ids) q = q.in("id", p.ids.length ? p.ids : ["00000000-0000-0000-0000-000000000000"]);
    if (site) q = q.or(`location_id.eq.${site},dest_location_id.eq.${site}`);
    // tiap kata = satu or(...) (antar kata AND): cocok di salah satu kolom teks ATAU barangnya cocok
    s.include.forEach((t, i) => {
      const ids = incIds[i];
      q = q.or(`${orIlikeFilter(MOVE_TEXT_COLS, t)}${ids.length ? `,item_id.in.(${ids.join(",")})` : ""}`);
    });
    // kecualikan: tidak ada di kolom mana pun (null dihitung "tidak mengandung") dan barangnya tidak cocok
    s.exclude.forEach((t, i) => {
      for (const c of MOVE_TEXT_COLS) q = q.or(`${c}.is.null,${c}.not.ilike.${ilikeValue(t)}`);
      if (excIds[i].length) q = q.not("item_id", "in", `(${excIds[i].join(",")})`);
    });
    return q;
  };
}

type MoveDbRow = {
  id: string;
  kind: string;
  moved_on: string;
  item_id: string;
  qty: number;
  ref_no: string | null;
  pic: string | null;
  warehouse_id: string;
  dest_location_id: string | null;
  recipient_name: string | null;
  employee_id: string | null;
  request_line_id: string | null;
  note: string | null;
  source: string;
  voided_at: string | null;
  void_reason: string | null;
  location_id: string | null;
  created_at: string;
  created_by: string | null;
  item: unknown;
  warehouse: unknown;
};
/** Batas site user (`access.locationIds`; null = semua). Gudang di luar batas hanya terbaca sebagian (RLS), jadi saldonya tidak ditampilkan. */
export type LedgerScope = string[] | null;
const inLedgerScope = (scope: LedgerScope, locationId: string | null) => !scope || !locationId || scope.includes(locationId);

/** Saldo berjalan semua transaksi berlaku untuk barang-barang ini (dibaca penuh, per 1000 baris). */
async function getBalances(supabase: ServerClient, itemIds: string[]) {
  const size = 1000;
  const load = async (ids: string[]) => {
    const rows = [];
    for (let from = 0; ; from += size) {
      const { data, error } = await supabase
        .from("apd_stock_moves")
        .select("id, warehouse_id, item_id, kind, qty, moved_on, created_at")
        .in("item_id", ids)
        .is("voided_at", null)
        .order("id")
        .range(from, from + size - 1);
      if (error) throw error;
      rows.push(...data);
      if (data.length < size) return { data: rows };
    }
  };
  const all = await inChunks(itemIds, load);
  return runningBalances(all.map((m) => ({ id: m.id, warehouseId: m.warehouse_id, itemId: m.item_id, kind: m.kind, qty: m.qty, movedOn: m.moved_on, createdAt: m.created_at })));
}

/** `ledger` diisi = hitung saldo (hanya untuk staf K3; Karyawan cuma melihat transaksinya sendiri sehingga saldonya salah). */
async function hydrateMoves(supabase: ServerClient, data: MoveDbRow[], ledger?: { scope: LedgerScope }): Promise<MoveRow[]> {
  const lineIds = [...new Set(data.map((m) => m.request_line_id).filter((x): x is string => !!x))];
  const balanceItems = ledger ? [...new Set(data.filter((m) => !m.voided_at && inLedgerScope(ledger.scope, m.location_id)).map((m) => m.item_id))] : [];
  const [lines, names, logs, balances] = await Promise.all([
    inChunks(lineIds, (c) => supabase.from("apd_request_lines").select("id, request:apd_requests!inner(id, code)").in("id", c)),
    getLocationNames(supabase),
    inChunks(
      data.map((m) => m.id),
      (c) => supabase.from("apd_stock_moves_logs").select("record_id, action, actor_id").in("record_id", c).in("action", ["correct", "void"]),
    ),
    getBalances(supabase, balanceItems),
  ]);
  const people = await getPeople(supabase, [...data.map((m) => m.created_by), ...logs.map((l) => l.actor_id)]);
  const nameOf = (id: string | null | undefined) => (id ? (people.get(id)?.name ?? null) : null);
  const corrections = new Map<string, number>();
  const voidActor = new Map<string, string | null>();
  for (const l of logs) {
    if (l.action === "void") voidActor.set(l.record_id, l.actor_id);
    else corrections.set(l.record_id, (corrections.get(l.record_id) ?? 0) + 1);
  }
  const reqOf = new Map(lines.map((l) => [l.id, l.request as { id: string; code: string }]));
  return data.map((m) => {
    const item = m.item as { code: string; name: string; uom: string };
    const r = m.request_line_id ? reqOf.get(m.request_line_id) : undefined;
    return {
      id: m.id,
      kind: m.kind,
      movedOn: m.moved_on,
      itemId: m.item_id,
      itemCode: item.code,
      itemName: item.name,
      uom: item.uom,
      qty: m.qty,
      refNo: m.ref_no,
      pic: m.pic,
      warehouse: (m.warehouse as { name: string }).name,
      warehouseId: m.warehouse_id,
      destSite: m.dest_location_id ? (names.get(m.dest_location_id) ?? "-") : null,
      destLocationId: m.dest_location_id,
      recipient: m.recipient_name,
      employeeId: m.employee_id,
      requestLineId: m.request_line_id,
      requestId: r?.id ?? null,
      requestCode: r?.code ?? null,
      note: m.note,
      source: m.source,
      voidedAt: m.voided_at,
      voidReason: m.void_reason,
      voidedBy: m.voided_at ? nameOf(voidActor.get(m.id)) : null,
      createdAt: m.created_at,
      createdBy: nameOf(m.created_by),
      corrections: corrections.get(m.id) ?? 0,
      balance: ledger && !m.voided_at && inLedgerScope(ledger.scope, m.location_id) ? (balances.get(m.id) ?? null) : null,
    };
  });
}

/** Daftar mutasi tanpa halaman (terbaru dulu), mis. riwayat pengiriman di detail pengajuan. */
export async function listMoves(supabase: ServerClient, p: MoveFilter, site: SiteChoice, limit = 500): Promise<MoveRow[]> {
  const build = await movesQuery(supabase, p, site);
  const { data, error } = await build(false).order("moved_on", { ascending: false }).order("created_at", { ascending: false }).limit(limit);
  if (error) throw error;
  return hydrateMoves(supabase, (data ?? []) as MoveDbRow[]);
}

/** Tab In / Out & Kartu Stok: halaman dari DB (range + count), urut dari whitelist, dengan saldo per transaksi (khusus staf K3). */
export async function pageMoves(supabase: ServerClient, p: MoveParams, site: SiteChoice, scope: LedgerScope): Promise<Paged<MoveRow>> {
  const build = await movesQuery(supabase, p, site);
  const run = (page: number) => {
    const from = (page - 1) * p.size;
    return build(true)
      .order(MOVE_SORT_COLUMN[p.sort.key], { ascending: p.sort.dir === "asc" })
      .order("moved_on", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, from + p.size - 1);
  };
  let page = p.page;
  let res = await run(page);
  // halaman di luar jangkauan (filter berubah dari tab lain / URL lama) → halaman terakhir
  if (res.error?.code === "PGRST103") {
    const head = await build(true).limit(1);
    page = Math.max(1, Math.ceil((head.count ?? 0) / p.size));
    res = await run(page);
  }
  if (res.error) throw res.error;
  return { rows: await hydrateMoves(supabase, (res.data ?? []) as MoveDbRow[], { scope }), total: res.count ?? 0, page, size: p.size };
}

// ---------------------------------------------------------------- jatuh tempo per karyawan
export type HoldingParams = { state: (typeof HOLDING_FILTERS)[number]; q: string };
/** Tab APD Karyawan (matriks): + jenis (kode jenis = grup kolom), jabatan, urut, halaman per karyawan. */
export type HoldingListParams = HoldingParams & { types: string[]; jobs: string[]; sort: Sort<(typeof HOLDING_SORTS)[number]>; page: number; size: number };
export function parseHoldingParams(sp: SearchParams): HoldingListParams {
  return {
    state: enumParam(sp, "status", HOLDING_FILTERS, "semua"),
    q: textParam(sp, "q"),
    types: listParam(sp, "jenis"),
    jobs: listParam(sp, "jabatan"),
    sort: sortParam(sp, HOLDING_SORTS, { key: "site", dir: "asc" }),
    page: pageParam(sp),
    size: pageSizeParam(sp),
  };
}
export function holdingChips(p: HoldingListParams, typeNames: Map<string, string>): FilterChip[] {
  const chips: FilterChip[] = [];
  if (p.state !== "semua") chips.push({ key: "status", label: "Status", value: HOLDING_STATE[p.state].label, params: ["status"] });
  if (p.types.length) chips.push({ key: "jenis", label: "Jenis APD", value: p.types.map((t) => typeNames.get(t) ?? t).join(", "), params: ["jenis"] });
  if (p.jobs.length) chips.push({ key: "jabatan", label: "Jabatan", value: p.jobs.join(", "), params: ["jabatan"] });
  return chips;
}
export type HoldingRow = {
  employeeId: string;
  employeeName: string;
  /** NRP; null = belum ada */
  employeeCode: string | null;
  jobTitle: string;
  locationId: string;
  typeCode: string;
  typeName: string;
  lastOn: string;
  lastQty: number | null;
  lastItem: string;
  size: string | null;
  nextDue: string;
  daysLeft: number;
  state: string;
};
const mapHolding = (h: {
  employee_id: string;
  employee_name: string;
  employee_code: string | null;
  job_title: string;
  location_id: string;
  type_code: string;
  type_name: string;
  last_on: string;
  last_qty: number | null;
  last_item: string;
  size: string | null;
  next_due: string;
  days_left: number;
  state: string;
}): HoldingRow => ({
  employeeId: h.employee_id,
  employeeName: h.employee_name,
  employeeCode: h.employee_code ?? null,
  jobTitle: h.job_title,
  locationId: h.location_id,
  typeCode: h.type_code,
  typeName: h.type_name,
  lastOn: h.last_on,
  lastQty: h.last_qty,
  lastItem: h.last_item,
  size: h.size,
  nextDue: h.next_due,
  daysLeft: h.days_left,
  state: h.state,
});
export async function listHoldings(supabase: ServerClient, site: SiteChoice, p: HoldingParams): Promise<HoldingRow[]> {
  const { data, error } = await supabase.rpc("apd_holdings", { p_location: site ?? undefined });
  if (error) throw error;
  return (data ?? [])
    .map(mapHolding)
    .filter((h) => (p.state === "semua" || h.state === p.state) && matchesTerms([h.employeeName, h.employeeCode, h.jobTitle], p.q));
}

/**
 * Matriks APD per karyawan (SATU sumber tab APD Karyawan + ekspor Excel), mengikuti sheet "Populasi Manpower": satu baris per
 * karyawan, satu grup kolom per jenis. Grup = jenis yang muncul di data (atau yang dipilih filter); kolom UK hanya untuk jenis
 * berukuran, QTY hanya bila ada penerimaan > 1. Filter status = karyawan yang punya minimal satu APD berstatus itu.
 */
export type HoldingPerson = { id: string; name: string; code: string | null; jobTitle: string; site: string; cells: Map<string, HoldingRow>; worst: number; nearest: number };
export type HoldingGroup = { code: string; name: string; sizeLabel: string | null; qty: boolean };
const STATE_RANK: Record<string, number> = { expired: 0, due_soon: 1, ok: 2 };
export function holdingMatrix(raw: HoldingRow[], types: ApdType[], siteNames: Record<string, string>, p: Omit<HoldingListParams, "page" | "size">) {
  const all = raw.filter((h) => (!p.types.length || p.types.includes(h.typeCode)) && (!p.jobs.length || p.jobs.includes(h.jobTitle)));
  const byEmp = new Map<string, HoldingPerson>();
  for (const h of all) {
    const e = byEmp.get(h.employeeId) ?? { id: h.employeeId, name: h.employeeName, code: h.employeeCode, jobTitle: h.jobTitle, site: siteNames[h.locationId] ?? "-", cells: new Map(), worst: 2, nearest: Infinity };
    e.cells.set(h.typeCode, h);
    e.worst = Math.min(e.worst, STATE_RANK[h.state] ?? 2);
    e.nearest = Math.min(e.nearest, h.daysLeft);
    byEmp.set(h.employeeId, e);
  }
  let people = [...byEmp.values()].filter((e) => (p.state === "semua" || [...e.cells.values()].some((h) => h.state === p.state)) && matchesTerms([e.name, e.code, e.jobTitle], p.q));
  people = people.sort((a, b) => a.site.localeCompare(b.site, "id") || a.name.localeCompare(b.name, "id"));
  if (!p.sort.isDefault) {
    const get: Record<(typeof HOLDING_SORTS)[number], (e: HoldingPerson) => string | number> = { site: (e) => e.site, nama: (e) => e.name, jabatan: (e) => e.jobTitle, mendesak: (e) => e.nearest };
    people = sortBy(people, get[p.sort.key], p.sort.dir);
  }
  const present = new Set(all.map((h) => h.typeCode));
  const groups: HoldingGroup[] = types
    .filter((t) => present.has(t.code))
    .map((t) => ({
      code: t.code,
      name: t.name,
      sizeLabel: t.sizeKind === "none" ? null : t.sizeKind === "color" ? "Warna" : "UK",
      qty: all.some((h) => h.typeCode === t.code && (h.lastQty ?? 1) > 1),
    }));
  return { people, groups, all };
}

// ---------------------------------------------------------------- pengajuan
/** Filter yang dijalankan di DB (juga dipakai APD saya). */
export type RequestParams = {
  status: (typeof REQUEST_STATUS_FILTERS)[number];
  q: string;
  reasons?: (typeof REASONS)[number][];
  sources?: (typeof SOURCES)[number][];
  /** rentang tanggal diajukan (requested_on) */
  dari?: string | null;
  sampai?: string | null;
};
const FULFILLMENTS = ["none", "partial", "full"] as const;
const MR_STATES = ["none", "waiting", "partial", "full"] as const;
/** Tab Pengajuan: + pemenuhan & status MR (turunan, disaring setelah kemajuan dihitung), urut, halaman. */
export type RequestListParams = Required<RequestParams> & {
  fulfillment: (typeof FULFILLMENTS)[number][];
  mr: (typeof MR_STATES)[number][];
  sort: Sort<(typeof REQUEST_SORTS)[number]>;
  page: number;
  size: number;
};
export function parseRequestParams(sp: SearchParams): RequestListParams {
  return {
    status: enumParam(sp, "status", REQUEST_STATUS_FILTERS, "semua"),
    q: textParam(sp, "q"),
    reasons: listParam(sp, "alasan", REASONS),
    sources: listParam(sp, "sumber", SOURCES),
    dari: dateParam(sp, "dari"),
    sampai: dateParam(sp, "sampai"),
    fulfillment: listParam(sp, "pemenuhan", FULFILLMENTS),
    mr: listParam(sp, "mr", MR_STATES),
    sort: sortParam(sp, REQUEST_SORTS, { key: "dibuat", dir: "desc" }),
    page: pageParam(sp),
    size: pageSizeParam(sp),
  };
}
export function requestChips(p: RequestListParams): FilterChip[] {
  const chips: FilterChip[] = [];
  if (p.status !== "semua") chips.push({ key: "status", label: "Status", value: REQUEST_FILTER_LABELS[p.status], params: ["status"] });
  if (p.reasons.length) chips.push({ key: "alasan", label: "Alasan", value: labelsOf(p.reasons, REASON_LABELS), params: ["alasan"] });
  if (p.fulfillment.length) chips.push({ key: "pemenuhan", label: "Pemenuhan", value: labelsOf(p.fulfillment, FULFILLMENT), params: ["pemenuhan"] });
  if (p.mr.length) chips.push({ key: "mr", label: "Status MR", value: labelsOf(p.mr, MR_STATE), params: ["mr"] });
  if (p.sources.length) chips.push({ key: "sumber", label: "Sumber", value: labelsOf(p.sources, SOURCE_LABELS), params: ["sumber"] });
  if (p.dari || p.sampai) chips.push({ key: "tanggal", label: "Tanggal diajukan", value: formatRange(p.dari, p.sampai), params: ["dari", "sampai"] });
  return chips;
}
/** Pemenuhan & MR hanya bermakna untuk pengajuan disetujui; urut + halaman di server. */
export function pageRequests(all: RequestRow[], p: RequestListParams): Paged<RequestRow> {
  let rows = all.filter(
    (r) =>
      (!p.fulfillment.length || (r.status === "approved" && (p.fulfillment as string[]).includes(r.fulfillment))) &&
      (!p.mr.length || (r.status === "approved" && (p.mr as string[]).includes(mrState(r.mrNo, r.received, r.qtyTotal)))),
  );
  const get: Record<(typeof REQUEST_SORTS)[number], (r: RequestRow) => string | number | null> = {
    dibuat: (r) => r.createdAt,
    nomor: (r) => r.code,
    karyawan: (r) => r.recipient,
    site: (r) => r.site,
    tanggal: (r) => r.requestedOn,
    rencana: (r) => r.plannedOn,
    os: (r) => (r.status === "approved" ? r.outstanding : null),
  };
  rows = sortBy(rows, get[p.sort.key], p.sort.dir);
  return pageOf(rows, p.page, p.size);
}
export type RequestRow = {
  id: string;
  code: string;
  recipient: string;
  jobTitle: string | null;
  site: string;
  reason: string;
  status: string;
  source: string;
  mrNo: string | null;
  requestedOn: string | null;
  approvedOn: string | null;
  createdAt: string;
  lines: number;
  qtyTotal: number;
  supplied: number;
  outstanding: number;
  fulfillment: string;
  leadDays: number | null;
  /** unit MR yang sudah diterima gudang (IN tertaut) */
  received: number;
  employeeId: string | null;
  locationId: string;
  /** tanggal rencana kirim (30_apd_revisi) */
  plannedOn: string | null;
  /** hari lewat dari rencana kirim (diisi halaman untuk pengajuan yang belum terkirim penuh) */
  planLateDays?: number | null;
};
/** `mine`: hanya pengajuan buatan user atau untuk karyawan miliknya (APD saya). */
export async function listRequests(supabase: ServerClient, p: RequestParams, site: SiteChoice, limit = 300, mine?: { userId: string; employeeIds: string[] }): Promise<RequestRow[]> {
  let q = supabase.from("apd_requests").select("id, code, recipient_name, job_title, location_id, reason, status, source, mr_no, requested_on, approved_on, created_at, employee_id, planned_on");
  if (site) q = q.eq("location_id", site);
  if (mine) q = q.or([`created_by.eq.${mine.userId}`, ...(mine.employeeIds.length ? [`employee_id.in.(${mine.employeeIds.join(",")})`] : [])].join(","));
  if (p.status === "terbuka") q = q.eq("status", "approved");
  else if (p.status !== "semua") q = q.eq("status", p.status);
  // search_text = lower(kode, nama, jabatan, no MR, penjelasan), index trigram (24_apd.sql)
  const sq = parseSearch(p.q);
  for (const t of sq.include) q = q.ilike("search_text", `%${escapeLike(t)}%`);
  for (const t of sq.exclude) q = q.not("search_text", "ilike", `%${escapeLike(t)}%`);
  if (p.reasons?.length) q = q.in("reason", p.reasons);
  if (p.sources?.length) q = q.in("source", p.sources);
  if (p.dari) q = q.gte("requested_on", p.dari);
  if (p.sampai) q = q.lte("requested_on", p.sampai);
  const [{ data, error }, names] = await Promise.all([q.order("created_at", { ascending: false }).limit(limit), getLocationNames(supabase)]);
  if (error) throw error;
  const ids = (data ?? []).map((r) => r.id);
  const [prog, lineRows] = await Promise.all([
    inChunks(ids, (c) => supabase.from("apd_request_progress").select("*").in("request_id", c)),
    inChunks(ids, (c) => supabase.from("apd_request_line_progress").select("request_id, received").in("request_id", c)),
  ]);
  const pm = new Map(prog.map((x) => [x.request_id, x]));
  const lc = new Map<string, number>();
  const rc = new Map<string, number>();
  lineRows.forEach((l) => {
    lc.set(l.request_id!, (lc.get(l.request_id!) ?? 0) + 1);
    rc.set(l.request_id!, (rc.get(l.request_id!) ?? 0) + (l.received ?? 0));
  });
  const rows = (data ?? []).map((r) => {
    const g = pm.get(r.id);
    return {
      id: r.id,
      code: r.code,
      recipient: r.recipient_name,
      jobTitle: r.job_title,
      site: names.get(r.location_id) ?? "-",
      reason: r.reason,
      status: r.status,
      source: r.source,
      mrNo: r.mr_no,
      requestedOn: r.requested_on,
      approvedOn: r.approved_on,
      createdAt: r.created_at,
      lines: lc.get(r.id) ?? 0,
      qtyTotal: g?.qty_total ?? 0,
      supplied: g?.supplied_total ?? 0,
      outstanding: g?.outstanding_total ?? 0,
      fulfillment: g?.fulfillment ?? "none",
      leadDays: g?.lead_days ?? null,
      received: rc.get(r.id) ?? 0,
      employeeId: r.employee_id,
      locationId: r.location_id,
      plannedOn: r.planned_on,
    };
  });
  return p.status === "terbuka" ? rows.filter((r) => r.outstanding > 0) : rows;
}

export type RequestLineView = {
  id: string;
  lineNo: number;
  typeId: string;
  typeName: string;
  itemId: string | null;
  itemLabel: string | null;
  size: string | null;
  qty: number;
  supplied: number;
  outstanding: number;
  lastSupplyOn: string | null;
  /** diterima gudang lewat MR (IN tertaut) */
  received: number;
  note: string | null;
};
export type RequestDetail = {
  id: string;
  code: string;
  companyCode: string;
  locationId: string;
  site: string;
  employeeId: string | null;
  recipient: string;
  jobTitle: string | null;
  reason: string;
  negligence: boolean;
  incidentOn: string | null;
  lastReceivedOn: string | null;
  explanation: string | null;
  deductionAck: boolean;
  mrNo: string | null;
  requestedOn: string | null;
  approvedOn: string | null;
  plannedOn: string | null;
  status: string;
  source: string;
  cancelNote: string | null;
  createdBy: string | null;
  creatorName: string | null;
  createdAt: string;
  lines: RequestLineView[];
  fulfillment: string;
  leadDays: number | null;
  files: { path: string; name: string }[];
  moves: MoveRow[];
  steps: ApprovalStepView[];
  previousRounds: ApprovalStepView[][];
};

export async function getRequestDetail(supabase: ServerClient, id: string, userId: string): Promise<RequestDetail | null> {
  const { data: r } = await supabase.from("apd_requests").select("*").eq("id", id).maybeSingle();
  if (!r) return null;
  const [{ data: lines }, { data: prog }, { data: progAll }, types, items, files, approvals, names] = await Promise.all([
    supabase.from("apd_request_lines").select("*").eq("request_id", id).order("line_no"),
    supabase.from("apd_request_line_progress").select("*").eq("request_id", id),
    supabase.from("apd_request_progress").select("*").eq("request_id", id).maybeSingle(),
    listApdTypes(supabase),
    listApdItems(supabase),
    supabase.storage.from(BUCKET_LAMPIRAN).list(`apd/${id}`, { limit: 50 }),
    supabase
      .from("approvals")
      .select("id, round, step_no, approval_type, approver_id, status, note, decided_at, due_at, followups(requested_by, requested_at)")
      .eq("doc_type", "apd_request")
      .eq("record_id", id)
      .order("round", { ascending: false })
      .order("step_no"),
    getLocationNames(supabase),
  ]);
  const tn = new Map(types.map((t) => [t.id, t.name]));
  const im = new Map(items.map((i) => [i.id, i]));
  const pg = new Map((prog ?? []).map((x) => [x.line_id, x]));
  const lineIds = (lines ?? []).map((l) => l.id);
  const { data: mv } = lineIds.length ? await supabase.from("apd_stock_moves").select("id").in("request_line_id", lineIds) : { data: [] as { id: string }[] };
  const mvIds = new Set((mv ?? []).map((m) => m.id));
  const moves = mvIds.size ? await listMoves(supabase, { ids: [...mvIds] }, null, 1000) : [];
  const rows = approvals.data ?? [];
  const people = await getPeople(supabase, [r.created_by, ...rows.map((a) => a.approver_id)]);
  const steps: ApprovalStepView[] = rows.map((a) => {
    const fu = (a.followups ?? []) as { requested_by: string; requested_at: string }[];
    const p = people.get(a.approver_id);
    const mine = fu.filter((x) => x.requested_by === userId).map((x) => x.requested_at).sort();
    return {
      id: a.id,
      round: a.round,
      stepNo: a.step_no,
      type: a.approval_type,
      status: a.status as ApprovalStepView["status"],
      approver: { id: a.approver_id, name: p?.name ?? "(pengguna dihapus)", avatarUrl: p?.avatarUrl ?? null, department: p?.department ?? null },
      decidedAt: a.decided_at,
      note: a.note,
      dueAt: a.due_at,
      followupCount: fu.length,
      myLastFollowupAt: mine.at(-1) ?? null,
    };
  });
  const rounds = [...new Set(steps.map((s) => s.round))].sort((a, b) => b - a);
  return {
    id: r.id,
    code: r.code,
    companyCode: r.company_code,
    locationId: r.location_id,
    site: names.get(r.location_id) ?? "-",
    employeeId: r.employee_id,
    recipient: r.recipient_name,
    jobTitle: r.job_title,
    reason: r.reason,
    negligence: r.negligence,
    incidentOn: r.incident_on,
    lastReceivedOn: r.last_received_on,
    explanation: r.explanation,
    deductionAck: r.deduction_ack,
    mrNo: r.mr_no,
    requestedOn: r.requested_on,
    approvedOn: r.approved_on,
    plannedOn: r.planned_on,
    status: r.status,
    source: r.source,
    cancelNote: r.cancel_note,
    createdBy: r.created_by,
    creatorName: r.created_by ? (people.get(r.created_by)?.name ?? null) : null,
    createdAt: r.created_at,
    lines: (lines ?? []).map((l) => {
      const it = l.item_id ? im.get(l.item_id) : undefined;
      const g = pg.get(l.id);
      return {
        id: l.id,
        lineNo: l.line_no,
        typeId: l.type_id,
        typeName: tn.get(l.type_id) ?? "-",
        itemId: l.item_id,
        itemLabel: it ? `${it.code} · ${it.name}` : null,
        size: l.size,
        qty: l.qty,
        supplied: g?.supplied ?? 0,
        outstanding: g?.outstanding ?? l.qty,
        lastSupplyOn: g?.last_supply_on ?? null,
        received: g?.received ?? 0,
        note: l.note,
      };
    }),
    fulfillment: progAll?.fulfillment ?? "none",
    leadDays: progAll?.lead_days ?? null,
    files: (files.data ?? []).filter((f) => f.name && !f.name.startsWith(".")).map((f) => ({ path: `apd/${id}/${f.name}`, name: f.name.replace(/^\d+-/, "") })),
    moves,
    steps: steps.filter((s) => s.round === rounds[0]),
    previousRounds: rounds.slice(1).map((x) => steps.filter((s) => s.round === x)),
  };
}

// ---------------------------------------------------------------- form pengajuan
export type EmployeeOption = { id: string; /** NRP (opsional) */ code: string | null; name: string; jobTitle: string; siteId: string; sizes: Record<string, string> };
/** Staf: karyawan aktif dalam scope (opsional satu site). Karyawan: dirinya sendiri lewat apd_my_employees. */
export async function listRequestEmployees(supabase: ServerClient, staff: boolean, site: SiteChoice): Promise<EmployeeOption[]> {
  let emps: { id: string; code: string | null; name: string; job_title: string; location_id: string }[] = [];
  if (staff) {
    let q = supabase.from("employees").select("id, code, name, job_title, location_id").eq("status", "active");
    if (site) q = q.eq("location_id", site);
    emps = (await q.order("name").limit(2000)).data ?? [];
  }
  const mine = (await supabase.rpc("apd_my_employees")).data ?? [];
  const all = new Map([...emps, ...mine].map((e) => [e.id, e]));
  const ids = [...all.keys()];
  const { data: sizes } = ids.length ? await supabase.from("apd_employee_sizes").select("employee_id, type_id, size").in("employee_id", ids) : { data: [] };
  const sz = new Map<string, Record<string, string>>();
  (sizes ?? []).forEach((s) => sz.set(s.employee_id, { ...(sz.get(s.employee_id) ?? {}), [s.type_id]: s.size }));
  return [...all.values()]
    .map((e) => ({ id: e.id, code: e.code, name: e.name, jobTitle: e.job_title, siteId: e.location_id, sizes: sz.get(e.id) ?? {} }))
    .sort((a, b) => a.name.localeCompare(b.name, "id"));
}

// ---------------------------------------------------------------- APD saya
export async function getMyApd(supabase: ServerClient, userId: string) {
  const [{ data: h, error }, { data: emps }] = await Promise.all([supabase.rpc("apd_my_holdings"), supabase.rpc("apd_my_employees")]);
  if (error) throw error;
  const employees = (emps ?? []).map((e) => ({ id: e.id, code: e.code, name: e.name, jobTitle: e.job_title }));
  const requests = await listRequests(supabase, { status: "semua", q: "" }, null, 50, { userId, employeeIds: employees.map((e) => e.id) });
  return { holdings: (h ?? []).map(mapHolding), employees, requests };
}

// ---------------------------------------------------------------- tautan data lama (fase 6 bagian C)
export type UnlinkedRow = { name: string; locationId: string; site: string; moves: number; requests: number; suggestId: string | null; suggestName: string | null };
export async function listUnlinked(supabase: ServerClient): Promise<UnlinkedRow[]> {
  const [{ data, error }, names] = await Promise.all([supabase.rpc("apd_unlinked"), getLocationNames(supabase)]);
  if (error) throw error;
  return (data ?? []).map((r) => ({
    name: r.name,
    locationId: r.location_id,
    site: names.get(r.location_id) ?? "-",
    moves: r.moves,
    requests: r.requests,
    suggestId: r.suggest_id,
    suggestName: r.suggest_name,
  }));
}
/** Karyawan aktif per site (pilihan tautan manual). */
export async function listEmployeesBySite(supabase: ServerClient, siteIds: string[]): Promise<Record<string, { value: string; label: string }[]>> {
  if (!siteIds.length) return {};
  const { data } = await supabase.from("employees").select("id, code, name, location_id").eq("status", "active").in("location_id", siteIds).order("name").limit(5000);
  const out: Record<string, { value: string; label: string }[]> = {};
  (data ?? []).forEach((e) => (out[e.location_id] ??= []).push({ value: e.id, label: e.code ? `${e.name} · ${e.code}` : e.name }));
  return out;
}

// ---------------------------------------------------------------- form IN (terima MR) / OUT (kirim) per pengajuan (28)
export type OpsLine = { id: string; typeId: string; typeName: string; itemId: string | null; size: string | null; qty: number; supplied: number; outstanding: number; received: number };
export type OpsRequest = { id: string; code: string; recipient: string; site: string; mrNo: string | null; lines: OpsLine[] };
/** Pengajuan disetujui yang masih punya sisa kirim (OUT) atau sisa terima MR (IN). Satu sumber untuk kedua form. */
export async function listOpsRequests(supabase: ServerClient, limit = 300): Promise<OpsRequest[]> {
  const [{ data: reqs, error }, types, names] = await Promise.all([
    supabase.from("apd_requests").select("id, code, recipient_name, location_id, mr_no").eq("status", "approved").order("approved_on", { ascending: false, nullsFirst: false }).limit(limit),
    listApdTypes(supabase),
    getLocationNames(supabase),
  ]);
  if (error) throw error;
  const ids = (reqs ?? []).map((r) => r.id);
  const { data: prog } = ids.length ? await supabase.from("apd_request_line_progress").select("*").in("request_id", ids).order("line_no") : { data: [] };
  const tn = new Map(types.map((t) => [t.id, t.name]));
  const byReq = new Map<string, OpsLine[]>();
  (prog ?? []).forEach((l) =>
    byReq.set(l.request_id!, [
      ...(byReq.get(l.request_id!) ?? []),
      { id: l.line_id!, typeId: l.type_id!, typeName: tn.get(l.type_id!) ?? "-", itemId: l.item_id, size: l.size, qty: l.qty ?? 0, supplied: l.supplied ?? 0, outstanding: l.outstanding ?? 0, received: l.received ?? 0 },
    ]),
  );
  return (reqs ?? [])
    .map((r) => ({ id: r.id, code: r.code, recipient: r.recipient_name, site: names.get(r.location_id) ?? "-", mrNo: r.mr_no, lines: byReq.get(r.id) ?? [] }))
    .filter((r) => r.lines.some((l) => l.outstanding > 0 || (r.mrNo && l.received < l.qty)));
}

// ---------------------------------------------------------------- stok vs pengajuan (revisi 2026-12-07)
/**
 * Bahan perbandingan stok untuk form, daftar, dan detail pengajuan (`lineStock` di apd-rules). Hanya staf K3: RLS
 * Karyawan hanya membuka mutasi miliknya, jadi stok yang terbaca tidak bermakna.
 */
export async function getStockContext(supabase: ServerClient): Promise<StockCtx> {
  const [items, warehouses, stock, { data: reqs, error }] = await Promise.all([
    listApdItems(supabase),
    listWarehouses(supabase),
    getStockByWarehouse(supabase),
    supabase.from("apd_requests").select("id, location_id").eq("status", "approved").limit(5000),
  ]);
  if (error) throw error;
  const loc = new Map((reqs ?? []).map((r) => [r.id, r.location_id]));
  const lines = await inChunks([...loc.keys()], (c) =>
    supabase.from("apd_request_line_progress").select("request_id, type_id, item_id, size, outstanding").in("request_id", c).gt("outstanding", 0),
  );
  return {
    items: items.map((i) => ({ id: i.id, code: i.code, name: i.name, typeId: i.typeId, size: i.size })),
    warehouses: warehouses.map((w) => ({ id: w.id, name: w.name, locationId: w.locationId, companyCode: w.companyCode })),
    stock,
    reserved: lines.map((l) => ({
      requestId: l.request_id!,
      locationId: loc.get(l.request_id!) ?? "",
      typeId: l.type_id!,
      itemId: l.item_id,
      size: l.size,
      outstanding: l.outstanding ?? 0,
    })),
  };
}

/** Pengajuan terbuka per karyawan (draf s.d. disetujui yang belum terkirim penuh) + tanggal rencana kirim, untuk matriks APD Karyawan. */
export type OpenPlan = { id: string; code: string; status: string; plannedOn: string | null };
export async function listOpenPlans(supabase: ServerClient, site: SiteChoice): Promise<Map<string, OpenPlan[]>> {
  let q = supabase
    .from("apd_requests")
    .select("id, code, status, planned_on, employee_id")
    .in("status", ["draft", "pending_approval", "rejected", "approved"])
    .not("employee_id", "is", null);
  if (site) q = q.eq("location_id", site);
  const { data, error } = await q.order("planned_on", { ascending: true, nullsFirst: false }).limit(5000);
  if (error) throw error;
  const approved = (data ?? []).filter((r) => r.status === "approved").map((r) => r.id);
  const prog = await inChunks(approved, (c) => supabase.from("apd_request_progress").select("request_id, outstanding_total").in("request_id", c));
  const done = new Set(prog.filter((p) => (p.outstanding_total ?? 0) <= 0).map((p) => p.request_id));
  const out = new Map<string, OpenPlan[]>();
  for (const r of data ?? []) {
    if (done.has(r.id)) continue;
    const arr = out.get(r.employee_id!) ?? [];
    arr.push({ id: r.id, code: r.code, status: r.status, plannedOn: r.planned_on });
    out.set(r.employee_id!, arr);
  }
  return out;
}

// ---------------------------------------------------------------- APD per karyawan (/apd/karyawan/[id]): ukuran, riwayat awal, jatuh tempo
export type EmployeeApd = {
  employee: { id: string; name: string; code: string | null; jobTitle: string | null; site: string; locationId: string | null; status: string };
  holdings: HoldingRow[];
  sizes: Record<string, string>;
  history: { id: string; typeId: string; typeName: string; issuedOn: string; qty: number | null; size: string | null; note: string | null }[];
  moves: MoveRow[];
};
export async function getEmployeeApd(supabase: ServerClient, id: string): Promise<EmployeeApd | null> {
  const { data: e } = await supabase.from("employees").select("id, name, code, job_title, location_id, status").eq("id", id).maybeSingle();
  if (!e) return null;
  const [holdings, sizes, history, moves, names, types] = await Promise.all([
    supabase.rpc("apd_holdings", { p_employee: id }),
    supabase.from("apd_employee_sizes").select("type_id, size").eq("employee_id", id),
    supabase.from("apd_issue_history").select("id, type_id, issued_on, qty, size, note").eq("employee_id", id).order("issued_on", { ascending: false }).limit(500),
    listMoves(supabase, { employee: id, kinds: ["out", "return"] }, null, 300),
    getLocationNames(supabase),
    supabase.from("apd_types").select("id, name"),
  ]);
  for (const r of [holdings, sizes, history, types]) if (r.error) throw r.error;
  const typeName = new Map((types.data ?? []).map((t) => [t.id, t.name]));
  return {
    employee: { id: e.id, name: e.name, code: e.code, jobTitle: e.job_title, site: e.location_id ? (names.get(e.location_id) ?? "-") : "-", locationId: e.location_id, status: e.status },
    holdings: (holdings.data ?? []).map(mapHolding),
    sizes: Object.fromEntries((sizes.data ?? []).map((x) => [x.type_id, x.size])),
    history: (history.data ?? []).map((h) => ({ id: h.id, typeId: h.type_id, typeName: typeName.get(h.type_id) ?? "-", issuedOn: h.issued_on, qty: h.qty, size: h.size, note: h.note })),
    moves,
  };
}
