// Kit Impor Data (rancangan §2.12): definisi per target = kolom, aturan validasi (zod), kunci unik, contoh.
// Aman client + server (wizard memvalidasi di browser; Server Action memvalidasi ULANG sebelum commit).
import { z } from "zod";

export type ImportColumn = {
  key: string;
  label: string;
  required?: boolean;
  /** nama kolom lain yang dikenali saat pemetaan otomatis (huruf kecil) */
  aliases: string[];
  example: string;
  hint?: string;
};

export type ImportTargetId =
  | "employees" | "certificates" | "mcu" | "site_permits"
  | "mnt_units" | "mnt_downtime" | "mnt_ps" | "mnt_backlog" | "mnt_lib" | "mnt_scrap"
  | "tsp_realizations"
  | "apd_items" | "apd_in" | "apd_out" | "apd_return" | "apd_opname" | "apd_sizes";
/** people = HR/HSE/admin; maintenance = Service/Maintenance/HSE/admin (cermin data sistem maintenance, fase 5); tsp = HSE/Pengawas/PJO (realisasi TSP);
 *  apd = HSE/HSE Senior/SCM/admin (Monitoring APD; ukuran karyawan juga HR) */
export type ImportGroup = "people" | "maintenance" | "tsp" | "apd";
export type ImportMode = "insert" | "upsert";

export type ImportTarget = {
  id: ImportTargetId;
  group: ImportGroup;
  label: string;
  description: string;
  /** butuh pilihan site tujuan (target lain memakai site karyawan) */
  needsSite: boolean;
  columns: ImportColumn[];
  /** kunci unik baris di dalam file (deteksi duplikat); null = tanpa cek duplikat (mis. transaksi stok) */
  keyOf: (d: Record<string, string>) => string | null;
  keyLabel: string;
  schema: z.ZodType<Record<string, string>, z.ZodTypeDef, Record<string, string>>;
  /** mode yang boleh (default keduanya); satu mode = pilihan mode disembunyikan */
  modes?: ImportMode[];
  /** butuh pilihan gudang APD bawaan (dipakai bila kolom Gudang kosong) */
  warehouse?: boolean;
  /** nama sheet yang dibaca lebih dulu bila ada (file Excel Monitoring APD asli bisa diunggah langsung) */
  sheetNames?: string[];
  /** nama sheet data di template (default "Data") */
  templateSheet?: string;
};

/** Siapa boleh mengimpor target ini (cermin import_commit di DB; DB tetap penjaga terakhir). */
export function canImportTarget(a: { isAdmin: boolean; writer: boolean; functions: readonly string[] }, t: ImportTarget): boolean {
  if (a.isAdmin) return true;
  if (!a.writer) return false;
  const has = (...f: string[]) => f.some((x) => a.functions.includes(x));
  if (t.group === "people") return has("hr", "hse");
  if (t.group === "maintenance") return has("maintenance", "hse");
  if (t.group === "tsp") return has("hse", "pengawas", "pjo");
  return has("hse", "hse_senior", "scm") || (t.id === "apd_sizes" && has("hr"));
}

// ---------------------------------------------------------------- normalisasi nilai sel
const clean = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();

/** Tanggal: YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, atau nomor seri Excel. "" bila kosong; null bila tidak dikenali. */
export function normalizeDate(raw: string): string | null {
  const v = clean(raw);
  if (!v) return "";
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(v);
  if (!m) {
    const d = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v);
    if (d) m = [d[0], d[3], d[2].padStart(2, "0"), d[1].padStart(2, "0")] as unknown as RegExpExecArray;
  }
  if (!m && /^\d{5}$/.test(v)) {
    const ms = Date.UTC(1899, 11, 30) + Number(v) * 86_400_000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  const t = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== iso ? null : iso;
}

const text = (min: number, max: number, label: string) =>
  z.string().transform(clean).pipe(z.string().min(min, `${label} wajib diisi`).max(max, `${label} terlalu panjang (maks. ${max})`));
const optText = (max: number, label: string) => z.string().transform(clean).pipe(z.string().max(max, `${label} terlalu panjang (maks. ${max})`));
const reqDate = (label: string) =>
  z.string().transform((v, ctx) => {
    const n = normalizeDate(v);
    if (n === null || n === "") {
      ctx.addIssue({ code: "custom", message: n === "" ? `${label} wajib diisi` : `${label} bukan tanggal yang valid (pakai 31/12/2026 atau 2026-12-31)` });
      return z.NEVER;
    }
    return n;
  });
const optDate = (label: string) =>
  z.string().transform((v, ctx) => {
    const n = normalizeDate(v);
    if (n === null) {
      ctx.addIssue({ code: "custom", message: `${label} bukan tanggal yang valid (pakai 31/12/2026 atau 2026-12-31)` });
      return z.NEVER;
    }
    return n;
  });
const oneOf = (label: string, map: Record<string, string>, fallback: string | null) =>
  z.string().transform((v, ctx) => {
    const k = clean(v).toLowerCase();
    if (!k) {
      if (fallback === null) {
        ctx.addIssue({ code: "custom", message: `${label} wajib diisi` });
        return z.NEVER;
      }
      return fallback;
    }
    const hit = map[k];
    if (!hit) {
      ctx.addIssue({ code: "custom", message: `${label} "${clean(v)}" tidak dikenal. Pilihan: ${[...new Set(Object.values(map))].join(", ")}` });
      return z.NEVER;
    }
    return hit;
  });

const EMPLOYMENT = Object.fromEntries(["PKWTT", "PKWT", "Harian", "Magang", "Mitra"].map((x) => [x.toLowerCase(), x]));
const EMP_STATUS = { aktif: "active", active: "active", nonaktif: "inactive", "non-aktif": "inactive", inactive: "inactive" };
const MCU_RESULT = { fit: "fit", "fit dengan catatan": "fit_note", "fit dgn catatan": "fit_note", "fit with note": "fit_note", fit_note: "fit_note", "tidak fit": "unfit", unfit: "unfit" };

/** Angka desimal: koma atau titik, 0..max. */
const hoursNum = (label: string, max: number) =>
  z.string().transform((v, ctx) => {
    const t = clean(v).replace(",", ".");
    if (!/^\d+(\.\d+)?$/.test(t) || Number(t) > max) {
      ctx.addIssue({ code: "custom", message: `${label} harus angka 0 sampai ${max}` });
      return z.NEVER;
    }
    return String(Number(t));
  });
const UNIT_STATUS = { aktif: "active", active: "active", standby: "standby", breakdown: "breakdown", rusak: "breakdown", dihentikan: "retired", retired: "retired", afkir: "retired", "": "active" };
const DT_KIND = { breakdown: "breakdown", rusak: "breakdown", planned: "planned", terencana: "planned", terjadwal: "planned" };
const PRIORITY = { high: "high", tinggi: "high", medium: "medium", sedang: "medium", low: "low", rendah: "low" };
const BL_STATUS = { open: "open", terbuka: "open", baru: "open", done: "done", selesai: "done", closed: "done", ditutup: "done" };

/** Angka (koma atau titik), 0..max; kosong diizinkan bila `optional`. */
const qtyNum = (label: string, max: number, optional = false) =>
  z.string().transform((v, ctx) => {
    const t = clean(v).replace(",", ".");
    if (!t && optional) return "";
    if (!/^\d+(\.\d+)?$/.test(t) || Number(t) > max) {
      ctx.addIssue({ code: "custom", message: t ? `${label} harus angka 0 sampai ${max}` : `${label} wajib diisi` });
      return z.NEVER;
    }
    return String(Number(t));
  });
/** Bulan: YYYY-MM, MM/YYYY, MM-YYYY, atau tanggal/nomor seri Excel apa pun di bulan itu → YYYY-MM-01. */
const monthVal = (label: string) =>
  z.string().transform((v, ctx) => {
    const t = clean(v);
    let ym: string | null = null;
    let m = /^(\d{4})-(\d{1,2})$/.exec(t);
    if (m) ym = `${m[1]}-${m[2].padStart(2, "0")}`;
    else if ((m = /^(\d{1,2})[/-](\d{4})$/.exec(t))) ym = `${m[2]}-${m[1].padStart(2, "0")}`;
    else {
      const d = normalizeDate(t);
      if (d) ym = d.slice(0, 7);
    }
    if (!ym || !/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) {
      ctx.addIssue({ code: "custom", message: t ? `${label} bukan bulan yang valid (pakai 2026-10 atau 10/2026)` : `${label} wajib diisi` });
      return z.NEVER;
    }
    return `${ym}-01`;
  });
const intIn = (label: string, min: number, max: number) =>
  z.string().transform((v, ctx) => {
    const t = clean(v);
    if (!/^\d+$/.test(t) || Number(t) < min || Number(t) > max) {
      ctx.addIssue({ code: "custom", message: `${label} harus angka ${min} sampai ${max}` });
      return z.NEVER;
    }
    return t;
  });

const strRecord = <T extends z.ZodRawShape>(shape: T) => z.object(shape) as unknown as z.ZodType<Record<string, string>, z.ZodTypeDef, Record<string, string>>;


// ---------------------------------------------------------------- Monitoring APD (32_apd_impor_template.sql). Kolom = sheet Excel "Monitoring APD".
const ITEM_STATUS = { aktif: "active", active: "active", ya: "active", nonaktif: "inactive", "non-aktif": "inactive", "tidak aktif": "inactive", inactive: "inactive" };
const itemCode = z.string().transform((v, ctx) => {
  const t = clean(v).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{1,29}$/.test(t)) {
    ctx.addIssue({ code: "custom", message: t ? `Item code "${t}" tidak valid (huruf besar, angka, tanda minus; mis. SS-01-40)` : "Item code wajib diisi" });
    return z.NEVER;
  }
  return t;
});
const COL = {
  gudang: { key: "gudang", label: "Gudang", aliases: ["gudang", "warehouse", "gudang apd"], example: "", hint: "Nama gudang seperti di Master Data. Kosong = gudang yang dipilih di langkah 1" },
  tanggal: { key: "tanggal", label: "Date", required: true, aliases: ["date", "tanggal", "tgl"], example: "05/10/2026", hint: "Tidak boleh di masa depan" },
  kode: { key: "kode", label: "Item code", required: true, aliases: ["item code", "kode", "kode barang", "code"], example: "SS-01-40" },
  namaBarang: { key: "nama_barang", label: "Item name", aliases: ["item name", "nama barang", "nama item"], example: "Krusher Safety Shoes Uk 40", hint: "Hanya informasi; barang dicari lewat Item code" },
  uom: { key: "uom", label: "UOM", aliases: ["uom", "satuan"], example: "Pasang", hint: "Hanya informasi (satuan mengikuti Master Barang)" },
  remark: { key: "catatan", label: "Remark", aliases: ["remark", "catatan", "keterangan", "note"], example: "" },
  karyawan: { key: "karyawan", label: "Karyawan", aliases: ["karyawan", "nama karyawan", "penerima", "nama"], example: "Budi Santoso" },
  nrp: { key: "nrp", label: "NRP", aliases: ["nrp", "nik", "no karyawan", "nomor karyawan"], example: "", hint: "Opsional. Bila diisi, karyawan dicari lewat NRP" },
} satisfies Record<string, ImportColumn>;
const qtyInt = (label: string, min: number) => intIn(label, min, 100_000);
const moveNote = "Satu baris = satu transaksi. Transaksi identik yang sudah tercatat ditolak (aman bila file yang sama terunggah dua kali).";

const SIZE_TYPES: { code: string; label: string; aliases: string[]; example: string }[] = [
  { code: "uniform_shirt", label: "Kemeja Safety", aliases: ["kemeja", "kemeja safety", "uk kemeja", "ukuran kemeja"], example: "L" },
  { code: "uniform_tshirt", label: "Kaos Safety", aliases: ["kaos", "kaos safety", "uk kaos", "ukuran kaos"], example: "L" },
  { code: "uniform_pants", label: "Celana / Jeans", aliases: ["celana", "jeans", "celana jeans", "uk celana"], example: "32" },
  { code: "safety_shoes", label: "Safety Shoes", aliases: ["sepatu", "safety shoes", "uk sepatu", "ukuran sepatu"], example: "41" },
  { code: "safety_helmet", label: "Helm (warna)", aliases: ["helm", "safety helmet", "warna helm"], example: "Kuning" },
  { code: "safety_glass", label: "Kacamata (warna)", aliases: ["kacamata", "safety glass"], example: "Clear" },
  { code: "safety_vest", label: "Rompi (warna)", aliases: ["rompi", "vest", "safety vest"], example: "Oranye" },
];

export const APD_IMPORT_TARGETS: Record<"apd_items" | "apd_in" | "apd_out" | "apd_return" | "apd_opname" | "apd_sizes", ImportTarget> = {
  apd_items: {
    id: "apd_items",
    group: "apd",
    label: "APD: Master Barang",
    description: "Kode barang gudang (sheet Master Barang APD). Jenis APD kosong = ditebak dari prefix kode (SS = sepatu, KM = kemeja, KS = kaos, HLM = helm, ...). Mode Perbarui: sel kosong tidak mengubah nilai lama.",
    needsSite: false,
    keyLabel: "Item code",
    keyOf: (d) => d.kode,
    templateSheet: "Master Barang APD",
    sheetNames: ["Master Barang APD"],
    columns: [
      COL.kode,
      { key: "nama", label: "Item name", required: true, aliases: ["item name", "nama", "nama barang"], example: "Krusher Safety Shoes Uk 40" },
      { key: "merek", label: "Brand", aliases: ["brand", "merek", "merk"], example: "Krusher" },
      { key: "jenis", label: "Jenis APD", aliases: ["jenis", "jenis apd", "item apd", "type"], example: "Safety Shoes", hint: "Nama atau kode jenis di Matrix APD. Kosong = ditebak dari prefix kode" },
      { key: "ukuran", label: "Ukuran / warna", aliases: ["ukuran", "size", "uk", "warna"], example: "40" },
      { key: "satuan", label: "UOM", aliases: ["uom", "satuan", "unit"], example: "Pasang", hint: "Kosong = Pcs (barang baru)" },
      { key: "minimum", label: "Stok minimum", aliases: ["stok minimum", "minimum", "min", "min stock"], example: "2" },
      { key: "status", label: "Status", aliases: ["status", "aktif"], example: "Aktif", hint: "Aktif atau Nonaktif. Kosong = tidak diubah" },
    ],
    schema: strRecord({
      kode: itemCode,
      nama: text(2, 120, "Item name"),
      merek: optText(60, "Brand"),
      jenis: optText(80, "Jenis APD"),
      ukuran: optText(20, "Ukuran"),
      satuan: optText(20, "UOM"),
      minimum: z.string().transform((v, ctx) => {
        const t = clean(v);
        if (t && !(/^\d+$/.test(t) && Number(t) <= 100_000)) {
          ctx.addIssue({ code: "custom", message: "Stok minimum harus angka 0 sampai 100000" });
          return z.NEVER;
        }
        return t;
      }),
      status: z.string().transform((v, ctx) => {
        const t = clean(v).toLowerCase();
        if (!t) return "";
        const hit = ITEM_STATUS[t as keyof typeof ITEM_STATUS];
        if (!hit) {
          ctx.addIssue({ code: "custom", message: `Status "${clean(v)}" tidak dikenal. Pilihan: Aktif, Nonaktif` });
          return z.NEVER;
        }
        return hit;
      }),
    }),
  },
  apd_in: {
    id: "apd_in",
    group: "apd",
    label: "APD: IN (barang masuk gudang)",
    description: `Penerimaan barang (sheet IN). ${moveNote} Penerimaan untuk MR pengajuan tertentu tetap lewat tombol IN Barang supaya tertaut ke pengajuannya.`,
    needsSite: false,
    warehouse: true,
    modes: ["insert"],
    keyLabel: "-",
    keyOf: () => null,
    templateSheet: "IN",
    sheetNames: ["IN"],
    columns: [
      COL.tanggal,
      { key: "ref", label: "No PR/MR", aliases: ["no pr/mr", "no mr", "no pr", "nomor mr", "no ref", "pr/mr"], example: "GMI/MR/X/26/HSE/457" },
      COL.kode,
      COL.namaBarang,
      { key: "qty", label: "Qty in", required: true, aliases: ["qty in", "qty", "jumlah"], example: "10" },
      COL.uom,
      { key: "pic", label: "PIC", aliases: ["pic", "pic penerimaan", "penerima"], example: "Istiq" },
      COL.remark,
      COL.gudang,
    ],
    schema: strRecord({
      tanggal: reqDate("Date"),
      ref: optText(60, "No PR/MR"),
      kode: itemCode,
      nama_barang: optText(200, "Item name"),
      qty: qtyInt("Qty in", 1),
      uom: optText(20, "UOM"),
      pic: optText(120, "PIC"),
      catatan: optText(500, "Remark"),
      gudang: optText(100, "Gudang"),
    }),
  },
  apd_out: {
    id: "apd_out",
    group: "apd",
    label: "APD: OUT (kirim ke karyawan / site)",
    description: `Pengiriman APD (sheet OUT). Karyawan dicari lewat NRP, atau nama + site; yang tidak ditemukan tetap tercatat sebagai nama penerima (tidak masuk APD Karyawan). Stok gudang dicek per baris. ${moveNote}`,
    needsSite: false,
    warehouse: true,
    modes: ["insert"],
    keyLabel: "-",
    keyOf: () => null,
    templateSheet: "OUT",
    sheetNames: ["OUT"],
    columns: [
      COL.tanggal,
      { key: "ref", label: "No BAST", aliases: ["no bast", "bast", "nomor bast", "no ref"], example: "BAST/APD/X/26/001" },
      COL.kode,
      COL.namaBarang,
      { key: "qty", label: "Qty", required: true, aliases: ["qty", "qty out", "jumlah"], example: "1" },
      COL.uom,
      { key: "pic", label: "PIC pengiriman", aliases: ["pic pengiriman", "pic", "pengirim"], example: "Istiq" },
      { key: "site", label: "Site", aliases: ["site", "site tujuan", "lokasi"], example: "MIFA", hint: "Nama site di Safe Hub atau kode lokasinya (mis. MIFA, MAN). Kosong = site karyawan" },
      { ...COL.karyawan, required: true },
      COL.nrp,
      COL.remark,
      COL.gudang,
    ],
    schema: strRecord({
      tanggal: reqDate("Date"),
      ref: optText(60, "No BAST"),
      kode: itemCode,
      nama_barang: optText(200, "Item name"),
      qty: qtyInt("Qty", 1),
      uom: optText(20, "UOM"),
      pic: optText(120, "PIC pengiriman"),
      site: optText(120, "Site"),
      karyawan: text(2, 120, "Karyawan"),
      nrp: optText(40, "NRP"),
      catatan: optText(500, "Remark"),
      gudang: optText(100, "Gudang"),
    }),
  },
  apd_return: {
    id: "apd_return",
    group: "apd",
    label: "APD: RETUR (kembali ke gudang)",
    description: `APD yang dikembalikan ke gudang dalam kondisi layak (sheet RETUR). ${moveNote}`,
    needsSite: false,
    warehouse: true,
    modes: ["insert"],
    keyLabel: "-",
    keyOf: () => null,
    templateSheet: "RETUR",
    sheetNames: ["RETUR"],
    columns: [
      COL.tanggal,
      { key: "ref", label: "No ref", aliases: ["no ref", "no bast", "nomor", "ref"], example: "" },
      COL.kode,
      COL.namaBarang,
      { key: "qty", label: "Qty", required: true, aliases: ["qty", "qty retur", "jumlah"], example: "1" },
      COL.uom,
      { key: "pic", label: "PIC", aliases: ["pic", "penerima"], example: "Istiq" },
      { key: "site", label: "Site", aliases: ["site", "lokasi"], example: "", hint: "Opsional, membantu mencari karyawan" },
      COL.karyawan,
      COL.nrp,
      COL.remark,
      COL.gudang,
    ],
    schema: strRecord({
      tanggal: reqDate("Date"),
      ref: optText(60, "No ref"),
      kode: itemCode,
      nama_barang: optText(200, "Item name"),
      qty: qtyInt("Qty", 1),
      uom: optText(20, "UOM"),
      pic: optText(120, "PIC"),
      site: optText(120, "Site"),
      karyawan: optText(120, "Karyawan"),
      nrp: optText(40, "NRP"),
      catatan: optText(500, "Remark"),
      gudang: optText(100, "Gudang"),
    }),
  },
  apd_opname: {
    id: "apd_opname",
    group: "apd",
    label: "APD: Stock opname",
    description: "Stok fisik per barang per gudang (mirip sheet Update Stock). Selisih dengan stok sistem dicatat sebagai Penyesuaian (+/−); barang yang belum pernah punya mutasi di gudang itu dicatat sebagai Stok awal. Stok sama = tidak ada perubahan.",
    needsSite: false,
    warehouse: true,
    modes: ["insert"],
    keyLabel: "Gudang + Item code",
    keyOf: (d) => `${d.gudang.toLowerCase()}|${d.kode}`,
    // sheet Update Stock Excel lama tidak memuat nilai STOCK (rumus tanpa hasil tersimpan), jadi tidak dibaca otomatis
    templateSheet: "Update Stock",
    columns: [
      COL.kode,
      COL.namaBarang,
      { key: "stok", label: "Stok fisik", required: true, aliases: ["stok fisik", "stock", "stok", "hasil hitung", "qty fisik"], example: "12" },
      { key: "tanggal", label: "Tanggal opname", aliases: ["tanggal opname", "tanggal", "date", "tgl"], example: "", hint: "Kosong = hari ini" },
      COL.remark,
      COL.gudang,
    ],
    schema: strRecord({
      kode: itemCode,
      nama_barang: optText(200, "Item name"),
      stok: intIn("Stok fisik", 0, 100_000),
      tanggal: optDate("Tanggal opname"),
      catatan: optText(300, "Remark"),
      gudang: optText(100, "Gudang"),
    }),
  },
  apd_sizes: {
    id: "apd_sizes",
    group: "apd",
    label: "APD: Ukuran karyawan",
    description: "Ukuran baju, celana, sepatu, dan warna helm/kacamata/rompi per karyawan (mirip sheet Populasi Manpower); dipakai mengisi form pengajuan otomatis. Karyawan dicari lewat NRP, atau nama + site. Sel kosong = ukuran lama tidak diubah.",
    needsSite: false,
    modes: ["upsert"],
    keyLabel: "NRP / Nama + Site",
    keyOf: (d) => (d.nrp ? `nrp|${d.nrp.toLowerCase()}` : `${d.nama.toLowerCase()}|${d.site.toLowerCase()}`),
    templateSheet: "Ukuran APD",
    columns: [
      COL.nrp,
      { key: "nama", label: "Nama", aliases: ["nama", "nama karyawan", "karyawan"], example: "Budi Santoso", hint: "Wajib bila NRP kosong" },
      { key: "site", label: "Site", aliases: ["site", "lokasi"], example: "MIFA", hint: "Nama atau kode lokasi; membantu bila ada nama yang sama" },
      ...SIZE_TYPES.map((t) => ({ key: t.code, label: t.label, aliases: t.aliases, example: t.example })),
    ],
    schema: strRecord({
      nrp: optText(40, "NRP"),
      nama: optText(120, "Nama"),
      site: optText(120, "Site"),
      ...Object.fromEntries(SIZE_TYPES.map((t) => [t.code, optText(20, t.label)])),
    }),
  },
};

export const IMPORT_TARGETS: Record<ImportTargetId, ImportTarget> = {
  employees: {
    id: "employees",
    group: "people",
    label: "Manpower (karyawan & tenaga mitra)",
    description: "Data karyawan per site. Mode Perbarui mencocokkan NIK; kolom kosong tidak menimpa data yang sudah ada.",
    needsSite: true,
    keyLabel: "NIK",
    keyOf: (d) => d.nik,
    columns: [
      { key: "nik", label: "NIK", required: true, aliases: ["nik", "nip", "no karyawan", "kode"], example: "GMI-0100" },
      { key: "nama", label: "Nama", required: true, aliases: ["nama", "nama karyawan", "name"], example: "Budi Santoso" },
      { key: "jabatan", label: "Jabatan", required: true, aliases: ["jabatan", "posisi", "position", "job title"], example: "Mekanik" },
      { key: "hubungan_kerja", label: "Hubungan kerja", aliases: ["hubungan kerja", "status kerja", "employment", "tipe"], example: "PKWT", hint: "PKWTT, PKWT, Harian, Magang, Mitra" },
      { key: "tanggal_mulai", label: "Tanggal mulai", aliases: ["tanggal mulai", "tgl masuk", "tanggal masuk", "join date"], example: "05/01/2026" },
      { key: "status", label: "Status", aliases: ["status", "aktif"], example: "Aktif", hint: "Aktif atau Nonaktif (kosong = Aktif)" },
      { key: "mitra", label: "Mitra", aliases: ["mitra", "perusahaan mitra", "kontraktor", "vendor"], example: "", hint: "Nama persis di daftar Kontraktor; kosong bila karyawan sendiri" },
    ],
    schema: strRecord({
      nik: text(2, 30, "NIK"),
      nama: text(2, 120, "Nama"),
      jabatan: text(2, 80, "Jabatan"),
      hubungan_kerja: oneOf("Hubungan kerja", EMPLOYMENT, ""),
      tanggal_mulai: optDate("Tanggal mulai"),
      status: oneOf("Status", EMP_STATUS, ""),
      mitra: optText(200, "Mitra"),
    }),
  },
  certificates: {
    id: "certificates",
    group: "people",
    label: "Sertifikat kompetensi",
    description: "Sertifikat per karyawan. Kompetensi ditulis dengan kode atau nama yang ada di Matriks Kompetensi. Berlaku sampai kosong = seumur hidup.",
    needsSite: false,
    keyLabel: "NIK + kompetensi + nomor",
    keyOf: (d) => `${d.nik}|${d.kompetensi.toLowerCase()}|${d.nomor}`,
    columns: [
      { key: "nik", label: "NIK", required: true, aliases: ["nik", "nip"], example: "GMI-0017" },
      { key: "kompetensi", label: "Kompetensi", required: true, aliases: ["kompetensi", "sertifikat", "jenis sertifikat", "competency"], example: "K3 Umum" },
      { key: "nomor", label: "Nomor sertifikat", aliases: ["nomor", "no sertifikat", "nomor sertifikat", "number"], example: "K3U/2024/0912" },
      { key: "penerbit", label: "Penerbit", aliases: ["penerbit", "lembaga", "issuer"], example: "Kemnaker RI" },
      { key: "tanggal_terbit", label: "Tanggal terbit", aliases: ["tanggal terbit", "terbit", "issued"], example: "20/04/2024" },
      { key: "berlaku_sampai", label: "Berlaku sampai", aliases: ["berlaku sampai", "masa berlaku", "kedaluwarsa", "expired", "valid until"], example: "20/04/2027" },
    ],
    schema: strRecord({
      nik: text(2, 30, "NIK"),
      kompetensi: text(2, 120, "Kompetensi"),
      nomor: optText(80, "Nomor"),
      penerbit: optText(120, "Penerbit"),
      tanggal_terbit: optDate("Tanggal terbit"),
      berlaku_sampai: optDate("Berlaku sampai"),
    }),
  },
  mcu: {
    id: "mcu",
    group: "people",
    label: "MCU (Medical Check Up)",
    description: "Hasil dan masa berlaku MCU. Diagnosis dan catatan medis tidak diimpor; diagnosis yang sudah ada tidak berubah. Hanya HR dan HSE.",
    needsSite: false,
    keyLabel: "NIK + tanggal MCU",
    keyOf: (d) => `${d.nik}|${d.tanggal}`,
    columns: [
      { key: "nik", label: "NIK", required: true, aliases: ["nik", "nip"], example: "GMI-0017" },
      { key: "tanggal", label: "Tanggal MCU", required: true, aliases: ["tanggal", "tanggal mcu", "tgl mcu", "tanggal pemeriksaan"], example: "10/06/2026" },
      { key: "berlaku_sampai", label: "Berlaku sampai", required: true, aliases: ["berlaku sampai", "masa berlaku", "valid until", "expired"], example: "10/06/2027" },
      { key: "hasil", label: "Hasil", required: true, aliases: ["hasil", "kesimpulan", "result"], example: "Fit", hint: "Fit, Fit dengan Catatan, Tidak Fit" },
    ],
    schema: strRecord({
      nik: text(2, 30, "NIK"),
      tanggal: reqDate("Tanggal MCU"),
      berlaku_sampai: reqDate("Berlaku sampai"),
      hasil: oneOf("Hasil", MCU_RESULT, null),
    }),
  },
  site_permits: {
    id: "site_permits",
    group: "people",
    label: "Permit site",
    description: "Permit per karyawan (Izin Masuk Site, SIMPER, dan sejenisnya).",
    needsSite: false,
    keyLabel: "NIK + permit + nomor",
    keyOf: (d) => `${d.nik}|${d.permit.toLowerCase()}|${d.nomor}`,
    columns: [
      { key: "nik", label: "NIK", required: true, aliases: ["nik", "nip"], example: "GMI-0017" },
      { key: "permit", label: "Nama permit", required: true, aliases: ["permit", "nama permit", "izin", "jenis"], example: "Izin Masuk Site" },
      { key: "nomor", label: "Nomor", aliases: ["nomor", "no permit", "number"], example: "IMS/GMI-0017" },
      { key: "berlaku_sampai", label: "Berlaku sampai", required: true, aliases: ["berlaku sampai", "masa berlaku", "expired", "valid until"], example: "31/12/2026" },
    ],
    schema: strRecord({
      nik: text(2, 30, "NIK"),
      permit: text(2, 120, "Nama permit"),
      nomor: optText(80, "Nomor"),
      berlaku_sampai: reqDate("Berlaku sampai"),
    }),
  },
  mnt_units: {
    id: "mnt_units",
    group: "maintenance",
    label: "Maintenance: Unit",
    description: "Master unit dari sistem maintenance (kode, model, site, status). Impor ini dulu sebelum downtime, PS, dan backlog.",
    needsSite: false,
    keyLabel: "Kode unit",
    keyOf: (d) => d.kode,
    columns: [
      { key: "kode", label: "Kode unit", required: true, aliases: ["kode", "kode unit", "unit", "unit code", "no unit"], example: "EX-201" },
      { key: "model", label: "Model", aliases: ["model", "tipe", "jenis unit", "nama unit"], example: "Excavator PC400" },
      { key: "site", label: "Site", required: true, aliases: ["site", "lokasi", "location"], example: "Site MIFA", hint: "Nama site persis seperti di Safe Hub" },
      { key: "status", label: "Status", aliases: ["status"], example: "Aktif", hint: "Aktif, Standby, Breakdown, Dihentikan (kosong = Aktif)" },
    ],
    schema: strRecord({
      kode: text(1, 40, "Kode unit"),
      model: optText(120, "Model"),
      site: text(2, 120, "Site"),
      status: oneOf("Status", UNIT_STATUS, "active"),
    }),
  },
  mnt_downtime: {
    id: "mnt_downtime",
    group: "maintenance",
    label: "Maintenance: Downtime",
    description: "Downtime per unit (breakdown atau terencana) untuk PA, MTBF, dan MTTR. ID sumber membuat impor ulang memperbarui, bukan menggandakan.",
    needsSite: false,
    keyLabel: "ID sumber, atau unit + tanggal + jenis + keterangan",
    keyOf: (d) => d.id_sumber || `${d.unit}|${d.tanggal}|${d.jenis}|${d.keterangan}`,
    columns: [
      { key: "unit", label: "Kode unit", required: true, aliases: ["unit", "kode unit", "kode"], example: "EX-201" },
      { key: "tanggal", label: "Tanggal", required: true, aliases: ["tanggal", "tgl", "date", "tanggal breakdown"], example: "05/10/2026" },
      { key: "jam", label: "Jam downtime", required: true, aliases: ["jam", "jam downtime", "durasi", "downtime", "hours"], example: "40", hint: "Angka 0 sampai 744" },
      { key: "jenis", label: "Jenis", required: true, aliases: ["jenis", "tipe", "kind", "kategori"], example: "breakdown", hint: "breakdown atau planned (terencana)" },
      { key: "keterangan", label: "Keterangan", aliases: ["keterangan", "catatan", "penyebab", "note"], example: "Hydraulic pump bocor" },
      { key: "id_sumber", label: "ID sumber", aliases: ["id sumber", "id", "no wo", "work order", "source id"], example: "WO-10231", hint: "Opsional, tapi disarankan" },
    ],
    schema: strRecord({
      unit: text(1, 40, "Kode unit"),
      tanggal: reqDate("Tanggal"),
      jam: hoursNum("Jam downtime", 744),
      jenis: oneOf("Jenis", DT_KIND, null),
      keterangan: optText(500, "Keterangan"),
      id_sumber: optText(80, "ID sumber"),
    }),
  },
  mnt_ps: {
    id: "mnt_ps",
    group: "maintenance",
    label: "Maintenance: PS (Planned Service)",
    description: "Rencana dan aktual Planned Service per unit untuk PS Accuracy. Aktual kosong = belum dikerjakan.",
    needsSite: false,
    keyLabel: "ID sumber, atau unit + jenis PS + tanggal rencana",
    keyOf: (d) => d.id_sumber || `${d.unit}|${d.jenis_ps.toLowerCase()}|${d.rencana}`,
    columns: [
      { key: "unit", label: "Kode unit", required: true, aliases: ["unit", "kode unit", "kode"], example: "EX-201" },
      { key: "jenis_ps", label: "Jenis PS", required: true, aliases: ["jenis ps", "ps", "jenis", "pekerjaan"], example: "PS 500 jam" },
      { key: "rencana", label: "Tanggal rencana", required: true, aliases: ["rencana", "tanggal rencana", "plan", "planned"], example: "03/10/2026" },
      { key: "aktual", label: "Tanggal aktual", aliases: ["aktual", "tanggal aktual", "actual", "selesai"], example: "03/10/2026" },
      { key: "id_sumber", label: "ID sumber", aliases: ["id sumber", "id", "no wo", "source id"], example: "PS-5521" },
    ],
    schema: strRecord({
      unit: text(1, 40, "Kode unit"),
      jenis_ps: text(1, 160, "Jenis PS"),
      rencana: reqDate("Tanggal rencana"),
      aktual: optDate("Tanggal aktual"),
      id_sumber: optText(80, "ID sumber"),
    }),
  },
  mnt_backlog: {
    id: "mnt_backlog",
    group: "maintenance",
    label: "Maintenance: Backlog",
    description: "Backlog pekerjaan per unit (prioritas, status, tanggal dibuka dan ditutup). Status Selesai wajib tanggal ditutup; Open tidak boleh.",
    needsSite: false,
    keyLabel: "ID sumber, atau unit + judul + tanggal dibuka",
    keyOf: (d) => d.id_sumber || `${d.unit}|${d.judul.toLowerCase()}|${d.dibuka}`,
    columns: [
      { key: "unit", label: "Kode unit", required: true, aliases: ["unit", "kode unit", "kode"], example: "DZ-101" },
      { key: "judul", label: "Judul backlog", required: true, aliases: ["judul", "backlog", "pekerjaan", "deskripsi", "uraian"], example: "Ganti final drive" },
      { key: "prioritas", label: "Prioritas", required: true, aliases: ["prioritas", "priority"], example: "Tinggi", hint: "Tinggi, Sedang, Rendah" },
      { key: "status", label: "Status", required: true, aliases: ["status"], example: "Open", hint: "Open atau Selesai" },
      { key: "dibuka", label: "Tanggal dibuka", required: true, aliases: ["dibuka", "tanggal dibuka", "opened", "tanggal temuan"], example: "10/09/2026" },
      { key: "ditutup", label: "Tanggal ditutup", aliases: ["ditutup", "tanggal ditutup", "closed", "selesai"], example: "" },
      { key: "id_sumber", label: "ID sumber", aliases: ["id sumber", "id", "no backlog", "source id"], example: "BL-0412" },
    ],
    schema: strRecord({
      unit: text(1, 40, "Kode unit"),
      judul: text(1, 200, "Judul backlog"),
      prioritas: oneOf("Prioritas", PRIORITY, null),
      status: oneOf("Status", BL_STATUS, null),
      dibuka: reqDate("Tanggal dibuka"),
      ditutup: optDate("Tanggal ditutup"),
      id_sumber: optText(80, "ID sumber"),
    }),
  },
  mnt_lib: {
    id: "mnt_lib",
    group: "maintenance",
    label: "Maintenance: Readiness LIB (stok part)",
    description: "Stok part per site untuk Readiness LIB dan part non-moving. Ini potret stok saat ini; impor ulang memperbarui. Part ber-minimum = stok minimum lebih dari 0.",
    needsSite: false,
    keyLabel: "Site + kode part",
    keyOf: (d) => `${d.site.toLowerCase()}|${d.kode_part.toLowerCase()}`,
    columns: [
      { key: "site", label: "Site", required: true, aliases: ["site", "lokasi", "location", "gudang"], example: "Site MIFA", hint: "Nama site persis seperti di Safe Hub" },
      { key: "kode_part", label: "Kode part", required: true, aliases: ["kode part", "part number", "part no", "kode", "material", "kode material"], example: "FLT-0101" },
      { key: "nama", label: "Nama part", required: true, aliases: ["nama", "nama part", "deskripsi", "description", "uraian"], example: "Filter oli engine" },
      { key: "satuan", label: "Satuan", aliases: ["satuan", "uom", "unit of measure"], example: "pcs" },
      { key: "stok", label: "Stok", required: true, aliases: ["stok", "stock", "qty", "jumlah", "on hand"], example: "12" },
      { key: "minimum", label: "Stok minimum", aliases: ["minimum", "stok minimum", "min", "min stock", "safety stock"], example: "6", hint: "Kosong = tidak punya batas minimum" },
      { key: "terakhir_bergerak", label: "Pergerakan terakhir", aliases: ["terakhir bergerak", "pergerakan terakhir", "last movement", "last issue", "tanggal terakhir keluar"], example: "15/09/2026", hint: "Kosong = belum pernah bergerak" },
    ],
    schema: strRecord({
      site: text(2, 120, "Site"),
      kode_part: text(1, 60, "Kode part"),
      nama: text(1, 160, "Nama part"),
      satuan: optText(20, "Satuan"),
      stok: qtyNum("Stok", 99_999_999),
      minimum: qtyNum("Stok minimum", 99_999_999, true),
      terakhir_bergerak: optDate("Pergerakan terakhir"),
    }),
  },
  mnt_scrap: {
    id: "mnt_scrap",
    group: "maintenance",
    label: "Maintenance: Metal Scrap (aktual & forecast)",
    description: "Berat scrap per site, bulan, dan jenis logam (kg). Isi aktual untuk bulan yang sudah berjalan dan forecast untuk rencana; minimal salah satu.",
    needsSite: false,
    keyLabel: "Site + bulan + jenis logam",
    keyOf: (d) => `${d.site.toLowerCase()}|${d.bulan}|${d.logam.toLowerCase()}`,
    columns: [
      { key: "site", label: "Site", required: true, aliases: ["site", "lokasi", "location"], example: "Site MIFA", hint: "Nama site persis seperti di Safe Hub" },
      { key: "bulan", label: "Bulan", required: true, aliases: ["bulan", "periode", "month", "tanggal"], example: "2026-10", hint: "2026-10 atau 10/2026" },
      { key: "logam", label: "Jenis logam", required: true, aliases: ["logam", "jenis logam", "metal", "jenis scrap", "material"], example: "Besi/baja" },
      { key: "aktual_kg", label: "Aktual (kg)", aliases: ["aktual", "aktual kg", "actual", "actual kg", "realisasi"], example: "4200" },
      { key: "forecast_kg", label: "Forecast (kg)", aliases: ["forecast", "forecast kg", "rencana", "target"], example: "4000" },
    ],
    schema: strRecord({
      site: text(2, 120, "Site"),
      bulan: monthVal("Bulan"),
      logam: text(1, 60, "Jenis logam"),
      aktual_kg: qtyNum("Aktual (kg)", 99_999_999, true),
      forecast_kg: qtyNum("Forecast (kg)", 99_999_999, true),
    }),
  },
  tsp_realizations: {
    id: "tsp_realizations",
    group: "tsp",
    label: "TSP: Realisasi bulanan",
    description: "Realisasi per program TSP per bulan. Program dicari lewat site + tahun + nomor program (harus sudah dibuat di TSP). Bulan yang evaluasinya sudah disetujui terkunci; bukti file tetap diunggah di halaman TSP.",
    needsSite: false,
    keyLabel: "Site + tahun + no program + bulan",
    keyOf: (d) => `${d.site.toLowerCase()}|${d.tahun}|${d.no_program.toLowerCase()}|${d.bulan}`,
    columns: [
      { key: "site", label: "Site", required: true, aliases: ["site", "lokasi", "location"], example: "Site MIFA", hint: "Nama site persis seperti di Safe Hub" },
      { key: "tahun", label: "Tahun", required: true, aliases: ["tahun", "year"], example: "2026" },
      { key: "no_program", label: "No program", required: true, aliases: ["no program", "no", "nomor", "nomor program", "kode program"], example: "3.5" },
      { key: "bulan", label: "Bulan (1-12)", required: true, aliases: ["bulan", "month", "bln"], example: "10", hint: "Angka 1 sampai 12" },
      { key: "aktual", label: "Aktual", required: true, aliases: ["aktual", "realisasi", "actual", "jumlah"], example: "1" },
      { key: "catatan", label: "Catatan", aliases: ["catatan", "keterangan", "note"], example: "" },
    ],
    schema: strRecord({
      site: text(2, 120, "Site"),
      tahun: intIn("Tahun", 2020, 2100),
      no_program: text(1, 12, "No program"),
      bulan: intIn("Bulan", 1, 12),
      aktual: intIn("Aktual", 0, 366),
      catatan: optText(1000, "Catatan"),
    }),
  },
  ...APD_IMPORT_TARGETS,
};

export const IMPORT_TARGET_LIST = Object.values(IMPORT_TARGETS);
export const MAX_IMPORT_ROWS = 1000;

/** Aturan antar-kolom (cermin RPC; DB tetap memeriksa lagi). */
function crossCheck(id: ImportTargetId, d: Record<string, string>): string | null {
  if (id === "mnt_backlog") {
    if (d.status === "done" && !d.ditutup) return "Backlog Selesai wajib punya tanggal ditutup";
    if (d.status === "open" && d.ditutup) return "Backlog Open tidak boleh punya tanggal ditutup";
    if (d.ditutup && d.ditutup < d.dibuka) return "Tanggal ditutup tidak boleh sebelum tanggal dibuka";
  }
  if (id === "mnt_scrap" && !d.aktual_kg && !d.forecast_kg) return "Isi aktual atau forecast (kg)";
  if (id === "mcu" && d.berlaku_sampai < d.tanggal) return "Berlaku sampai tidak boleh sebelum tanggal MCU";
  if (id === "apd_sizes") {
    if (!d.nrp && !d.nama) return "Isi NRP atau Nama";
    if (!SIZE_TYPES.some((t) => d[t.code])) return "Tidak ada ukuran yang diisi (baris dilewati)";
  }
  return null;
}

/** Tebak pemetaan kolom file → kolom target dari nama header. */
export function autoMap(target: ImportTarget, headers: string[]): Record<string, number | null> {
  const norm = headers.map((h) => clean(h).toLowerCase());
  const used = new Set<number>();
  const out: Record<string, number | null> = {};
  for (const c of target.columns) {
    const names = [c.label.toLowerCase(), c.key.replace(/_/g, " "), ...c.aliases];
    const idx = norm.findIndex((h, i) => !used.has(i) && names.includes(h));
    out[c.key] = idx >= 0 ? idx : null;
    if (idx >= 0) used.add(idx);
  }
  return out;
}

export type RowResult = { n: number; d: Record<string, string> | null; errors: string[] };

/**
 * Terapkan pemetaan lalu validasi tiap baris. `n` = nomor baris di file (baris 1 = header).
 * Duplikat kunci di dalam file ditandai pada kemunculan KEDUA dan seterusnya.
 */
export function validateRows(target: ImportTarget, table: string[][], mapping: Record<string, number | null>): RowResult[] {
  const seen = new Map<string, number>();
  return table.map((cells, i) => {
    const n = i + 2;
    const raw: Record<string, string> = {};
    for (const c of target.columns) {
      const idx = mapping[c.key];
      raw[c.key] = idx === null || idx === undefined ? "" : clean(cells[idx]);
    }
    const parsed = target.schema.safeParse(raw);
    if (!parsed.success) return { n, d: null, errors: parsed.error.issues.map((x) => x.message) };
    const cross = crossCheck(target.id, parsed.data);
    if (cross) return { n, d: null, errors: [cross] };
    const k = target.keyOf(parsed.data);
    if (k === null) return { n, d: parsed.data, errors: [] };
    const key = k.toLowerCase();
    const first = seen.get(key);
    if (first !== undefined) return { n, d: null, errors: [`Duplikat di file: ${target.keyLabel} sama dengan baris ${first}`] };
    seen.set(key, n);
    return { n, d: parsed.data, errors: [] };
  });
}
