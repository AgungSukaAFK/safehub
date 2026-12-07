// Template impor Monitoring APD (HANYA server): sheet acuan (barang, gudang, site, jenis APD) supaya isian cocok dengan data aplikasi,
// dan template Ukuran karyawan yang sudah terisi daftar karyawan aktif + ukuran saat ini (mirip sheet Populasi Manpower).
import "server-only";
import { listApdItems, listApdTypes, listWarehouses } from "@/lib/apd";
import type { ExcelSheet } from "@/lib/excel";
import type { ImportTargetId } from "@/lib/import/targets";
import type { ServerClient } from "@/lib/supabase/server";

type Row = Record<string, string>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnySheet = ExcelSheet<any>;

export async function apdTemplate(supabase: ServerClient, target: ImportTargetId): Promise<{ rows: Row[] | null; sheets: AnySheet[] }> {
  const [types, items, warehouses, locs] = await Promise.all([
    listApdTypes(supabase),
    listApdItems(supabase),
    listWarehouses(supabase),
    supabase.schema("public").from("locations").select("id, name").eq("is_active", true).order("name"),
  ]);
  const typeName = new Map(types.map((t) => [t.id, t.name]));
  const siteName = new Map((locs.data ?? []).map((l) => [l.id, l.name]));
  const sheets: AnySheet[] = [];

  let rows: Row[] | null = null;
  if (target === "apd_sizes") {
    const [{ data: emps }, { data: sizes }] = await Promise.all([
      supabase.from("employees").select("id, code, name, location_id").eq("status", "active").order("name").limit(1000),
      supabase.from("apd_employee_sizes").select("employee_id, type_id, size").limit(10000),
    ]);
    const code = new Map(types.map((t) => [t.id, t.code]));
    const by = new Map<string, Row>();
    for (const s of sizes ?? []) by.set(s.employee_id, { ...(by.get(s.employee_id) ?? {}), [code.get(s.type_id) ?? ""]: s.size });
    rows = (emps ?? [])
      .map((e) => ({ nrp: e.code ?? "", nama: e.name, site: siteName.get(e.location_id) ?? "", ...(by.get(e.id) ?? {}) }))
      .sort((a, b) => a.site.localeCompare(b.site, "id") || a.nama.localeCompare(b.nama, "id"));
  } else {
    sheets.push({
      name: "Daftar Barang",
      columns: [
        { header: "Item code", value: (i: (typeof items)[number]) => i.code },
        { header: "Item name", value: (i: (typeof items)[number]) => i.name },
        { header: "Jenis APD", value: (i: (typeof items)[number]) => typeName.get(i.typeId) ?? "" },
        { header: "Ukuran / warna", value: (i: (typeof items)[number]) => i.size },
        { header: "UOM", value: (i: (typeof items)[number]) => i.uom },
        { header: "Status", value: (i: (typeof items)[number]) => (i.isActive ? "Aktif" : "Nonaktif") },
      ],
      rows: items,
    });
  }
  if (target !== "apd_items" && target !== "apd_sizes") {
    sheets.push({
      name: "Daftar Gudang",
      columns: [
        { header: "Gudang", value: (w: (typeof warehouses)[number]) => w.name },
        { header: "Lokasi", value: (w: (typeof warehouses)[number]) => w.locationName },
      ],
      rows: warehouses,
    });
  }
  if (target === "apd_out" || target === "apd_return" || target === "apd_sizes") {
    sheets.push({ name: "Daftar Site", columns: [{ header: "Site (nama di Safe Hub)", value: (l: { name: string }) => l.name }], rows: locs.data ?? [] });
  }
  if (target === "apd_items") {
    sheets.push({
      name: "Jenis APD",
      columns: [
        { header: "Jenis APD", value: (t: (typeof types)[number]) => t.name },
        { header: "Kode jenis", value: (t: (typeof types)[number]) => t.code },
      ],
      rows: types.filter((t) => t.isActive),
    });
  }
  return { rows, sheets };
}
