import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PackageCheck } from "lucide-react";
import { Content } from "@/components/list/content";
import { FilterFields, FilterMultiSelect, FilterRanges, FilterSelect } from "@/components/list/filter-panel";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { getStockByWarehouse, listApdItems, listStock, listWarehouses, moveChips, pageMoves, parseMoveParams } from "@/lib/apd";
import { MOVE_KIND, MOVE_KINDS, MOVE_SEARCH_FIELDS, VOID_FILTERS, VOID_LABELS } from "@/lib/apd-rules";
import { requireAccess } from "@/lib/auth";
import { formatNumber } from "@/lib/format";
import { parseSiteParam } from "@/lib/sites";
import { createClient } from "@/lib/supabase/server";
import { cn, isUuid } from "@/lib/utils";
import { ApdListShell, MovesTable } from "../../apd-tables";
import { StockAdjustSheet } from "../../stock-adjust-sheet";

export async function generateMetadata({ params }: PageProps<"/apd/stok/[id]">): Promise<Metadata> {
  const { id } = await params;
  if (!isUuid(id)) return { title: "Kartu Stok" };
  const supabase = await createClient();
  const { data } = await supabase.from("apd_items").select("code").eq("id", id).maybeSingle();
  return { title: data ? `Kartu Stok ${data.code}` : "Kartu Stok" };
}

// Kartu Stok satu barang (staf K3): stok per gudang + semua transaksi dengan saldo sebelum → sesudah dan pencatatnya.
export default async function StockCardPage({ params, searchParams }: PageProps<"/apd/stok/[id]">) {
  const access = await requireAccess("viewer");
  const isAdmin = access.role === "admin" || access.platformAdmin;
  if (!isAdmin && !access.functions.some((f) => f !== "karyawan")) redirect("/apd/saya");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const sp = await searchParams;
  const supabase = await createClient();
  // cermin apd_manager() (DB tetap penjaga terakhir)
  const canManage = isAdmin || (!access.functions.includes("auditor") && access.functions.some((f) => f === "hse" || f === "hse_senior" || f === "scm"));
  const p = { ...parseMoveParams(sp), item: id };
  const [items, warehouses, stock, totals, moves, { sites }, emps] = await Promise.all([
    listApdItems(supabase),
    listWarehouses(supabase, true),
    getStockByWarehouse(supabase),
    listStock(supabase, p.warehouse),
    pageMoves(supabase, p, null, access.locationIds),
    parseSiteParam(sp, access),
    canManage ? supabase.from("employees").select("id, code, name").eq("status", "active").order("name").limit(2000) : Promise.resolve({ data: [] }),
  ]);
  const item = items.find((i) => i.id === id);
  if (!item) notFound();
  const inScope = (locationId: string | null) => !access.locationIds || !locationId || access.locationIds.includes(locationId);
  const stocked = warehouses.filter((w) => inScope(w.locationId) && stock[`${w.id}|${id}`] !== undefined);
  const t = totals.find((r) => r.itemId === id);
  const chips = moveChips({ ...p, item: null }, { items: new Map(), warehouses: new Map(warehouses.map((w) => [w.id, w.name])) });
  const summary: [string, number][] = t
    ? [["Stok awal", t.opening], ["Masuk", t.inQty], ["Keluar", t.outQty], ["Kembali", t.returnQty], ["Penyesuaian", t.adjustQty], ["Stok sekarang", t.stock]]
    : [];

  return (
    <>
      <PageHeader
        title={`Kartu Stok ${item.code}`}
        description={[item.name, item.brand, item.size, item.isActive ? null : "Nonaktif"].filter(Boolean).join(" · ")}
        actions={
          <>
            <Link href="/apd?tab=stok" className="text-sm underline underline-offset-2">Semua stok</Link>
            {canManage && item.isActive && (
              <StockAdjustSheet
                trigger={<Button><PackageCheck /> Sesuaikan stok</Button>}
                item={item}
                warehouses={warehouses.filter((w) => w.isActive && inScope(w.locationId)).map((w) => ({ id: w.id, name: w.name }))}
                stock={stock}
                defaultWarehouse={p.warehouse}
              />
            )}
          </>
        }
      />

      <Content title="Stok" description={p.warehouse ? `Gudang ${warehouses.find((w) => w.id === p.warehouse)?.name ?? "-"}` : "Semua gudang"}>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
          {summary.map(([label, value]) => (
            <div key={label} className="rounded-lg border p-3">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className={cn("text-lg font-semibold tabular-nums", value < 0 && label === "Stok sekarang" && "text-red-700 dark:text-red-400")}>{formatNumber(value)}</dd>
            </div>
          ))}
        </dl>
        {stocked.length > 0 && (
          <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {stocked.map((w) => (
              <Link key={w.id} href={`/apd/stok/${id}?gudang=${w.id}`} aria-current={p.warehouse === w.id ? "true" : undefined} className={cn("underline underline-offset-2", p.warehouse === w.id && "font-semibold")}>
                {w.name}: {formatNumber(stock[`${w.id}|${id}`])} {item.uom}
              </Link>
            ))}
          </p>
        )}
      </Content>

      <Content title="Riwayat Transaksi" description="Saldo dihitung per gudang menurut tanggal transaksi. Transaksi yang dibatalkan tetap tampil (dicoret) tetapi tidak dihitung.">
        <ApdListShell
          search={{ placeholder: "Cari penerima, no ref, catatan...", fields: MOVE_SEARCH_FIELDS }}
          chips={chips}
          filters={
            <>
              <FilterFields>
                <FilterMultiSelect param="jenis" label="Jenis" options={MOVE_KINDS.map((k) => ({ value: k, label: MOVE_KIND[k].label }))} />
                <FilterSelect param="gudang" label="Gudang" allLabel="Semua gudang" options={warehouses.map((w) => ({ value: w.id, label: w.name, inactive: !w.isActive }))} />
                <FilterSelect param="batal" label="Status" options={VOID_FILTERS.map((k) => ({ value: k, label: VOID_LABELS[k] }))} />
              </FilterFields>
              <FilterRanges ranges={[{ kind: "date", label: "Tanggal", from: "dari", to: "sampai" }]} />
            </>
          }
          page={moves.page}
          size={moves.size}
          total={moves.total}
          itemLabel="transaksi"
        >
          <MovesTable
            rows={moves.rows}
            page={moves.page}
            size={moves.size}
            filtered={!!p.q || chips.length > 0}
            canManage={canManage}
            editOptions={
              canManage
                ? {
                    warehouses: warehouses.map((w) => ({ id: w.id, name: w.name, isActive: w.isActive })),
                    items: items.map((i) => ({ id: i.id, code: i.code, name: i.name, typeId: i.typeId, isActive: i.isActive })),
                    employees: (emps.data ?? []).map((e) => ({ value: e.id, label: e.code ? `${e.name} · ${e.code}` : e.name })),
                    sites: sites.map((s) => ({ value: s.id, label: s.name })),
                  }
                : undefined
            }
          />
        </ApdListShell>
      </Content>
    </>
  );
}
