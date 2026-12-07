import type { Metadata } from "next";
import { Fragment } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowDownToLine, ArrowDownUp, ArrowUpFromLine, FilePlus2, Plus, Upload } from "lucide-react";
import { Content } from "@/components/list/content";
import { SortButton } from "@/components/list/data-table";
import { FilterFields, FilterMultiSelect, FilterRanges, FilterSelect } from "@/components/list/filter-panel";
import { Hl } from "@/components/list/search-highlight";
import { PageHeader } from "@/components/page-header";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  getApdSummary,
  getStockByWarehouse,
  getStockContext,
  listOpenPlans,
  holdingChips,
  itemChips,
  listApdItems,
  listApdTypes,
  listHoldings,
  listOpsRequests,
  listRequests,
  listWarehouses,
  matchesTerms,
  moveChips,
  pageItems,
  pageMoves,
  pageOf,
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
  sortBy,
  stockChips,
  typeChips,
  type ApdItem,
  type ApdType,
  type HoldingRow,
  type OpsRequest,
  type Warehouse,
} from "@/lib/apd";
import {
  ACTIVE_FILTERS,
  ACTIVE_LABELS,
  APD_TAB_LABELS,
  APD_TABS,
  FULFILLMENT,
  HOLDING_SEARCH_FIELDS,
  HOLDING_STATE,
  lineStock,
  REQUEST_STATUS,
  ITEM_SEARCH_FIELDS,
  MOVE_KIND,
  MOVE_KINDS,
  MOVE_SEARCH_FIELDS,
  MR_STATE,
  REASON_LABELS,
  REASONS,
  REQUEST_FILTER_LABELS,
  REQUEST_SEARCH_FIELDS,
  REQUEST_STATUS_FILTERS,
  SIZE_KIND_LABELS,
  SIZE_KINDS,
  SOURCE_LABELS,
  SOURCES,
  STOCK_FILTER_LABELS,
  STOCK_FILTERS,
  STOCK_SEARCH_FIELDS,
  TRACKED_FILTERS,
  TRACKED_LABELS,
  TYPE_SEARCH_FIELDS,
  VOID_FILTERS,
  VOID_LABELS,
} from "@/lib/apd-rules";
import { requireAccess } from "@/lib/auth";
import { daysBetween } from "@/lib/expiry";
import { formatDate, formatNumber, todayWib } from "@/lib/format";
import { enumParam, hrefWith, type SearchParams } from "@/lib/search-params";
import { ApdListShell, ItemsTable, MovesTable, RequestsTable, StockTable, TypesTable } from "./apd-tables";
import { parseSiteParam } from "@/lib/sites";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { ApdItemSheet, ApdTypeSheet, MoveSheet } from "./apd-sheets";
import { RequestMovesSheet, type OpsItem, type OpsWarehouse } from "./ops-sheets";

export const metadata: Metadata = { title: "Monitoring APD" };

type Supa = Awaited<ReturnType<typeof createClient>>;
const opts = <K extends string>(keys: readonly K[], labels: Record<K, string | { label: string }>) =>
  keys.map((k) => ({ value: k, label: typeof labels[k] === "string" ? (labels[k] as string) : (labels[k] as { label: string }).label }));

// Monitoring APD (fase 6): pengganti Excel "Monitoring APD GMI 2026". Stok = buku besar mutasi; jatuh tempo per karyawan dari masa periodik Matrix APD.
export default async function ApdPage({ searchParams }: PageProps<"/apd">) {
  const access = await requireAccess("viewer");
  const isAdmin = access.role === "admin" || access.platformAdmin;
  if (!isAdmin && !access.functions.some((f) => f !== "karyawan")) redirect("/apd/saya");
  const sp = await searchParams;
  const tab = enumParam(sp, "tab", APD_TABS, "ringkasan");
  const { siteId, label, sites } = await parseSiteParam(sp, access);
  const supabase = await createClient();
  const writer = isAdmin || !access.functions.includes("auditor");
  const canManage = isAdmin || (writer && access.functions.some((f) => f === "hse" || f === "hse_senior" || f === "scm"));
  const canPolicy = isAdmin || (writer && access.functions.some((f) => f === "hse" || f === "hse_senior"));
  const [items, types, warehouses, allWarehouses, ops, stockBy] = await Promise.all([
    listApdItems(supabase),
    listApdTypes(supabase),
    listWarehouses(supabase),
    listWarehouses(supabase, true),
    canManage ? listOpsRequests(supabase) : Promise.resolve([] as OpsRequest[]),
    canManage ? getStockByWarehouse(supabase) : Promise.resolve({} as Record<string, number>),
  ]);
  const typeOptions = types.filter((t) => t.isActive).map((t) => ({ value: t.id, label: t.name }));
  const itemOptions = items.filter((i) => i.isActive).map((i) => ({ value: i.id, label: `${i.code} · ${i.name}` }));
  const siteOptions = sites.map((s) => ({ value: s.id, label: s.name }));
  const whOptions = warehouses.map((w) => ({ value: w.id, label: w.name, description: w.locationName ?? undefined }));
  const opsItems: OpsItem[] = items.filter((i) => i.isActive).map((i) => ({ id: i.id, code: i.code, name: i.name, typeId: i.typeId, size: i.size, uom: i.uom }));
  const opsWh: OpsWarehouse[] = warehouses.map((w) => ({ id: w.id, name: w.name, locationName: w.locationName }));
  const ops$ = { requests: ops, items: opsItems, warehouses: opsWh, stock: stockBy };
  const { data: emps } = canManage ? await supabase.from("employees").select("id, code, name").eq("status", "active").order("name").limit(2000) : { data: [] };
  const empOptions = (emps ?? []).map((e) => ({ value: e.id, label: e.code ? `${e.name} · ${e.code}` : e.name }));

  return (
    <>
      <PageHeader
        title="Monitoring APD"
        description={`Stok gudang, pengiriman, dan jatuh tempo penggantian APD · ${label}`}
        actions={
          <>
            {canManage && <RequestMovesSheet kind="in" trigger={<Button variant="outline"><ArrowDownToLine /> IN Barang</Button>} {...ops$} />}
            {canManage && <RequestMovesSheet kind="out" trigger={<Button variant="outline"><ArrowUpFromLine /> OUT Barang</Button>} {...ops$} />}
            {writer && <Link href="/apd/pengajuan/baru" className={buttonVariants()}><FilePlus2 /> Ajukan APD</Link>}
            {canManage && <MoveSheet trigger={<Button variant="ghost" size="sm"><ArrowDownUp /> In / Out lain</Button>} warehouses={whOptions} items={itemOptions} employees={empOptions} sites={siteOptions} />}
            {(canManage || (writer && access.functions.includes("hr"))) && <Link href="/apd/impor" className={buttonVariants({ variant: "ghost", size: "sm" })}><Upload /> Impor Data</Link>}
          </>
        }
      />
      <nav className="col-span-12 flex flex-wrap gap-1 border-b" aria-label="Tab Monitoring APD">
        {APD_TABS.map((t) => (
          <Link key={t} href={hrefWith("/apd", {}, { tab: t === "ringkasan" ? null : t })} aria-current={tab === t ? "page" : undefined} className={cn("-mb-px border-b-2 px-3 py-2 text-sm", tab === t ? "border-primary font-medium text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {APD_TAB_LABELS[t]}
          </Link>
        ))}
      </nav>
      {canManage && warehouses.length === 0 && (
        <p role="note" className="col-span-12 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          Belum ada gudang APD. {isAdmin ? <Link href="/master?jenis=gudang-apd" className="font-medium underline underline-offset-2">Tambah gudang di Master Data</Link> : "Minta admin menambah gudang di Master Data"} sebelum mencatat IN/OUT.
        </p>
      )}
      {tab === "ringkasan" && <SummaryTab supabase={supabase} site={siteId} siteLabel={label} />}
      {tab === "pengajuan" && <RequestsTab supabase={supabase} sp={sp} site={siteId} siteLabel={label} canManage={canManage} ops={ops$} />}
      {tab === "stok" && <StockTab supabase={supabase} sp={sp} warehouses={allWarehouses} types={types} />}
      {tab === "mutasi" && <MovesTab supabase={supabase} sp={sp} site={siteId} canManage={canManage} items={items} warehouses={allWarehouses} />}
      {tab === "karyawan" && <HoldingsTab supabase={supabase} sp={sp} site={siteId} types={types} siteNames={Object.fromEntries(sites.map((s) => [s.id, s.name]))} />}
      {tab === "periodik" && <TypesTab sp={sp} types={types} canPolicy={canPolicy} />}
      {tab === "barang" && <ItemsTab sp={sp} items={items} types={types} typeOptions={typeOptions} canManage={canManage} />}
    </>
  );
}

function TypesTab({ sp, types, canPolicy }: { sp: SearchParams; types: ApdType[]; canPolicy: boolean }) {
  const p = parseTypeParams(sp);
  const { rows, total, page, size } = pageTypes(types, p);
  const chips = typeChips(p);
  return (
    <Content
      title="Matrix APD"
      description="Nilai awal dari Matrix APD PT. Garuda Mart Indonesia (Head of Dept HSE, 24 Februari 2026). Berlaku untuk HO, Branch & Site."
      cardAction={canPolicy ? <ApdTypeSheet trigger={<Button size="sm" variant="outline"><Plus /> Tambah Jenis</Button>} /> : undefined}
    >
      <ApdListShell
        search={{ placeholder: "Cari jenis APD, spesifikasi...", fields: TYPE_SEARCH_FIELDS }}
        chips={chips}
        filters={
          <FilterFields>
            <FilterMultiSelect param="lacak" label="Jatuh tempo" options={opts(TRACKED_FILTERS, TRACKED_LABELS)} />
            <FilterMultiSelect param="ukuran" label="Ukuran" options={opts(SIZE_KINDS, SIZE_KIND_LABELS)} />
            <FilterMultiSelect param="aktif" label="Status" options={opts(ACTIVE_FILTERS, ACTIVE_LABELS)} />
          </FilterFields>
        }
        page={page}
        size={size}
        total={total}
        itemLabel="jenis APD"
      >
        <TypesTable rows={rows} page={page} size={size} filtered={!!p.q || chips.length > 0} canPolicy={canPolicy} />
      </ApdListShell>
      <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>APD yang diganti karena rusak wajib disertai foto bukti.</li>
        <li>APD yang hilang (atau rusak karena kelalaian) diganti dengan pemotongan gaji.</li>
        <li>Permintaan APD baru atau penggantian wajib lewat Pengajuan APD.</li>
        <li>Rawat dan jaga APD agar masa pakainya sesuai periodik.</li>
      </ul>
    </Content>
  );
}

function ItemsTab({ sp, items, types, typeOptions, canManage }: { sp: SearchParams; items: ApdItem[]; types: ApdType[]; typeOptions: { value: string; label: string }[]; canManage: boolean }) {
  const p = parseItemParams(sp, types.map((t) => t.id));
  const { rows, total, page, size } = pageItems(items, types, p);
  const chips = itemChips(p, new Map(types.map((t) => [t.id, t.name])));
  return (
    <Content
      title="Barang APD"
      description={`${items.length} kode barang. Kode mengikuti gudang (SS = sepatu, KM = kemeja, KS = kaos, HLM = helm, ...).`}
      cardAction={canManage ? <ApdItemSheet trigger={<Button size="sm" variant="outline"><Plus /> Tambah Barang</Button>} types={typeOptions} /> : undefined}
    >
      <ApdListShell
        search={{ placeholder: "Cari kode, nama, merek, ukuran...", fields: ITEM_SEARCH_FIELDS }}
        chips={chips}
        filters={
          <FilterFields>
            <FilterMultiSelect param="jenis" label="Jenis APD" options={types.map((t) => ({ value: t.id, label: t.name }))} />
            <FilterMultiSelect param="aktif" label="Status" options={opts(ACTIVE_FILTERS, ACTIVE_LABELS)} />
          </FilterFields>
        }
        page={page}
        size={size}
        total={total}
        itemLabel="barang"
      >
        <ItemsTable rows={rows} page={page} size={size} filtered={!!p.q || chips.length > 0} canManage={canManage} types={typeOptions} />
      </ApdListShell>
    </Content>
  );
}

async function SummaryTab({ supabase, site, siteLabel }: { supabase: Supa; site: string | null; siteLabel: string }) {
  const [s, holdings] = await Promise.all([getApdSummary(supabase, site), listHoldings(supabase, site, { state: "semua", q: "" })]);
  const tiles: { title: string; value: string; hint: string; href: string; warn?: boolean }[] = [
    { title: "Stok tersedia", value: formatNumber(s.stockTotal), hint: `${s.itemsActive} kode barang aktif · semua gudang`, href: "/apd?tab=stok" },
    { title: "Barang kosong", value: formatNumber(s.itemsEmpty), hint: s.itemsNegative ? `${s.itemsNegative} minus: perlu stock opname` : "Stok 0 atau kurang", href: "/apd?tab=stok&status=kosong", warn: s.itemsNegative > 0 },
    { title: "Di bawah minimum", value: formatNumber(s.itemsBelowMin), hint: "Stok < stok minimum barang", href: "/apd?tab=stok&status=minimum", warn: s.itemsBelowMin > 0 },
    { title: "Menunggu approval", value: formatNumber(s.requestsPending), hint: `Pengajuan · ${siteLabel}`, href: "/apd?tab=pengajuan&status=pending_approval" },
    { title: "Belum terpenuhi", value: formatNumber(s.requestsOpen), hint: `${formatNumber(s.outstandingQty)} unit outstanding (OS)`, href: "/apd?tab=pengajuan&status=terbuka", warn: s.requestsOpen > 0 },
    { title: "Rata-rata lead time", value: s.leadDaysAvg === null ? "Belum tersedia" : `${formatNumber(s.leadDaysAvg)} hari`, hint: "Disetujui s.d. terkirim penuh, 90 hari terakhir", href: "/apd?tab=pengajuan&status=approved" },
    { title: "APD keluar 30 hari", value: formatNumber(s.out30d), hint: `Unit dikirim ke ${siteLabel}`, href: "/apd?tab=mutasi&jenis=out" },
  ];
  return (
    <>
      <DueList
        rows={holdings.filter((h) => h.state === "expired")}
        title="Sudah Lewat Jatuh Tempo"
        description={`${formatNumber(s.holdingsExpired)} APD melewati periodik Matrix APD · ${siteLabel}`}
        empty="Tidak ada APD karyawan yang lewat jatuh tempo."
        status="expired"
      />
      <DueList
        rows={holdings.filter((h) => h.state === "due_soon")}
        title="Segera Jatuh Tempo (Segera MR)"
        description={`${formatNumber(s.holdingsDueSoon)} APD masuk masa peringatan · ${siteLabel}`}
        empty="Tidak ada APD karyawan yang segera jatuh tempo."
        status="due_soon"
      />
      <div className="col-span-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((t) => (
          <Link key={t.title} href={t.href} className={cn("rounded-xl border bg-card p-4 hover:bg-accent/40", t.warn && "border-amber-300 dark:border-amber-900")}>
            <span className="text-xs text-muted-foreground">{t.title}</span>
            <strong className={cn("block text-2xl tabular-nums", t.value === "Belum tersedia" && "text-base font-medium text-muted-foreground")}>{t.value}</strong>
            <small className="text-xs text-muted-foreground">{t.hint}</small>
          </Link>
        ))}
      </div>
    </>
  );
}

const DUE_LIMIT = 12;

/** Ringkasan: karyawan dengan APD lewat / segera jatuh tempo, satu baris per karyawan, paling mendesak di atas. */
function DueList({ rows, title, description, empty, status }: { rows: HoldingRow[]; title: string; description: string; empty: string; status: "expired" | "due_soon" }) {
  const byEmp = new Map<string, { id: string; name: string; code: string | null; jobTitle: string; items: HoldingRow[] }>();
  for (const h of rows) {
    const e = byEmp.get(h.employeeId) ?? { id: h.employeeId, name: h.employeeName, code: h.employeeCode, jobTitle: h.jobTitle, items: [] };
    e.items.push(h);
    byEmp.set(h.employeeId, e);
  }
  const people = [...byEmp.values()]
    .map((e) => ({ ...e, items: e.items.sort((a, b) => a.daysLeft - b.daysLeft) }))
    .sort((a, b) => a.items[0].daysLeft - b.items[0].daysLeft);
  const shown = people.slice(0, DUE_LIMIT);
  const expired = status === "expired";
  return (
    <Content
      size="md"
      title={title}
      description={`${formatNumber(people.length)} karyawan · ${description}`}
      cardAction={people.length > 0 ? <Link href={`/apd?tab=karyawan&status=${status}`} className="text-sm underline underline-offset-2">Lihat semua</Link> : undefined}
      className={cn(people.length > 0 && (expired ? "border-red-300 dark:border-red-900" : "border-amber-300 dark:border-amber-900"))}
      bodyClassName="px-0"
    >
      {people.length === 0 ? (
        <p className="px-5 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y border-y">
          {shown.map((e) => (
            <li key={e.id} className="flex flex-wrap items-start gap-x-3 gap-y-1.5 px-5 py-2.5">
              <div className="min-w-0 flex-1">
                <Link href={`/manpower/${e.id}`} className="font-medium underline underline-offset-2">{e.name}</Link>
                <small className="block truncate text-xs text-muted-foreground">{e.code ? `${e.code} · ${e.jobTitle}` : e.jobTitle}</small>
                <span className="mt-1 flex flex-wrap gap-1">
                  {e.items.map((h) => (
                    <span key={h.typeCode} className={cn("rounded border px-1.5 py-0.5 text-xs", expired ? "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200" : "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200")}>
                      {h.typeName} · <span className="tabular-nums">{h.daysLeft < 0 ? `lewat ${-h.daysLeft} hari` : h.daysLeft === 0 ? "hari ini" : `${h.daysLeft} hari lagi`}</span>
                    </span>
                  ))}
                </span>
              </div>
              <Link href={`/apd/pengajuan/baru?karyawan=${e.id}&alasan=periodic`} className={buttonVariants({ size: "xs", variant: expired ? "default" : "outline" })}>
                <FilePlus2 /> Ajukan MR
              </Link>
            </li>
          ))}
        </ul>
      )}
      {people.length > DUE_LIMIT && (
        <Link href={`/apd?tab=karyawan&status=${status}`} className="mt-2 block px-5 text-sm text-muted-foreground underline underline-offset-2">+{formatNumber(people.length - DUE_LIMIT)} karyawan lainnya</Link>
      )}
    </Content>
  );
}


async function RequestsTab({
  supabase,
  sp,
  site,
  siteLabel,
  canManage,
  ops,
}: {
  supabase: Supa;
  sp: SearchParams;
  site: string | null;
  siteLabel: string;
  canManage: boolean;
  ops: { requests: OpsRequest[]; items: OpsItem[]; warehouses: OpsWarehouse[]; stock: Record<string, number> };
}) {
  const p = parseRequestParams(sp);
  const [all, stockCtx] = await Promise.all([listRequests(supabase, p, site, 5000), getStockContext(supabase)]);
  const { rows: paged, total, page, size } = pageRequests(all, p);
  // stok hanya untuk pengajuan yang masih perlu dipenuhi: belum disetujui (butuh = qty) / disetujui dengan sisa kirim
  const today = todayWib();
  const rows = paged.map((r) => {
    const open = ["draft", "pending_approval", "rejected"].includes(r.status) || (r.status === "approved" && r.outstanding > 0);
    return {
      ...r,
      planLateDays: open && r.plannedOn ? daysBetween(r.plannedOn, today) : null,
      items: r.items.map((l) => ({
        ...l,
        stock: open ? lineStock(stockCtx, r, { typeId: l.typeId, itemId: l.itemId, size: l.size, need: r.status === "approved" ? l.outstanding : l.qty }) : null,
      })),
    };
  });
  const chips = requestChips(p);
  const open = all.filter((r) => r.status === "approved" && r.outstanding > 0).length;
  return (
    <Content title="Pengajuan APD" description={`${formatNumber(total)} pengajuan · ${formatNumber(open)} belum terpenuhi · ${siteLabel}`}>
      <ApdListShell
        search={{ placeholder: "Cari nomor, nama, no MR...", fields: REQUEST_SEARCH_FIELDS }}
        chips={chips}
        filters={
          <>
            <FilterFields>
              <FilterSelect param="status" label="Status" options={opts(REQUEST_STATUS_FILTERS.filter((x) => x !== "semua"), REQUEST_FILTER_LABELS)} />
              <FilterMultiSelect param="alasan" label="Alasan" options={opts(REASONS, REASON_LABELS)} />
              <FilterMultiSelect param="pemenuhan" label="Pemenuhan (disetujui)" options={opts(["none", "partial", "full"] as const, FULFILLMENT)} />
              <FilterMultiSelect param="mr" label="Status MR (disetujui)" options={opts(["none", "waiting", "partial", "full"] as const, MR_STATE)} />
              <FilterMultiSelect param="sumber" label="Sumber" options={opts(SOURCES, SOURCE_LABELS)} />
            </FilterFields>
            <FilterRanges ranges={[{ kind: "date", label: "Tanggal diajukan", from: "dari", to: "sampai" }]} />
          </>
        }
        page={page}
        size={size}
        total={total}
        itemLabel="pengajuan"
      >
        <RequestsTable rows={rows} page={page} size={size} filtered={!!p.q || chips.length > 0} canManage={canManage} ops={ops} />
      </ApdListShell>
    </Content>
  );
}

async function StockTab({ supabase, sp, warehouses, types }: { supabase: Supa; sp: SearchParams; warehouses: Warehouse[]; types: ApdType[] }) {
  const p = parseStockParams(sp, { warehouses: warehouses.map((w) => w.id), types: types.map((t) => t.id) });
  const { rows, total, page, size } = await pageStock(supabase, p);
  const chips = stockChips(p, { warehouses: new Map(warehouses.map((w) => [w.id, w.name])), types: new Map(types.map((t) => [t.id, t.name])) });
  return (
    <Content
      title="Stok per Barang"
      description={`Stok = stok awal + masuk − keluar + kembali ± penyesuaian · ${p.warehouse ? warehouses.find((w) => w.id === p.warehouse)?.name : "semua gudang"}. Klik baris untuk melihat In / Out barang itu.`}
    >
      <ApdListShell
        search={{ placeholder: "Cari kode, nama barang, merek...", fields: STOCK_SEARCH_FIELDS }}
        chips={chips}
        filters={
          <FilterFields>
            <FilterSelect param="gudang" label="Gudang" allLabel="Semua gudang" options={warehouses.map((w) => ({ value: w.id, label: w.isActive ? w.name : `${w.name} (nonaktif)` }))} />
            <FilterSelect param="status" label="Status stok" options={opts(STOCK_FILTERS.filter((x) => x !== "semua"), STOCK_FILTER_LABELS)} />
            <FilterMultiSelect param="jenis" label="Jenis APD" options={types.map((t) => ({ value: t.id, label: t.name }))} />
          </FilterFields>
        }
        page={page}
        size={size}
        total={total}
        itemLabel="barang"
      >
        <StockTable rows={rows} page={page} size={size} filtered={!!p.q || chips.length > 0} />
      </ApdListShell>
    </Content>
  );
}

async function MovesTab({ supabase, sp, site, canManage, items, warehouses }: { supabase: Supa; sp: SearchParams; site: string | null; canManage: boolean; items: ApdItem[]; warehouses: Warehouse[] }) {
  const p = parseMoveParams(sp);
  const { rows, total, page, size } = await pageMoves(supabase, p, site);
  const itemNames = new Map(items.map((i) => [i.id, `${i.code} · ${i.name}`]));
  const chips = moveChips(p, { items: itemNames, warehouses: new Map(warehouses.map((w) => [w.id, w.name])) });
  return (
    <Content title="In / Out Stok" description="Gudang atau site tujuan sesuai pilihan site. Transaksi dibatalkan tetap tercatat (dicoret) dan tidak dihitung dalam stok.">
      <ApdListShell
        search={{ placeholder: "Cari penerima, no ref, barang...", fields: MOVE_SEARCH_FIELDS }}
        chips={chips}
        filters={
          <>
            <FilterFields>
              <FilterMultiSelect param="jenis" label="Jenis" options={opts(MOVE_KINDS, MOVE_KIND)} />
              <FilterSelect param="barang" label="Barang" allLabel="Semua barang" options={items.map((i) => ({ value: i.id, label: itemNames.get(i.id)! }))} />
              <FilterSelect param="gudang" label="Gudang" allLabel="Semua gudang" options={warehouses.map((w) => ({ value: w.id, label: w.isActive ? w.name : `${w.name} (nonaktif)` }))} />
              <FilterMultiSelect param="sumber" label="Sumber" options={opts(SOURCES, SOURCE_LABELS)} />
              <FilterSelect param="batal" label="Status" options={opts(VOID_FILTERS, VOID_LABELS)} />
            </FilterFields>
            <FilterRanges ranges={[{ kind: "date", label: "Tanggal", from: "dari", to: "sampai" }]} />
          </>
        }
        page={page}
        size={size}
        total={total}
        itemLabel="transaksi"
      >
        <MovesTable rows={rows} page={page} size={size} filtered={!!p.q || chips.length > 0} canManage={canManage} />
      </ApdListShell>
    </Content>
  );
}

// Label pendek seperti kolom status sheet "Populasi Manpower" di Excel (Expired / MR / On Time).
const MATRIX_STATE: Record<string, { label: string; cell: string }> = {
  expired: { label: "Expired", cell: "bg-red-100 text-red-900 dark:bg-red-950/60 dark:text-red-200" },
  due_soon: { label: "MR", cell: "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200" },
  ok: { label: "On Time", cell: "bg-green-100 text-green-900 dark:bg-green-950/50 dark:text-green-200" },
};
const STATE_RANK: Record<string, number> = { expired: 0, due_soon: 1, ok: 2 };
const SubTh = ({ children, first }: { children: string; first?: boolean }) => <th scope="col" className={cn("border-b px-2 py-1.5 text-left font-medium whitespace-nowrap", first && "border-l")}>{children}</th>;
const SortTh = ({ id, label, dir = "asc", className }: { id: string; label: string; dir?: "asc" | "desc"; className?: string }) => (
  <th scope="col" rowSpan={2} className={cn("border-b px-2 text-left font-medium", className)}>
    <SortButton id={id} label={label} defaultDir={dir} />
  </th>
);

/**
 * Matriks APD per karyawan, mengikuti sheet "Populasi Manpower" Excel: satu baris per karyawan, satu grup kolom per jenis
 * (UK/Warna · QTY · Supply · Duedate · Days Left · status). Grup = jenis yang muncul di data (atau yang dipilih di filter);
 * kolom UK hanya untuk jenis berukuran, QTY hanya bila ada penerimaan > 1. Filter status = karyawan yang punya minimal satu
 * APD (dari jenis yang ditampilkan) berstatus itu. Halaman dihitung per karyawan.
 */
async function HoldingsTab({ supabase, sp, site, types, siteNames }: { supabase: Supa; sp: SearchParams; site: string | null; types: ApdType[]; siteNames: Record<string, string> }) {
  const p = parseHoldingParams(sp);
  const [raw, plans] = await Promise.all([listHoldings(supabase, site, { state: "semua", q: "" }), listOpenPlans(supabase, site)]);
  const today = todayWib();
  const typeNames = new Map(types.map((t) => [t.code, t.name]));
  const jobOptions = [...new Set(raw.map((h) => h.jobTitle).filter(Boolean))].sort((a, b) => a.localeCompare(b, "id")).map((j) => ({ value: j, label: j }));
  const typeOptions = types.filter((t) => raw.some((h) => h.typeCode === t.code)).map((t) => ({ value: t.code, label: t.name }));
  const all = raw.filter((h) => (!p.types.length || p.types.includes(h.typeCode)) && (!p.jobs.length || p.jobs.includes(h.jobTitle)));
  const byEmp = new Map<string, { id: string; name: string; code: string | null; jobTitle: string; site: string; cells: Map<string, HoldingRow>; worst: number; nearest: number }>();
  for (const h of all) {
    const e = byEmp.get(h.employeeId) ?? { id: h.employeeId, name: h.employeeName, code: h.employeeCode, jobTitle: h.jobTitle, site: siteNames[h.locationId] ?? "-", cells: new Map(), worst: 2, nearest: Infinity };
    e.cells.set(h.typeCode, h);
    e.worst = Math.min(e.worst, STATE_RANK[h.state] ?? 2);
    e.nearest = Math.min(e.nearest, h.daysLeft);
    byEmp.set(h.employeeId, e);
  }
  let people = [...byEmp.values()].filter(
    (e) => (p.state === "semua" || [...e.cells.values()].some((h) => h.state === p.state)) && matchesTerms([e.name, e.code, e.jobTitle], p.q),
  );
  people = people.sort((a, b) => a.site.localeCompare(b.site, "id") || a.name.localeCompare(b.name, "id"));
  if (!p.sort.isDefault) {
    const get = { site: (e: (typeof people)[number]) => e.site, nama: (e: (typeof people)[number]) => e.name, jabatan: (e: (typeof people)[number]) => e.jobTitle, mendesak: (e: (typeof people)[number]) => e.nearest };
    people = sortBy(people, get[p.sort.key], p.sort.dir);
  }
  const { rows: shown, total, page, size } = pageOf(people, p.page, p.size);
  const present = new Set(all.map((h) => h.typeCode));
  const groups = types
    .filter((t) => present.has(t.code))
    .map((t) => ({
      code: t.code,
      name: t.name,
      sizeLabel: t.sizeKind === "none" ? null : t.sizeKind === "color" ? "Warna" : "UK",
      qty: all.some((h) => h.typeCode === t.code && (h.lastQty ?? 1) > 1),
    }));
  const count = (s: string) => all.filter((h) => h.state === s).length;
  const chips = holdingChips(p, typeNames);
  const offset = (page - 1) * size;
  return (
    <Content
      title="APD Karyawan"
      description={`${formatNumber(total)} karyawan · ${count("expired")} APD expired · ${count("due_soon")} APD perlu MR. Supply = terakhir terima, Duedate = Supply + periodik Matrix APD, MR = masuk masa peringatan.`}
    >
      <ApdListShell
        search={{ placeholder: "Cari nama, NRP, jabatan...", fields: HOLDING_SEARCH_FIELDS }}
        chips={chips}
        filters={
          <FilterFields>
            <FilterSelect param="status" label="Status APD" options={Object.entries(HOLDING_STATE).map(([value, d]) => ({ value, label: d.label }))} />
            <FilterMultiSelect param="jenis" label="Jenis APD (kolom)" options={typeOptions} />
            <FilterMultiSelect param="jabatan" label="Jabatan" options={jobOptions} />
          </FilterFields>
        }
        page={page}
        size={size}
        total={total}
        itemLabel="karyawan"
      >
        {shown.length === 0 ? (
          <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            {p.q || chips.length ? "Tidak ada karyawan yang cocok dengan pencarian / filter ini." : "Belum ada riwayat APD karyawan. Riwayat terbentuk dari pengiriman (OUT) yang ditautkan ke karyawan."}
          </p>
        ) : (
          <div className="max-h-[75vh] overflow-auto rounded-lg border">
            <table className="w-max min-w-full border-separate border-spacing-0 text-xs">
              <thead className="sticky top-0 z-20 bg-muted text-muted-foreground">
                <tr>
                  <th scope="col" rowSpan={2} className="sticky left-0 z-30 w-9 border-b bg-muted px-2 py-1.5 text-left font-medium">No</th>
                  <th scope="col" rowSpan={2} className="sticky left-9 z-30 min-w-44 border-r border-b bg-muted px-2 text-left font-medium">
                    <SortButton id="nama" label="Nama" defaultDir="asc" />
                  </th>
                  <SortTh id="site" label="Site" />
                  <SortTh id="jabatan" label="Jabatan" />
                  <SortTh id="mendesak" label="Terdekat" className="text-right" />
                  {groups.map((g) => (
                    <th key={g.code} scope="colgroup" colSpan={4 + (g.sizeLabel ? 1 : 0) + (g.qty ? 1 : 0)} className="border-b border-l px-2 py-1.5 text-center font-semibold text-foreground">{g.name}</th>
                  ))}
                  <th scope="col" rowSpan={2} className="border-b border-l px-2 py-1.5 text-left font-medium">Pengajuan / Rencana kirim</th>
                </tr>
                <tr>
                  {groups.map((g) => (
                    <Fragment key={g.code}>
                      {g.sizeLabel && <SubTh first>{g.sizeLabel}</SubTh>}
                      {g.qty && <SubTh first={!g.sizeLabel}>QTY</SubTh>}
                      <SubTh first={!g.sizeLabel && !g.qty}>Supply</SubTh>
                      <SubTh>Duedate</SubTh>
                      <SubTh>Days Left</SubTh>
                      <SubTh>Status</SubTh>
                    </Fragment>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((e, i) => (
                  <tr key={e.id} className="group">
                    <td className="sticky left-0 z-10 w-9 border-t bg-card px-2 py-1.5 tabular-nums group-hover:bg-muted">{offset + i + 1}</td>
                    <td className="sticky left-9 z-10 border-t border-r bg-card px-2 py-1.5 group-hover:bg-muted">
                      <Link href={`/manpower/${e.id}`} className="font-medium underline underline-offset-2"><Hl text={e.name} /></Link>
                      <small className="block text-[11px] text-muted-foreground">{e.code ? <Hl text={e.code} /> : "NRP belum ada"}</small>
                    </td>
                    <td className="border-t px-2 py-1.5 whitespace-nowrap">{e.site}</td>
                    <td className="border-t px-2 py-1.5 whitespace-nowrap"><Hl text={e.jobTitle} /></td>
                    <td className={cn("border-t px-2 py-1.5 text-right whitespace-nowrap tabular-nums", e.nearest < 0 ? "font-semibold text-red-700 dark:text-red-400" : e.worst === 1 && "font-medium text-amber-700 dark:text-amber-400")}>
                      {e.nearest < 0 ? `lewat ${formatNumber(-e.nearest)} hr` : `${formatNumber(e.nearest)} hr`}
                    </td>
                    {groups.map((g) => {
                      const h = e.cells.get(g.code);
                      const st = h ? MATRIX_STATE[h.state] : null;
                      return (
                        <Fragment key={g.code}>
                          {g.sizeLabel && <td className="border-t border-l px-2 py-1.5">{h?.size ?? ""}</td>}
                          {g.qty && <td className={cn("border-t px-2 py-1.5 text-right tabular-nums", !g.sizeLabel && "border-l")}>{h?.lastQty ?? ""}</td>}
                          <td title={h?.lastItem} className={cn("border-t px-2 py-1.5 whitespace-nowrap tabular-nums", !g.sizeLabel && !g.qty && "border-l")}>{h ? formatDate(h.lastOn) : ""}</td>
                          <td className="border-t px-2 py-1.5 whitespace-nowrap tabular-nums">{h ? formatDate(h.nextDue) : ""}</td>
                          <td className={cn("border-t px-2 py-1.5 text-right tabular-nums", st?.cell)}>{h ? formatNumber(h.daysLeft) : ""}</td>
                          <td className={cn("border-t px-2 py-1.5 font-medium whitespace-nowrap", st?.cell)}>{st?.label ?? ""}</td>
                        </Fragment>
                      );
                    })}
                    <td className="border-t border-l px-2 py-1.5 whitespace-nowrap">
                      {plans.get(e.id)?.length ? (
                        <ul className="space-y-0.5">
                          {plans.get(e.id)!.map((x) => (
                            <li key={x.id}>
                              <Link href={`/apd/pengajuan/${x.id}`} className="font-mono underline underline-offset-2">{x.code}</Link>
                              <span className={cn("ml-1", x.plannedOn && x.plannedOn < today ? "font-medium text-red-700 dark:text-red-400" : "text-muted-foreground")}>
                                {x.plannedOn ? `rencana ${formatDate(x.plannedOn)}` : REQUEST_STATUS[x.status]?.label}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        e.worst < 2 && <Link href={`/apd/pengajuan/baru?karyawan=${e.id}&alasan=periodic`} className="underline underline-offset-2">Ajukan MR</Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ApdListShell>
    </Content>
  );
}
