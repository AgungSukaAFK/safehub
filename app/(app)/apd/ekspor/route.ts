// Unduh Excel Monitoring APD: ?tab=<tab>&mode=filter|semua (+ parameter list tab). Loader SAMA dengan tab /apd (lib/apd-export.ts).
// tab=lengkap = workbook semua sheet (ikut pilihan site). mode=semua = tanpa filter, semua site dalam akses (RLS tetap membatasi).
import { APD_EXPORT_TABS, buildApdExport, TooManyApdRowsError, type ApdExportTab } from "@/lib/apd-export";
import { getAccess } from "@/lib/auth";
import { cctv } from "@/lib/cctv";
import { buildWorkbook, excelFileName, xlsxResponse } from "@/lib/excel";
import { parseSiteParam } from "@/lib/sites";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const access = await getAccess();
  if (!access) return new Response("Sesi berakhir. Masuk lagi.", { status: 401 });
  const isAdmin = access.role === "admin" || access.platformAdmin;
  if (!isAdmin && !access.functions.some((f) => f !== "karyawan")) return new Response("Ekspor Monitoring APD hanya untuk staf K3.", { status: 403 });

  const url = new URL(request.url);
  const tab = url.searchParams.get("tab") as ApdExportTab;
  if (!APD_EXPORT_TABS.includes(tab)) return new Response("Tab tidak dikenal.", { status: 400 });
  const mode = url.searchParams.get("mode") === "semua" ? "semua" : "filter";
  const sp = mode === "semua" ? { site: "semua" } : Object.fromEntries([...url.searchParams.keys()].map((k) => [k, url.searchParams.getAll(k)]));
  const { siteId, label, sites } = await parseSiteParam(sp, access);

  const supabase = await createClient();
  let out;
  try {
    out = await buildApdExport(supabase, tab, mode === "semua" ? {} : sp, { site: siteId, siteLabel: label, siteNames: Object.fromEntries(sites.map((s) => [s.id, s.name])), locationIds: access.locationIds });
  } catch (e) {
    if (e instanceof TooManyApdRowsError) return new Response(e.message, { status: 413 });
    console.error("[ekspor apd]", e);
    return new Response("Gagal mengambil data.", { status: 500 });
  }
  if (out.count === 0) return new Response(null, { status: 204 });

  const filters = mode === "semua" ? "Semua data (tanpa filter)" : out.filters;
  const buffer = await buildWorkbook(out.sheets, {
    title: out.title,
    scope: mode === "semua" ? "Semua site dalam akses Anda" : label,
    filters,
    exportedBy: { name: access.profile.fullName, email: access.email },
  });
  await cctv({
    category: "export",
    action: "export.excel",
    summary: `Mengunduh Excel ${out.title} (${out.count} baris)`,
    entity: "apd_requests",
    metadata: { tab, baris: out.count, mode, filter: filters },
  });
  return xlsxResponse(buffer, excelFileName(out.fileLabel, mode === "semua" ? "Semua" : null));
}
