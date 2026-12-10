// Master Data (rancangan §4.13): SATU konfigurasi per jenis master → halaman /master generik.
// Aman client + server (data murni + zod). Jenis yang dikelola sistem asal (site, jabatan, unit)
// hanya ditampilkan (editable: false).
import { z } from "zod";
import type { StatusColor } from "@/lib/status";

export const MASTER_KINDS = ["area", "kategori-kejadian", "kategori-temuan", "jenis-inspeksi", "jenis-objek", "objek-inspeksi", "satuan", "tingkat-risiko", "mitra", "gudang-apd", "site", "jabatan"] as const;
export type MasterKind = (typeof MASTER_KINDS)[number];
export type EditableKind = Exclude<MasterKind, "site" | "jabatan">;

export function isMasterKind(v: unknown): v is MasterKind {
  return typeof v === "string" && (MASTER_KINDS as readonly string[]).includes(v);
}
export function isEditableKind(v: unknown): v is EditableKind {
  return isMasterKind(v) && v !== "site" && v !== "jabatan";
}

export type MasterFieldType = "text" | "textarea" | "number" | "select" | "code" | "date";
/** Sumber opsi dinamis yang disusun server (lib/master.ts getMasterOptions). */
export type MasterOptionSource = "sites" | "companies" | "areas" | "objectKinds";
export type MasterField = {
  name: string;
  label: string;
  type: MasterFieldType;
  required?: boolean;
  hint?: string;
  /** opsi statis; opsi dinamis (site, perusahaan) dikirim server lewat `optionsFrom` */
  options?: { value: string; label: string }[];
  optionsFrom?: MasterOptionSource;
  /** hanya bisa diisi saat membuat (kode dipakai logika, rancangan §2.8) */
  createOnly?: boolean;
  maxLength?: number;
  /** kode tanpa garis bawah (dipakai sebagai awalan ID, mis. jenis objek) */
  codeNoUnderscore?: boolean;
};

export type MasterKindConfig = {
  label: string;
  description: string;
  editable: boolean;
  /** catatan sumber untuk master read-only */
  sourceNote?: string;
  /** label kolom tampilan (selain Nama & Status); `linkBase` = sel jadi tautan `${linkBase}/${id}` */
  columns: { key: string; label: string; optionsFrom?: MasterOptionSource; options?: { value: string; label: string }[]; linkBase?: string }[];
  /** judul kolom pertama (bawaan "Nama") */
  nameLabel?: string;
  fields: MasterField[];
};

export const RISK_COLORS: { value: StatusColor; label: string }[] = [
  { value: "green", label: "Hijau" },
  { value: "amber", label: "Kuning" },
  { value: "orange", label: "Oranye" },
  { value: "red", label: "Merah" },
  { value: "blue", label: "Biru" },
  { value: "gray", label: "Abu-abu" },
];

export const INSPECTION_COLORS: { value: StatusColor; label: string }[] = [
  { value: "blue", label: "Biru" },
  { value: "sky", label: "Biru muda" },
  { value: "amber", label: "Kuning" },
  { value: "violet", label: "Ungu" },
  { value: "green", label: "Hijau" },
  { value: "orange", label: "Oranye" },
  { value: "red", label: "Merah" },
  { value: "gray", label: "Abu-abu" },
];

export const CONTRACTOR_KINDS = [
  { value: "subkontraktor", label: "Subkontraktor" },
  { value: "vendor", label: "Vendor" },
];

const SORT_FIELD: MasterField = { name: "sort_order", label: "Urutan", type: "number", hint: "Angka kecil tampil lebih dulu." };
const CODE_FIELD: MasterField = {
  name: "code",
  label: "Kode",
  type: "code",
  required: true,
  createOnly: true,
  maxLength: 41,
  hint: "Huruf kecil, angka, garis bawah. Tidak bisa diubah setelah disimpan.",
};

/** Tautan Master Data; `from` = halaman asal (tombol Kembali di /master). */
export const masterHref = (kind: MasterKind, from?: string | null) =>
  `/master?jenis=${kind}${from ? `&dari=${encodeURIComponent(from)}` : ""}`;

export const MASTER_CONFIG: Record<MasterKind, MasterKindConfig> = {
  area: {
    label: "Area",
    description: "Area di dalam site (Workshop, Pit, Hauling Road). Dipakai sebagai lokasi kejadian, temuan, dan inspeksi.",
    editable: true,
    columns: [
      { key: "location_id", label: "Site", optionsFrom: "sites" },
      { key: "sort_order", label: "Urutan" },
    ],
    fields: [
      { name: "location_id", label: "Site", type: "select", required: true, optionsFrom: "sites" },
      { name: "name", label: "Nama area", type: "text", required: true, maxLength: 100 },
      SORT_FIELD,
    ],
  },
  "kategori-kejadian": {
    label: "Kategori Kejadian",
    description: "Pilihan kategori di form Lapor Kejadian. Kode dipakai perhitungan KPI, jadi tidak bisa diubah.",
    editable: true,
    columns: [
      { key: "code", label: "Kode" },
      { key: "sort_order", label: "Urutan" },
    ],
    fields: [
      CODE_FIELD,
      { name: "name", label: "Nama", type: "text", required: true, maxLength: 100 },
      { name: "description", label: "Keterangan", type: "textarea", maxLength: 500 },
      SORT_FIELD,
    ],
  },
  "kategori-temuan": {
    label: "Kategori Temuan",
    description: "Pilihan kategori di form Temuan. Kode dipakai laporan, jadi tidak bisa diubah.",
    editable: true,
    columns: [
      { key: "code", label: "Kode" },
      { key: "sort_order", label: "Urutan" },
    ],
    fields: [
      CODE_FIELD,
      { name: "name", label: "Nama", type: "text", required: true, maxLength: 100 },
      { name: "description", label: "Keterangan", type: "textarea", maxLength: 500 },
      SORT_FIELD,
    ],
  },
  "jenis-inspeksi": {
    label: "Jenis Inspeksi",
    description: "Jenis inspeksi/audit dengan warna di kalender. Template checklist per jenis dikelola di Inspeksi → Template.",
    editable: true,
    columns: [
      { key: "code", label: "Kode" },
      { key: "color", label: "Warna", options: INSPECTION_COLORS },
      { key: "sort_order", label: "Urutan" },
    ],
    fields: [
      CODE_FIELD,
      { name: "name", label: "Nama", type: "text", required: true, maxLength: 100 },
      { name: "color", label: "Warna kalender", type: "select", required: true, options: INSPECTION_COLORS },
      { name: "description", label: "Keterangan", type: "textarea", maxLength: 500 },
      SORT_FIELD,
    ],
  },
  "jenis-objek": {
    label: "Jenis Objek",
    description: "Jenis unit yang diinspeksi (APAR, Kotak P3K, Hydrant, ...). Kode jenis menjadi awalan ID unit, mis. apar → APAR-0001. Template inspeksi memilih jenis objek yang diperiksanya.",
    editable: true,
    columns: [
      { key: "code", label: "Kode" },
      { key: "sort_order", label: "Urutan" },
    ],
    fields: [
      {
        name: "code",
        label: "Kode (awalan ID)",
        type: "code",
        required: true,
        createOnly: true,
        maxLength: 12,
        codeNoUnderscore: true,
        hint: "Huruf kecil dan angka, maks. 12, tanpa spasi/garis bawah. Menjadi awalan ID unit (apar → APAR-0001). Tidak bisa diubah.",
      },
      { name: "name", label: "Nama", type: "text", required: true, maxLength: 100 },
      { name: "description", label: "Keterangan", type: "textarea", maxLength: 500 },
      SORT_FIELD,
    ],
  },
  satuan: {
    label: "Satuan",
    description: "Satuan untuk butir checklist inspeksi yang berisi jumlah (pcs, kg, bar, ...). Inspeksi yang sudah dimulai tetap memakai nama satuan saat itu.",
    editable: true,
    columns: [
      { key: "code", label: "Kode" },
      { key: "sort_order", label: "Urutan" },
    ],
    fields: [
      CODE_FIELD,
      { name: "name", label: "Nama satuan", type: "text", required: true, maxLength: 20, hint: "Tampil di belakang angka, mis. 5 pcs." },
      { name: "description", label: "Keterangan", type: "textarea", maxLength: 500 },
      SORT_FIELD,
    ],
  },
  "objek-inspeksi": {
    label: "Objek Inspeksi",
    nameLabel: "Lokasi detail",
    description: "Unit fisik yang diinspeksi, masing-masing dengan ID unik otomatis (calon isi QR code). Dipilih dari daftar saat menjadwalkan inspeksi. Unit dipindah = ganti area; unit tidak dipakai lagi = nonaktifkan.",
    editable: true,
    columns: [
      { key: "code", label: "ID", linkBase: "/inspeksi/objek" },
      { key: "kind_code", label: "Jenis", optionsFrom: "objectKinds" },
      { key: "area_id", label: "Site · Area", optionsFrom: "areas" },
      { key: "spec", label: "Merek / tipe" },
      { key: "expires_on", label: "Kedaluwarsa" },
    ],
    fields: [
      { name: "kind_code", label: "Jenis objek", type: "select", required: true, optionsFrom: "objectKinds", createOnly: true, hint: "ID dibuat otomatis dari jenis ini dan tidak bisa diubah." },
      { name: "company_code", label: "Perusahaan", type: "select", required: true, optionsFrom: "companies", createOnly: true },
      { name: "area_id", label: "Site · Area", type: "select", required: true, optionsFrom: "areas" },
      { name: "name", label: "Lokasi detail", type: "text", required: true, maxLength: 200, hint: "Mis. Dinding timur workshop, dekat panel listrik." },
      { name: "spec", label: "Merek / tipe / kapasitas", type: "text", maxLength: 200, hint: "Mis. Powder 6 kg. Opsional." },
      { name: "expires_on", label: "Tanggal kedaluwarsa", type: "date", hint: "Isi ulang APAR, kedaluwarsa isi P3K, dll. Opsional." },
      { name: "legacy_label", label: "Nomor label fisik lama", type: "text", maxLength: 60, hint: "Nomor yang sudah tertempel di unit sebelum ada ID sistem. Opsional." },
    ],
  },
  "tingkat-risiko": {
    label: "Tingkat Risiko",
    description: "Tingkat risiko temuan dan kejadian, dengan warna badge.",
    editable: true,
    columns: [
      { key: "code", label: "Kode" },
      { key: "color", label: "Warna", options: RISK_COLORS },
      { key: "sort_order", label: "Urutan" },
    ],
    fields: [
      CODE_FIELD,
      { name: "name", label: "Nama", type: "text", required: true, maxLength: 100 },
      { name: "color", label: "Warna badge", type: "select", required: true, options: RISK_COLORS },
      { name: "description", label: "Keterangan", type: "textarea", maxLength: 500 },
      SORT_FIELD,
    ],
  },
  mitra: {
    label: "Perusahaan Mitra",
    description: "Subkontraktor dan vendor. Legalitas, izin, dan CSMS dikelola di modul Kontraktor.",
    editable: true,
    columns: [
      { key: "company_code", label: "Perusahaan", optionsFrom: "companies" },
      { key: "kind", label: "Jenis", options: CONTRACTOR_KINDS },
    ],
    fields: [
      { name: "company_code", label: "Mitra dari perusahaan", type: "select", required: true, optionsFrom: "companies" },
      { name: "name", label: "Nama mitra", type: "text", required: true, maxLength: 200 },
      { name: "kind", label: "Jenis", type: "select", required: true, options: CONTRACTOR_KINDS },
    ],
  },
  "gudang-apd": {
    label: "Gudang APD",
    description: "Gudang tempat stok APD disimpan. Terpisah dari site: satu site bisa tanpa gudang, dan gudang bisa berada di lokasi lain. Stok, barang masuk (MR), dan pengiriman APD dicatat per gudang.",
    editable: true,
    columns: [
      { key: "company_code", label: "Perusahaan", optionsFrom: "companies" },
      { key: "location_id", label: "Lokasi fisik", optionsFrom: "sites" },
      { key: "sort_order", label: "Urutan" },
    ],
    fields: [
      { name: "company_code", label: "Perusahaan", type: "select", required: true, optionsFrom: "companies" },
      { name: "name", label: "Nama gudang", type: "text", required: true, maxLength: 100, hint: "Mis. Gudang HO, Gudang Site MIFA." },
      { name: "location_id", label: "Lokasi fisik (opsional)", type: "select", optionsFrom: "sites", hint: "Untuk batas akses site. Kosongkan bila gudang tidak terkait site tertentu." },
      { name: "description", label: "Alamat / keterangan", type: "textarea", maxLength: 500 },
      SORT_FIELD,
    ],
  },
  site: {
    label: "Site",
    description: "Site operasional. Daftar ini milik master DB Lourdes (public.locations).",
    editable: false,
    sourceNote: "Penambahan atau perubahan site dilakukan tim IT di konsol platform.",
    columns: [],
    fields: [],
  },
  jabatan: {
    label: "Jabatan",
    description: "Jabatan karyawan dari direktori platform (public.job_titles).",
    editable: false,
    sourceNote: "Jabatan dikelola tim IT di konsol platform.",
    columns: [],
    fields: [],
  },
};

// ---------------------------------------------------------------- validasi simpan

const name = (max: number) => z.string().trim().min(2, "Minimal 2 karakter").max(max, `Maksimal ${max} karakter`);
const sortOrder = z.coerce.number({ invalid_type_error: "Isi angka" }).int("Bilangan bulat").min(-9999).max(9999).default(0);
const description = z
  .string()
  .trim()
  .max(500, "Maksimal 500 karakter")
  .optional()
  .nullable()
  .transform((v) => v || null);
const code = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{1,40}$/, "Huruf kecil/angka/garis bawah, diawali huruf, 2-41 karakter");
const isActive = z.boolean().default(true);
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Maksimal ${max} karakter`)
    .optional()
    .nullable()
    .transform((v) => v || null);

export const MASTER_SCHEMAS = {
  area: z.object({ location_id: z.string().uuid("Pilih site"), name: name(100), sort_order: sortOrder, is_active: isActive }),
  "kategori-kejadian": z.object({ code, name: z.string().trim().min(1, "Wajib diisi").max(100), description, sort_order: sortOrder, is_active: isActive }),
  "kategori-temuan": z.object({ code, name: z.string().trim().min(1, "Wajib diisi").max(100), description, sort_order: sortOrder, is_active: isActive }),
  "jenis-inspeksi": z.object({
    code,
    name: z.string().trim().min(1, "Wajib diisi").max(100),
    color: z.enum(["blue", "sky", "amber", "violet", "green", "orange", "red", "gray"], { errorMap: () => ({ message: "Pilih warna" }) }),
    description,
    sort_order: sortOrder,
    is_active: isActive,
  }),
  "jenis-objek": z.object({
    code: z.string().trim().regex(/^[a-z][a-z0-9]{1,11}$/, "Huruf kecil/angka, diawali huruf, 2-12 karakter"),
    name: z.string().trim().min(1, "Wajib diisi").max(100),
    description,
    sort_order: sortOrder,
    is_active: isActive,
  }),
  satuan: z.object({ code, name: z.string().trim().min(1, "Wajib diisi").max(20, "Maksimal 20 karakter"), description, sort_order: sortOrder, is_active: isActive }),
  "objek-inspeksi": z.object({
    kind_code: z.string().min(1, "Pilih jenis objek"),
    company_code: z.string().regex(/^[A-Z][A-Z0-9_]{1,15}$/, "Pilih perusahaan"),
    area_id: z.string().uuid("Pilih area"),
    name: name(200),
    spec: optional(200),
    expires_on: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Tanggal tidak valid")
      .or(z.literal(""))
      .nullable()
      .optional()
      .transform((v) => v || null),
    legacy_label: optional(60),
    is_active: isActive,
  }),
  "tingkat-risiko": z.object({
    code,
    name: z.string().trim().min(1, "Wajib diisi").max(100),
    color: z.enum(["green", "amber", "orange", "red", "blue", "gray"], { errorMap: () => ({ message: "Pilih warna" }) }),
    description,
    sort_order: sortOrder,
    is_active: isActive,
  }),
  mitra: z.object({
    company_code: z.string().regex(/^[A-Z][A-Z0-9_]{1,15}$/, "Pilih perusahaan"),
    name: name(200),
    kind: z.enum(["subkontraktor", "vendor"], { errorMap: () => ({ message: "Pilih jenis" }) }),
    is_active: isActive,
  }),
  "gudang-apd": z.object({
    company_code: z.string().regex(/^[A-Z][A-Z0-9_]{1,15}$/, "Pilih perusahaan"),
    name: name(100),
    location_id: z.string().uuid().or(z.literal("")).nullable().optional().transform((v) => v || null),
    description,
    sort_order: sortOrder,
    is_active: isActive,
  }),
} satisfies Record<EditableKind, z.ZodTypeAny>;

/** Tabel + nilai kind master_items per jenis. */
export const MASTER_TABLES: Record<
  EditableKind,
  {
    table: "areas" | "master_items" | "contractors" | "apd_warehouses" | "inspection_objects";
    itemKind?: "incident_category" | "finding_category" | "risk_level" | "inspection_type" | "inspection_object_kind" | "inspection_unit";
  }
> = {
  area: { table: "areas" },
  "kategori-kejadian": { table: "master_items", itemKind: "incident_category" },
  "kategori-temuan": { table: "master_items", itemKind: "finding_category" },
  "jenis-inspeksi": { table: "master_items", itemKind: "inspection_type" },
  "jenis-objek": { table: "master_items", itemKind: "inspection_object_kind" },
  "objek-inspeksi": { table: "inspection_objects" },
  satuan: { table: "master_items", itemKind: "inspection_unit" },
  "tingkat-risiko": { table: "master_items", itemKind: "risk_level" },
  mitra: { table: "contractors" },
  "gudang-apd": { table: "apd_warehouses" },
};

/** Label kolom di Riwayat Aktivitas master. */
export const MASTER_FIELD_LABELS = {
  name: { label: "Nama" },
  code: { label: "Kode" },
  description: { label: "Keterangan" },
  color: { label: "Warna" },
  sort_order: { label: "Urutan", format: "number" },
  is_active: { label: "Aktif", format: "boolean" },
  location_id: { label: "Site" },
  company_code: { label: "Perusahaan" },
  kind: { label: "Jenis" },
  kind_code: { label: "Jenis objek" },
  area_id: { label: "Area" },
  spec: { label: "Merek / tipe" },
  expires_on: { label: "Kedaluwarsa", format: "date" },
  legacy_label: { label: "Label lama" },
} as const;
