// Impor workbook Monitoring APD berulang (db/app/40_apd_impor_workbook.sql): pilihan, label, bentuk hasil RPC. Aman client + server.
import { z } from "zod";

export const WORKBOOK_SECTIONS = ["items", "opening", "in", "out", "requests"] as const;
export type WorkbookSection = (typeof WORKBOOK_SECTIONS)[number];
export const WORKBOOK_SECTION_LABELS: Record<WorkbookSection, string> = {
  items: "Master barang",
  opening: "Stok awal (SO)",
  in: "Barang masuk (IN)",
  out: "Barang keluar (OUT)",
  requests: "Pengajuan (MTR MR)",
};

export const WORKBOOK_MODES = ["upsert", "insert", "update", "replace"] as const;
export type WorkbookMode = (typeof WORKBOOK_MODES)[number];
export const WORKBOOK_MODE_LABELS: Record<WorkbookMode, string> = {
  upsert: "Tambah & perbarui",
  insert: "Hanya tambah baru",
  update: "Hanya perbarui",
  replace: "Hapus data lama, lalu impor",
};
export const WORKBOOK_MODE_HINTS: Record<WorkbookMode, string> = {
  upsert: "Baris baru ditambahkan, baris yang sudah ada disamakan dengan Excel.",
  insert: "Baris baru ditambahkan, baris yang sudah ada tidak diubah.",
  update: "Baris yang sudah ada disamakan dengan Excel, baris baru dilewati.",
  replace: "Data sebelumnya untuk sheet yang dicentang dihapus, lalu diisi ulang dari Excel.",
};

export const workbookOptionsSchema = z.object({
  mode: z.enum(WORKBOOK_MODES),
  sections: z.array(z.enum(WORKBOOK_SECTIONS)).min(1, "Centang minimal satu data yang diimpor."),
  deleteScope: z.enum(["import", "all"]),
  reason: z.string().trim().max(500, "Alasan maksimal 500 karakter."),
  warehouse: z.string().uuid("Pilih gudang tujuan stok."),
  sites: z.record(z.string(), z.string().uuid("Pilih lokasi untuk setiap site.")),
});
export type ApdWorkbookOptions = z.infer<typeof workbookOptionsSchema>;

/** Hasil per baris: sama dengan nilai `a` dan akhiran `counts` dari RPC. */
export type WorkbookAct = "new" | "updated" | "same" | "exists" | "skipped" | "app" | "voided" | "missing" | "deactivated" | "deleted";
export const WORKBOOK_ACT_LABELS: Record<WorkbookAct, string> = {
  deleted: "Dihapus",
  new: "Baru",
  updated: "Diperbarui",
  deactivated: "Dinonaktifkan",
  same: "Sama",
  exists: "Berbeda, tidak diubah",
  skipped: "Belum ada, dilewati",
  app: "Sudah dicatat di aplikasi",
  voided: "Dibatalkan di aplikasi, dilewati",
  missing: "Tidak ada di Excel, dibiarkan",
};
export const WORKBOOK_ACTS = Object.keys(WORKBOOK_ACT_LABELS) as WorkbookAct[];

export type ApdWorkbookResult = {
  counts: Record<string, number>; // "<section>.<act>"
  rows: { s: WorkbookSection; n: number | null; a: WorkbookAct; t: string; d: string | null }[];
  stock: { code: string; name: string; before: number; after: number; excel: number }[];
  kept_requests: number;
  job_id: string | null;
};

export const workbookTotals = (counts: Record<string, number>) => {
  const sum = (act: WorkbookAct) => WORKBOOK_SECTIONS.reduce((n, s) => n + (counts[`${s}.${act}`] ?? 0), 0);
  return { new: sum("new"), updated: sum("updated") + sum("deactivated"), deleted: sum("deleted") };
};
