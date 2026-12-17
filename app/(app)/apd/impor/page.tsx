import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Content } from "@/components/list/content";
import { PageHeader } from "@/components/page-header";
import { getLocationNames, listEmployeesBySite, listUnlinked, listWarehouses } from "@/lib/apd";
import { requireAccess } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { canImportTarget, IMPORT_TARGET_LIST, IMPORT_TARGETS, type ImportTargetId } from "@/lib/import/targets";
import { WORKBOOK_MODE_LABELS, type WorkbookMode } from "@/lib/apd-workbook";
import { enumParam } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { ImportWizard } from "../../impor/import-wizard";
import { createClient } from "@/lib/supabase/server";
import { ApdImportWizard } from "./import-wizard";
import { UnlinkedList } from "./link-list";
import { ApdPopulationWizard } from "./population-wizard";

export const metadata: Metadata = { title: "Impor Data APD" };

// Tab "File Monitoring APD" (?tab=pindahan): (1) stok & transaksi (boleh diulang: tambah / perbarui / ganti, RPC apd_import_workbook), (2) karyawan + ukuran + riwayat
// dari sheet Populasi Manpower (boleh diulang, apd_import_population), (3) tautan manual nama data lama → karyawan.
// Tab "Template" (default): impor rutin lewat template Excel (kit Impor Data, target apd_*; 32_apd_impor_template.sql).
export default async function ApdImportPage({ searchParams }: PageProps<"/apd/impor">) {
  const access = await requireAccess("viewer");
  const isAdmin = access.role === "admin" || access.platformAdmin;
  const writer = isAdmin || !access.functions.includes("auditor");
  const tab = enumParam(await searchParams, "tab", ["template", "pindahan"] as const, "template");
  const allowedTargets = IMPORT_TARGET_LIST.filter((t) => t.group === "apd" && canImportTarget({ isAdmin, writer, functions: access.functions }, t)).map((t) => t.id);
  const canStock = isAdmin || (writer && access.functions.some((f) => f === "hse" || f === "hse_senior" || f === "scm"));
  const canPeople = isAdmin || (writer && access.functions.some((f) => f === "hr" || f === "hse"));
  if (!canStock && !canPeople) redirect("/apd");
  const supabase = await createClient();
  const tabs = (
    <nav className="col-span-12 flex flex-wrap gap-1 border-b" aria-label="Jenis impor">
      {([["template", "Impor dari Template"], ["pindahan", "File Monitoring APD"]] as const).map(([k, l]) => (
        <Link key={k} href={k === "template" ? "/apd/impor" : "/apd/impor?tab=pindahan"} aria-current={tab === k ? "page" : undefined} className={cn("-mb-px border-b-2 px-3 py-2 text-sm", tab === k ? "border-primary font-medium text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
          {l}
        </Link>
      ))}
    </nav>
  );
  if (tab === "template") {
    const [warehouses, { data: jobs }] = await Promise.all([
      listWarehouses(supabase),
      supabase.from("import_jobs").select("id, target, mode, filename, total, ok_count, failed_count, created_at").like("target", "apd\\_%").order("created_at", { ascending: false }).limit(10),
    ]);
    return (
      <>
        <PageHeader title="Impor Data APD" description="Unduh template (kolom sama dengan sheet Excel Monitoring APD), isi, unggah, cocokkan kolom, periksa, lalu impor." />
        {tabs}
        <div className="col-span-12 flex flex-col gap-4">
          <ImportWizard sites={[]} defaultSite={null} allowedTargets={allowedTargets} warehouses={warehouses.map((w) => ({ id: w.id, name: w.name }))} />
          <Content title="Riwayat Impor APD" description="10 impor terakhir">
            {(jobs ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">Belum ada impor.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full min-w-[560px] text-sm">
                  <thead className="bg-muted/40 text-xs text-muted-foreground"><tr>{["Waktu", "Data", "File", "Total", "Berhasil", "Gagal"].map((h) => <th key={h} scope="col" className="px-3 py-2 text-left font-medium">{h}</th>)}</tr></thead>
                  <tbody>
                    {(jobs ?? []).map((j) => (
                      <tr key={j.id} className="border-t">
                        <td className="px-3 py-2 whitespace-nowrap">{formatDateTime(j.created_at)}</td>
                        <td className="px-3 py-2">{j.target === "apd_workbook" ? `File Monitoring APD (${WORKBOOK_MODE_LABELS[j.mode as WorkbookMode] ?? j.mode})` : IMPORT_TARGETS[j.target as ImportTargetId]?.label ?? j.target}</td>
                        <td className="px-3 py-2">{j.filename ?? "-"}</td>
                        <td className="px-3 py-2 tabular-nums">{j.total}</td>
                        <td className="px-3 py-2 tabular-nums">{j.ok_count}</td>
                        <td className={cn("px-3 py-2 tabular-nums", j.failed_count > 0 && "font-medium text-red-700 dark:text-red-400")}>{j.failed_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Content>
        </div>
      </>
    );
  }
  const [names, { data: lastMove }, unlinked, warehouses] = await Promise.all([
    getLocationNames(supabase, true),
    supabase.from("apd_stock_moves").select("warehouse_id").eq("source", "import").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    listUnlinked(supabase),
    listWarehouses(supabase),
  ]);
  const locations = [...names.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "id"));
  const employees = await listEmployeesBySite(supabase, [...new Set(unlinked.map((u) => u.locationId))]);
  const gmiWarehouses = warehouses.filter((w) => w.companyCode === "GMI").map((w) => ({ id: w.id, name: w.name }));

  return (
    <>
      <PageHeader title="Impor Data APD" description="Unggah file Excel Monitoring APD apa adanya: stok, IN, OUT, dan MR; data karyawan (Populasi Manpower); lalu tautkan nama yang belum dikenali ke karyawan." />
      {tabs}
      {canStock && (
        <ApdImportWizard
          locations={locations}
          warehouses={gmiWarehouses}
          defaultWarehouse={gmiWarehouses.find((w) => w.id === lastMove?.warehouse_id)?.id ?? null}
          isAdmin={isAdmin}
        />
      )}
      {canPeople ? (
        <ApdPopulationWizard locations={locations} />
      ) : (
        <Content title="Data Karyawan APD"><p className="text-sm text-muted-foreground">Impor karyawan dilakukan HR atau HSE.</p></Content>
      )}
      <Content
        title="Tautkan Riwayat Lama ke Karyawan"
        description={unlinked.length ? `${unlinked.length} nama dari Excel belum tertaut. Pilih karyawan yang sesuai (usulan = nama termirip di site yang sama), lalu Tautkan. Nama yang bukan karyawan (mis. vendor) boleh dibiarkan.` : "Semua pengiriman dan pengajuan lama sudah tertaut ke karyawan."}
      >
        {unlinked.length > 0 && <UnlinkedList rows={unlinked} employees={employees} />}
      </Content>
    </>
  );
}
