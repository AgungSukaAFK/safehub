// Loader Master Data (rancangan §4.13). Satu bentuk baris untuk semua jenis supaya halaman /master
// generik. Jenis read-only (site, jabatan) dibaca dari master platform.
import "server-only";
import { getCompanies } from "@/lib/companies";
import { expiryOf, type Expiry } from "@/lib/expiry";
import { todayWib } from "@/lib/format";
import { MASTER_TABLES, type MasterKind } from "@/lib/master-rules";
import type { ServerClient } from "@/lib/supabase/server";

export type MasterValue = string | number | boolean | null;
/** `expiry` = status masa berlaku (dihitung server) untuk kolom `expires_on`. */
export type MasterRow = { id: string; name: string; isActive: boolean; values: Record<string, MasterValue>; expiry?: Expiry };
/** `inactive`: label tetap dipakai tabel & riwayat, tetapi tidak ditawarkan di form (kecuali nilai yang sedang dipakai baris itu). */
type Opt = { value: string; label: string; inactive?: boolean };
export type MasterOptions = { sites: Opt[]; companies: Opt[]; areas: Opt[]; objectKinds: Opt[] };

export async function getMasterOptions(supabase: ServerClient): Promise<MasterOptions> {
  const [sites, companies, areas, kinds] = await Promise.all([
    supabase.schema("public").from("locations").select("id, name, is_active").order("name"),
    getCompanies(),
    supabase.from("areas").select("id, name, location_id, is_active").order("sort_order").order("name"),
    supabase.from("master_items").select("code, name, is_active").eq("kind", "inspection_object_kind").order("sort_order").order("name"),
  ]);
  const mark = (label: string, active: boolean) => (active ? label : `${label} (nonaktif)`);
  const siteOf = new Map((sites.data ?? []).map((s) => [s.id, s]));
  return {
    sites: (sites.data ?? []).map((s) => ({ value: s.id, label: mark(s.name, s.is_active), inactive: !s.is_active })),
    companies: companies.filter((c) => !c.isGroup).map((c) => ({ value: c.code, label: c.shortName })),
    // label "Site · Area" (satu pilihan memuat site); nonaktif diberi tanda supaya data lama tetap terbaca
    areas: (areas.data ?? [])
      .map((a) => {
        const site = siteOf.get(a.location_id);
        const active = a.is_active && !!site?.is_active;
        return { value: a.id, label: mark(`${site?.name ?? "?"} · ${a.name}`, active), inactive: !active };
      })
      .sort((a, b) => a.label.localeCompare(b.label, "id")),
    objectKinds: (kinds.data ?? []).map((k) => ({ value: k.code, label: mark(k.name, k.is_active), inactive: !k.is_active })),
  };
}

export async function listMaster(supabase: ServerClient, kind: MasterKind): Promise<MasterRow[]> {
  if (kind === "site") {
    const { data, error } = await supabase.schema("public").from("locations").select("id, name, is_active").order("name");
    if (error) throw error;
    return (data ?? []).map((r) => ({ id: r.id, name: r.name, isActive: r.is_active, values: {} }));
  }
  if (kind === "jabatan") {
    const { data, error } = await supabase.schema("public").from("job_titles").select("id, name, is_active").order("name");
    if (error) throw error;
    return (data ?? []).map((r) => ({ id: r.id, name: r.name, isActive: r.is_active, values: {} }));
  }
  const t = MASTER_TABLES[kind];
  if (t.table === "areas") {
    const { data, error } = await supabase.from("areas").select("id, name, location_id, sort_order, is_active").order("sort_order").order("name");
    if (error) throw error;
    return (data ?? []).map((r) => ({ id: r.id, name: r.name, isActive: r.is_active, values: { location_id: r.location_id, name: r.name, sort_order: r.sort_order } }));
  }
  if (t.table === "apd_warehouses") {
    const { data, error } = await supabase.from("apd_warehouses").select("id, name, company_code, location_id, description, sort_order, is_active").order("sort_order").order("name");
    if (error) throw error;
    return (data ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      isActive: r.is_active,
      values: { company_code: r.company_code, name: r.name, location_id: r.location_id, description: r.description, sort_order: r.sort_order },
    }));
  }
  if (t.table === "inspection_objects") {
    const { data, error } = await supabase
      .from("inspection_objects")
      .select("id, code, company_code, kind_code, area_id, name, spec, expires_on, legacy_label, is_active")
      .order("kind_code")
      .order("code");
    if (error) throw error;
    const today = todayWib();
    return (data ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      isActive: r.is_active,
      values: {
        code: r.code,
        company_code: r.company_code,
        kind_code: r.kind_code,
        area_id: r.area_id,
        name: r.name,
        spec: r.spec,
        expires_on: r.expires_on,
        legacy_label: r.legacy_label,
      },
      expiry: expiryOf(r.expires_on, today),
    }));
  }
  if (t.table === "contractors") {
    const { data, error } = await supabase.from("contractors").select("id, name, company_code, kind, is_active").order("name");
    if (error) throw error;
    return (data ?? []).map((r) => ({ id: r.id, name: r.name, isActive: r.is_active, values: { company_code: r.company_code, name: r.name, kind: r.kind } }));
  }
  const { data, error } = await supabase
    .from("master_items")
    .select("id, code, name, description, color, sort_order, is_active")
    .eq("kind", t.itemKind!)
    .order("sort_order")
    .order("name");
  if (error) throw error;
  return (data ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    isActive: r.is_active,
    values: { code: r.code, name: r.name, description: r.description, color: r.color, sort_order: r.sort_order },
  }));
}

/** Jumlah baris per jenis (untuk tab). */
export async function countMasters(supabase: ServerClient): Promise<Record<MasterKind, number>> {
  const head = { count: "exact" as const, head: true };
  const [area, cat, fcat, itype, okind, objects, unit, risk, mitra, gudang, site, jabatan] = await Promise.all([
    supabase.from("areas").select("id", head),
    supabase.from("master_items").select("id", head).eq("kind", "incident_category"),
    supabase.from("master_items").select("id", head).eq("kind", "finding_category"),
    supabase.from("master_items").select("id", head).eq("kind", "inspection_type"),
    supabase.from("master_items").select("id", head).eq("kind", "inspection_object_kind"),
    supabase.from("inspection_objects").select("id", head),
    supabase.from("master_items").select("id", head).eq("kind", "inspection_unit"),
    supabase.from("master_items").select("id", head).eq("kind", "risk_level"),
    supabase.from("contractors").select("id", head),
    supabase.from("apd_warehouses").select("id", head),
    supabase.schema("public").from("locations").select("id", head),
    supabase.schema("public").from("job_titles").select("id", head),
  ]);
  return {
    area: area.count ?? 0,
    "kategori-kejadian": cat.count ?? 0,
    "kategori-temuan": fcat.count ?? 0,
    "jenis-inspeksi": itype.count ?? 0,
    "jenis-objek": okind.count ?? 0,
    "objek-inspeksi": objects.count ?? 0,
    satuan: unit.count ?? 0,
    "tingkat-risiko": risk.count ?? 0,
    mitra: mitra.count ?? 0,
    "gudang-apd": gudang.count ?? 0,
    site: site.count ?? 0,
    jabatan: jabatan.count ?? 0,
  };
}
