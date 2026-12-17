// Monitoring APD (spesifikasi docs/spec/fase-6-apd.md). Aman client + server: label, status, zod.
import { z } from "zod";
import type { FieldLabel } from "@/lib/person-types";
import type { StatusDef } from "@/lib/status";

export const APD_TABS = ["ringkasan", "pengajuan", "stok", "mutasi", "karyawan", "periodik", "barang"] as const;
export type ApdTab = (typeof APD_TABS)[number];
export const APD_TAB_LABELS: Record<ApdTab, string> = {
  ringkasan: "Ringkasan",
  pengajuan: "Pengajuan",
  stok: "Stok",
  mutasi: "In / Out",
  karyawan: "APD Karyawan",
  periodik: "Matrix APD",
  barang: "Barang",
};

// ---------------------------------------------------------------- pengajuan (jenis A)
export const REQUEST_STATUS: Record<string, StatusDef> = {
  draft: { label: "Draf", color: "gray" },
  pending_approval: { label: "Menunggu Approval", color: "amber" },
  rejected: { label: "Dikembalikan", color: "red" },
  approved: { label: "Disetujui", color: "green" },
  cancelled: { label: "Dibatalkan", color: "gray" },
};
export const REQUEST_STATUS_FILTERS = ["semua", "draft", "pending_approval", "rejected", "approved", "terbuka", "cancelled"] as const;
export const REQUEST_FILTER_LABELS: Record<(typeof REQUEST_STATUS_FILTERS)[number], string> = {
  semua: "Semua",
  draft: "Draf",
  pending_approval: "Menunggu Approval",
  rejected: "Dikembalikan",
  approved: "Disetujui",
  terbuka: "Belum Terpenuhi",
  cancelled: "Dibatalkan",
};

export const REASONS = ["new_hire", "periodic", "damaged", "lost"] as const;
export type Reason = (typeof REASONS)[number];
export const REASON_LABELS: Record<Reason, string> = {
  new_hire: "Karyawan baru",
  periodic: "Penggantian berkala",
  damaged: "Rusak",
  lost: "Hilang",
};
export const REASON_HINTS: Record<Reason, string> = {
  new_hire: "Set APD awal untuk karyawan baru (Form Request APD). Tanpa alasan & foto.",
  periodic: "APD sudah mencapai masa periodik. Wajib alasan + foto APD lama.",
  damaged: "APD rusak sebelum masa periodiknya. Wajib alasan + foto APD yang rusak.",
  lost: "APD hilang (dipotong gaji sesuai Matrix APD). Wajib alasan + foto pendukung.",
};
/** Selain karyawan baru: alasan (penjelasan >= 10 karakter) + minimal satu foto wajib saat diajukan (30_apd_revisi). */
export const needsEvidence = (reason: string) => reason !== "new_hire";
/** Petunjuk foto per alasan (form & detail). */
export const EVIDENCE_HINTS: Record<Reason, string> = {
  new_hire: "Opsional untuk karyawan baru.",
  periodic: "Foto APD lama yang akan diganti.",
  damaged: "Foto APD yang rusak.",
  lost: "Foto pendukung, mis. Berita Acara kehilangan yang sudah ditandatangani.",
};

/** Pemenuhan (turunan dari OUT tertaut, P6). Bermakna hanya untuk pengajuan disetujui. */
export const FULFILLMENT: Record<string, StatusDef> = {
  none: { label: "Belum dikirim", color: "amber" },
  partial: { label: "Sebagian", color: "sky" },
  full: { label: "Terpenuhi", color: "green" },
};

/** Ringkas: rusak karena kelalaian / hilang → wajib pernyataan potong gaji (P4). */
export const needsDeduction = (reason: string, negligence: boolean) => reason === "lost" || (reason === "damaged" && negligence);

// ---------------------------------------------------------------- stok
export const MOVE_KINDS = ["opening", "in", "out", "return", "adjust"] as const;
export type MoveKind = (typeof MOVE_KINDS)[number];
export const MOVE_KIND: Record<MoveKind, StatusDef & { hint: string }> = {
  opening: { label: "Stok awal", color: "gray", hint: "Hasil stock opname pertama per barang di gudang ini (sekali)." },
  in: { label: "Masuk", color: "green", hint: "Barang diterima gudang (isi no PR/MR)." },
  out: { label: "Keluar", color: "blue", hint: "APD diserahkan ke karyawan / site (isi no BAST)." },
  return: { label: "Kembali", color: "violet", hint: "APD dikembalikan ke gudang dalam kondisi layak." },
  adjust: { label: "Penyesuaian", color: "orange", hint: "Selisih stock opname (+/-). Wajib alasan." },
};
export const MOVE_FILTERS = ["semua", ...MOVE_KINDS] as const;

export type LedgerMove = { id: string; warehouseId: string; itemId: string; kind: string; qty: number; movedOn: string; createdAt: string };
// Impor Excel mencatat banyak transaksi di waktu yang sama persis: yang menambah stok dihitung lebih dulu.
const LEDGER_ORDER: Record<string, number> = { opening: 0, in: 1, return: 2, adjust: 3, out: 4 };
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/**
 * Saldo sebelum & sesudah tiap transaksi, per gudang + barang (tanggal transaksi, lalu waktu dicatat). Masukkan SEMUA transaksi
 * berlaku barang itu (yang dibatalkan jangan ikut): saldo terakhir = stok sekarang.
 */
export function runningBalances(moves: LedgerMove[]): Map<string, { before: number; after: number }> {
  const sorted = [...moves].sort(
    (a, b) => cmp(a.movedOn, b.movedOn) || cmp(a.createdAt, b.createdAt) || (LEDGER_ORDER[a.kind] ?? 9) - (LEDGER_ORDER[b.kind] ?? 9) || cmp(a.id, b.id),
  );
  const stock = new Map<string, number>();
  const out = new Map<string, { before: number; after: number }>();
  for (const m of sorted) {
    const key = `${m.warehouseId}|${m.itemId}`;
    const before = stock.get(key) ?? 0;
    const after = before + (m.kind === "out" ? -m.qty : m.qty);
    stock.set(key, after);
    out.set(m.id, { before, after });
  }
  return out;
}

// ---------------------------------------------------------------- jatuh tempo (P9)
export const HOLDING_STATE: Record<string, StatusDef> = {
  expired: { label: "Lewat Jatuh Tempo", color: "red" },
  due_soon: { label: "Segera MR", color: "amber" },
  ok: { label: "Aman", color: "green" },
};
export const HOLDING_FILTERS = ["semua", "expired", "due_soon", "ok"] as const;

export const SIZE_KINDS = ["none", "clothing", "shoe", "waist", "color"] as const;
export const SIZE_KIND_LABELS: Record<(typeof SIZE_KINDS)[number], string> = {
  none: "Tanpa ukuran",
  clothing: "Ukuran baju (S-5XL)",
  shoe: "Nomor sepatu",
  waist: "Ukuran pinggang",
  color: "Warna",
};

/** "365 hari" → "1 tahun", dst. untuk tampilan masa periodik. */
export function intervalText(days: number | null): string {
  if (days == null) return "Tanpa periodik";
  if (days % 365 === 0) return `${days / 365} tahun`;
  if (days >= 28 && days % 30 <= 2) return `${Math.round(days / 30)} bulan`;
  if (days % 7 === 0) return `${days / 7} minggu`;
  return `${days} hari`;
}

// ---------------------------------------------------------------- riwayat (ActivityLogDialog)
export const APD_REQUEST_FIELD_LABELS: Record<string, FieldLabel> = {
  code: { label: "Nomor" },
  recipient_name: { label: "Karyawan" },
  job_title: { label: "Jabatan" },
  reason: { label: "Alasan", format: "status", statuses: Object.fromEntries(REASONS.map((r) => [r, { label: REASON_LABELS[r], color: "gray" }])) },
  negligence: { label: "Karena kelalaian", format: "boolean" },
  incident_on: { label: "Tanggal kejadian", format: "date" },
  last_received_on: { label: "Terakhir dapat APD", format: "date" },
  planned_on: { label: "Rencana kirim", format: "date" },
  explanation: { label: "Penjelasan" },
  deduction_ack: { label: "Pernyataan potong gaji", format: "boolean" },
  mr_no: { label: "No MR" },
  requested_on: { label: "Diajukan", format: "date" },
  approved_on: { label: "Disetujui", format: "date" },
  status: { label: "Status", format: "status", statuses: REQUEST_STATUS },
  evidence_count: { label: "Foto bukti", format: "number" },
  cancel_note: { label: "Alasan batal" },
  apd: { label: "APD diminta", format: "list" },
  baris: { label: "Baris dikoreksi", format: "list" },
};
export const APD_HISTORY_FIELD_LABELS: Record<string, FieldLabel> = {
  issued_on: { label: "Tanggal terima", format: "date" },
  qty: { label: "Jumlah", format: "number" },
  size: { label: "Ukuran" },
  note: { label: "Catatan" },
};
export const APD_ITEM_FIELD_LABELS: Record<string, FieldLabel> = {
  code: { label: "Kode" },
  name: { label: "Nama" },
  brand: { label: "Merek" },
  size: { label: "Ukuran" },
  uom: { label: "Satuan" },
  min_stock: { label: "Stok minimum", format: "number" },
  is_active: { label: "Aktif", format: "boolean" },
};
export const APD_TYPE_FIELD_LABELS: Record<string, FieldLabel> = {
  code: { label: "Kode" },
  name: { label: "Nama" },
  spec: { label: "Spesifikasi" },
  interval_days: { label: "Periodik (hari)", format: "number" },
  interval_label: { label: "Label periodik" },
  warn_days: { label: "Peringatan (hari)", format: "number" },
  tracked: { label: "Dilacak", format: "boolean" },
  size_kind: { label: "Jenis ukuran", format: "status", statuses: Object.fromEntries(SIZE_KINDS.map((k) => [k, { label: SIZE_KIND_LABELS[k] }])) },
  note: { label: "Keterangan" },
  is_active: { label: "Aktif", format: "boolean" },
};
export const APD_MOVE_FIELD_LABELS: Record<string, FieldLabel> = {
  kind: { label: "Jenis", format: "status", statuses: MOVE_KIND },
  qty: { label: "Jumlah", format: "number" },
  moved_on: { label: "Tanggal", format: "date" },
  ref_no: { label: "No referensi" },
  pic: { label: "PIC" },
  recipient_name: { label: "Penerima" },
  barang: { label: "Barang" },
  gudang: { label: "Gudang" },
  site_tujuan: { label: "Site tujuan" },
  note: { label: "Catatan" },
  voided_at: { label: "Dibatalkan", format: "datetime" },
  void_reason: { label: "Alasan batal" },
};

// ---------------------------------------------------------------- zod
const uuid = z.string().uuid();
const optUuid = uuid.or(z.literal("")).optional().nullable();
const reqDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Tanggal wajib diisi");
const optDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).optional().nullable();
const optText = (max: number) => z.string().trim().max(max).optional().nullable();

export const moveSchema = z
  .object({
    warehouse_id: z.string().uuid("Pilih gudang"),
    kind: z.enum(MOVE_KINDS),
    item_id: uuid,
    qty: z.coerce.number().int().refine((n) => n !== 0, "Tidak boleh 0").refine((n) => Math.abs(n) <= 100000, "Terlalu besar"),
    moved_on: reqDate,
    ref_no: optText(60),
    pic: optText(120),
    dest_location_id: optUuid,
    employee_id: optUuid,
    recipient_name: optText(120),
    request_line_id: optUuid,
    note: optText(500),
  })
  .refine((v) => v.kind === "adjust" || v.qty > 0, { path: ["qty"], message: "Jumlah harus lebih dari 0" })
  .refine((v) => v.kind !== "adjust" || (v.note ?? "").trim().length >= 10, { path: ["note"], message: "Alasan minimal 10 karakter" })
  .refine((v) => v.kind !== "out" || v.request_line_id || v.employee_id || (v.recipient_name ?? "").trim().length >= 2, {
    path: ["recipient_name"],
    message: "Pilih karyawan atau isi nama penerima",
  })
  .refine((v) => v.kind !== "out" || v.request_line_id || v.employee_id || v.dest_location_id, { path: ["dest_location_id"], message: "Pilih site tujuan" });
export type MoveInput = z.infer<typeof moveSchema>;

const reason = z.string().trim().min(10, "Alasan minimal 10 karakter").max(500);

/** Sesuaikan stok: user mengisi stok FISIK; `seen` = stok sistem yang tampil di form (ditolak bila sudah berubah). */
export const stockAdjustSchema = z.object({
  warehouse_id: z.string().uuid("Pilih gudang"),
  item_id: uuid,
  physical: z.string().trim().regex(/^\d{1,6}$/, "Isi angka bulat 0 atau lebih").transform(Number).refine((n) => n <= 100000, "Terlalu besar"),
  seen: z.number().int(),
  reason: z.string().trim().min(10, "Alasan minimal 10 karakter").max(400),
});

/** Edit transaksi In / Out (apd_move_update): jenis tetap; penerima hanya untuk OUT/retur yang bukan pengiriman pengajuan. */
export const moveEditSchema = z
  .object({
    kind: z.enum(MOVE_KINDS),
    linked: z.boolean(),
    warehouse_id: z.string().uuid("Pilih gudang"),
    item_id: z.string().uuid("Pilih barang"),
    qty: z.coerce.number().int().refine((n) => n !== 0, "Tidak boleh 0").refine((n) => Math.abs(n) <= 100000, "Terlalu besar"),
    moved_on: reqDate,
    ref_no: optText(60),
    pic: optText(120),
    dest_location_id: optUuid,
    employee_id: optUuid,
    recipient_name: optText(120),
    note: optText(500),
    reason,
  })
  .refine((v) => v.kind === "adjust" || v.qty > 0, { path: ["qty"], message: "Jumlah harus lebih dari 0" })
  .refine((v) => v.kind !== "adjust" || (v.note ?? "").trim().length >= 10, { path: ["note"], message: "Alasan penyesuaian minimal 10 karakter" })
  .refine((v) => v.kind !== "out" || v.linked || v.employee_id || (v.recipient_name ?? "").trim().length >= 2, { path: ["recipient_name"], message: "Pilih karyawan atau isi nama penerima" })
  .refine((v) => v.kind !== "out" || v.linked || v.employee_id || v.dest_location_id, { path: ["dest_location_id"], message: "Pilih site tujuan" });

/** Koreksi pengajuan yang sudah disetujui (apd_request_amend): tanpa approval ulang, jumlah hanya boleh turun. */
export const requestAmendSchema = z.object({
  planned_on: optDate,
  mr_no: optText(60),
  reason,
  lines: z
    .array(z.object({ id: uuid, item_id: optUuid, size: optText(20), qty: z.coerce.number().int().min(1, "Minimal 1").max(500), note: optText(500) }))
    .max(50),
});
export type RequestAmendInput = z.input<typeof requestAmendSchema>;

/** Riwayat awal APD (data sebelum aplikasi; sheet Populasi Manpower). */
export const issueHistorySchema = z.object({
  employee_id: uuid,
  type_id: z.string().uuid("Pilih jenis APD"),
  issued_on: reqDate,
  qty: z.union([z.literal(""), z.coerce.number().int().min(1).max(100)]).optional().nullable(),
  size: optText(20),
  note: optText(500),
  reason,
});

export const itemSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{1,29}$/, "Huruf besar, angka, minus (mis. SS-01-40)"),
  name: z.string().trim().min(2, "Nama wajib diisi").max(120),
  type_id: uuid,
  brand: optText(60),
  size: optText(20),
  uom: z.string().trim().min(1).max(20).default("Pcs"),
  min_stock: z.union([z.literal(""), z.coerce.number().int().min(0).max(100000)]).optional().nullable(),
  is_active: z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]).optional(),
});

export const typeSchema = z
  .object({
    code: z.string().trim().regex(/^[a-z][a-z0-9_]{1,40}$/, "Huruf kecil, angka, garis bawah").optional(),
    name: z.string().trim().min(2, "Nama wajib diisi").max(80),
    spec: optText(200),
    interval_days: z.union([z.literal(""), z.coerce.number().int().min(1).max(3650)]).optional().nullable(),
    interval_label: optText(60),
    warn_days: z.coerce.number().int().min(0, "Minimal 0").max(365),
    tracked: z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]),
    size_kind: z.enum(SIZE_KINDS),
    note: optText(500),
    is_active: z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]).optional(),
  })
  .refine((v) => !v.tracked || (v.interval_days !== "" && v.interval_days != null), { path: ["interval_days"], message: "Wajib untuk jenis yang dilacak" });

export const requestLineSchema = z.object({
  type_id: uuid,
  item_id: optUuid,
  size: optText(20),
  qty: z.coerce.number().int().min(1, "Minimal 1").max(500),
  note: optText(500),
});
export const requestSchema = z
  .object({
    employee_id: uuid,
    reason: z.enum(REASONS),
    negligence: z.boolean().default(false),
    incident_on: optDate,
    last_received_on: optDate,
    explanation: optText(2000),
    deduction_ack: z.boolean().default(false),
    mr_no: optText(60),
    planned_on: reqDate,
    lines: z.array(requestLineSchema).min(1, "Tambahkan minimal satu APD").max(30),
  })
  .refine((v) => !["damaged", "lost"].includes(v.reason) || !!v.incident_on, { path: ["incident_on"], message: "Tanggal kerusakan/kehilangan wajib diisi" })
  .refine((v) => !needsEvidence(v.reason) || (v.explanation ?? "").trim().length >= 10, { path: ["explanation"], message: "Alasan wajib diisi, minimal 10 karakter" });
export type RequestInput = z.infer<typeof requestSchema>;

/** IN (terima MR) / OUT (kirim) banyak baris satu pengajuan sekaligus (28). Baris qty 0 dilewati. */
export const requestMovesSchema = z.object({
  request_id: uuid,
  warehouse_id: z.string().uuid("Pilih gudang"),
  moved_on: reqDate,
  ref_no: optText(60),
  pic: optText(120),
  note: optText(500),
  lines: z
    .array(z.object({ line_id: uuid, item_id: z.string().uuid("Pilih barang"), qty: z.coerce.number().int().min(0).max(500) }))
    .max(50)
    .refine((ls) => ls.some((l) => l.qty > 0), "Isi jumlah minimal satu barang"),
});
export type RequestMovesInput = z.input<typeof requestMovesSchema>;

/** Status MR pengajuan (P23): tanpa MR / menunggu barang / sebagian / lengkap. */
export const MR_STATE: Record<string, StatusDef> = {
  none: { label: "Belum ada MR", color: "gray" },
  waiting: { label: "MR: menunggu barang", color: "amber" },
  partial: { label: "MR: diterima sebagian", color: "sky" },
  full: { label: "MR: diterima lengkap", color: "green" },
};
export function mrState(mrNo: string | null, received: number, qty: number): keyof typeof MR_STATE {
  if (!mrNo) return "none";
  return received <= 0 ? "waiting" : received < qty ? "partial" : "full";
}

// ---------------------------------------------------------------- filter, cari & urut daftar /apd (kit list)
// Kolom yang dicari loader (ditampilkan di popover ⓘ kotak cari): HARUS sama dengan yang benar-benar dicari di lib/apd.ts.
export const REQUEST_SEARCH_FIELDS = ["Nomor", "Nama karyawan", "Jabatan", "No MR", "Penjelasan"] as const;
export const STOCK_SEARCH_FIELDS = ["Kode barang", "Nama barang", "Jenis APD", "Merek", "Ukuran"] as const;
export const MOVE_SEARCH_FIELDS = ["Penerima", "No ref", "PIC", "Catatan", "Kode barang", "Nama barang"] as const;
export const HOLDING_SEARCH_FIELDS = ["Nama", "NRP", "Jabatan"] as const;
export const TYPE_SEARCH_FIELDS = ["Jenis APD", "Spesifikasi", "Keterangan"] as const;
export const ITEM_SEARCH_FIELDS = ["Kode", "Nama", "Merek", "Ukuran"] as const;

export const REQUEST_SORTS = ["dibuat", "nomor", "karyawan", "site", "tanggal", "rencana", "os"] as const;
export const STOCK_SORTS = ["bawaan", "kode", "barang", "stok", "os", "terakhir"] as const;
export const MOVE_SORTS = ["tanggal", "qty", "jenis"] as const;
export const HOLDING_SORTS = ["site", "nama", "jabatan", "mendesak"] as const;
export const TYPE_SORTS = ["bawaan", "nama", "periodik", "peringatan"] as const;
export const ITEM_SORTS = ["kode", "nama", "jenis", "min"] as const;

export const STOCK_FILTERS = ["semua", "kosong", "minimum", "os", "tersedia"] as const;
export const STOCK_FILTER_LABELS: Record<(typeof STOCK_FILTERS)[number], string> = {
  semua: "Semua",
  kosong: "Kosong / minus",
  minimum: "Di bawah minimum",
  os: "Ada outstanding",
  tersedia: "Tersedia",
};
export const SOURCES = ["app", "import"] as const;
export const SOURCE_LABELS: Record<(typeof SOURCES)[number], string> = { app: "Dicatat di app", import: "Data lama Excel" };
export const VOID_FILTERS = ["aktif", "batal"] as const;
export const VOID_LABELS: Record<(typeof VOID_FILTERS)[number], string> = { aktif: "Berlaku", batal: "Dibatalkan" };
export const ACTIVE_FILTERS = ["aktif", "nonaktif"] as const;
export const ACTIVE_LABELS: Record<(typeof ACTIVE_FILTERS)[number], string> = { aktif: "Aktif", nonaktif: "Nonaktif" };
export const TRACKED_FILTERS = ["ya", "tidak"] as const;
export const TRACKED_LABELS: Record<(typeof TRACKED_FILTERS)[number], string> = { ya: "Dilacak", tidak: "Tidak dilacak" };

// ---------------------------------------------------------------- stok vs pengajuan (revisi 2026-12-07)
// Stok dicatat per BARANG per GUDANG; baris pengajuan biasanya hanya jenis + ukuran. Barang yang dihitung:
// barang spesifik bila dipilih, selain itu semua barang jenis itu (disaring ukuran bila barang jenis itu punya ukuran).
// Perbandingan SELALU terhadap SATU gudang yang disebut namanya (tidak dijumlah semua gudang): bawaan = gudang di site
// pengajuan (`defaultWarehouse`), bisa diganti user. Stok gudang lain ditampilkan terpisah sebagai rincian.
// "Dipesan lain" = sisa kirim pengajuan LAIN yang sudah disetujui di site yang sama (gudang baru ditentukan saat kirim).
export type StockWarehouse = { id: string; name: string; locationId: string | null; companyCode: string };
export type StockCtx = {
  items: { id: string; code: string; name: string; typeId: string; size: string | null }[];
  warehouses: StockWarehouse[];
  /** `${gudang}|${barang}` → stok */
  stock: Record<string, number>;
  reserved: { requestId: string; locationId: string; typeId: string; itemId: string | null; size: string | null; outstanding: number }[];
};
export type LineStock = {
  /** gudang pembanding; null = belum ada gudang */
  warehouse: { id: string; name: string; atSite: boolean } | null;
  stock: number;
  reserved: number;
  /** stok − dipesan pengajuan lain */
  available: number;
  /** yang masih harus dipenuhi baris ini (qty, atau sisa kirim bila sudah disetujui) */
  need: number;
  /** available − need (minus = kurang) */
  after: number;
  state: keyof typeof LINE_STOCK_STATE;
  /** rincian barang di gudang pembanding (stok > 0 lebih dulu) */
  items: { code: string; name: string; size: string | null; stock: number }[];
  /** stok barang yang sama di gudang LAIN (hanya yang > 0), terbanyak dulu */
  others: { id: string; name: string; stock: number }[];
};
export const LINE_STOCK_STATE = {
  ok: { label: "Stok cukup", color: "green" },
  short: { label: "Stok kurang", color: "amber" },
  empty: { label: "Stok kosong", color: "red" },
  done: { label: "Terpenuhi", color: "gray" },
} satisfies Record<string, StatusDef>;

const normSize = (s: string | null | undefined) => (s ?? "").trim().toUpperCase();

/** Gudang yang boleh dibandingkan untuk pengajuan (company sama bila diketahui), gudang di site pengajuan lebih dulu. */
export function stockWarehouses(ctx: StockCtx, req: { locationId: string; companyCode?: string | null }): (StockWarehouse & { atSite: boolean })[] {
  return ctx.warehouses
    .filter((w) => !req.companyCode || w.companyCode === req.companyCode)
    .map((w) => ({ ...w, atSite: w.locationId === req.locationId }))
    .sort((a, b) => Number(b.atSite) - Number(a.atSite));
}
/** Gudang pembanding bawaan: `preferred` bila valid, lalu gudang di site pengajuan, lalu gudang pertama. */
export function defaultWarehouse(ctx: StockCtx, req: { locationId: string; companyCode?: string | null }, preferred?: string | null): string | null {
  const ws = stockWarehouses(ctx, req);
  return ws.find((w) => w.id === preferred)?.id ?? ws[0]?.id ?? null;
}

export function lineStock(
  ctx: StockCtx,
  req: { id?: string | null; locationId: string; companyCode?: string | null },
  line: { typeId: string; itemId?: string | null; size?: string | null; need: number },
  warehouseId: string | null,
): LineStock {
  const ws = stockWarehouses(ctx, req);
  const w = ws.find((x) => x.id === warehouseId) ?? null;
  let cands = line.itemId ? ctx.items.filter((i) => i.id === line.itemId) : ctx.items.filter((i) => i.typeId === line.typeId);
  const sized = !line.itemId && !!normSize(line.size) && cands.some((i) => normSize(i.size));
  if (sized) cands = cands.filter((i) => normSize(i.size) === normSize(line.size));
  const qtyAt = (wid: string, itemId: string) => ctx.stock[`${wid}|${itemId}`] ?? 0;
  const items = w
    ? cands.map((i) => ({ code: i.code, name: i.name, size: i.size, stock: qtyAt(w.id, i.id) })).sort((a, b) => b.stock - a.stock || a.code.localeCompare(b.code))
    : [];
  const others = ws
    .filter((x) => x.id !== w?.id)
    .map((x) => ({ id: x.id, name: x.name, stock: cands.reduce((s, i) => s + Math.max(qtyAt(x.id, i.id), 0), 0) }))
    .filter((x) => x.stock > 0)
    .sort((a, b) => b.stock - a.stock);
  const ids = new Set(cands.map((i) => i.id));
  const reserved = ctx.reserved
    .filter(
      (r) =>
        r.requestId !== req.id &&
        r.locationId === req.locationId &&
        (r.itemId ? ids.has(r.itemId) : r.typeId === line.typeId && (!sized || normSize(r.size) === normSize(line.size))),
    )
    .reduce((s, r) => s + r.outstanding, 0);
  const stock = items.reduce((s, i) => s + Math.max(i.stock, 0), 0);
  const available = stock - reserved;
  const after = available - line.need;
  const state: LineStock["state"] = line.need <= 0 ? "done" : after >= 0 ? "ok" : available > 0 ? "short" : "empty";
  return { warehouse: w ? { id: w.id, name: w.name, atSite: w.atSite } : null, stock, reserved, available, need: line.need, after, state, items, others };
}
