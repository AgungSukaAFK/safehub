// SATU-SATUNYA map warna status (frontend-guide §5.7). Halaman tidak boleh membuat map sendiri.
// Label status per domain ada di lib/<domain>-rules.ts; nilai DB tetap kode Inggris.

export type StatusColor = "gray" | "blue" | "sky" | "amber" | "orange" | "green" | "emerald" | "red" | "violet";
export type StatusTone = "solid" | "soft";

/** soft: kolom tabel, chip, riwayat. solid: status dokumen di header detail. */
export const STATUS_CLASSES: Record<StatusColor, Record<StatusTone, string>> = {
  gray: {
    soft: "bg-muted text-muted-foreground border-border",
    solid: "bg-zinc-600 text-white border-transparent dark:bg-zinc-500",
  },
  blue: {
    soft: "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-900",
    solid: "bg-blue-600 text-white border-transparent dark:bg-blue-500",
  },
  sky: {
    soft: "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-900",
    solid: "bg-sky-600 text-white border-transparent dark:bg-sky-500",
  },
  amber: {
    soft: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-900",
    solid: "bg-amber-500 text-amber-950 border-transparent",
  },
  orange: {
    soft: "bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/50 dark:text-orange-300 dark:border-orange-900",
    solid: "bg-orange-600 text-white border-transparent dark:bg-orange-500",
  },
  green: {
    soft: "bg-green-50 text-green-700 border-green-200 dark:bg-green-950/50 dark:text-green-300 dark:border-green-900",
    solid: "bg-green-600 text-white border-transparent dark:bg-green-600",
  },
  emerald: {
    soft: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900",
    solid: "bg-emerald-600 text-white border-transparent dark:bg-emerald-600",
  },
  red: {
    soft: "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-900",
    solid: "bg-red-600 text-white border-transparent dark:bg-red-600",
  },
  violet: {
    soft: "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-900",
    solid: "bg-violet-600 text-white border-transparent dark:bg-violet-500",
  },
};

export type StatusDef = { label: string; color: StatusColor };

/** Status dokumen standar approval engine (backend-guide §3.1). */
export const DOCUMENT_STATUS: Record<string, StatusDef> = {
  draft: { label: "Draft", color: "gray" },
  pending_approval: { label: "Menunggu Approval", color: "amber" },
  approved: { label: "Disetujui", color: "green" },
  rejected: { label: "Ditolak", color: "red" },
  cancelled: { label: "Dibatalkan", color: "gray" },
  completed: { label: "Selesai", color: "emerald" },
};

/** Status langkah approval */
export const APPROVAL_STEP_STATUS: Record<string, StatusDef> = {
  pending: { label: "Menunggu", color: "amber" },
  approved: { label: "Disetujui", color: "green" },
  rejected: { label: "Ditolak", color: "red" },
  skipped: { label: "Dilewati", color: "gray" },
};

export const APPROVAL_TYPE_LABELS: Record<string, string> = {
  mengetahui: "Mengetahui",
  memeriksa: "Memeriksa",
  menyetujui: "Menyetujui",
};

/** Label aksi log (Riwayat Aktivitas) — pasangan action_label() di DB */
export const ACTION_LABELS: Record<string, string> = {
  create: "Dibuat",
  update: "Diubah",
  delete: "Dihapus",
  submit: "Diajukan",
  approve: "Disetujui",
  reject: "Ditolak",
  cancel: "Ditarik",
  followup: "Follow-up",
  override: "Approval Diubah Admin",
  admin_edit: "Diedit Admin",
  // modul K3
  report: "Dilaporkan",
  classify: "Diklasifikasi",
  start_investigation: "Investigasi Dimulai",
  save_investigation: "Investigasi Diperbarui",
  submit_review: "Dikirim ke Review",
  approve_ehs: "Disetujui EHS",
  approve_mgmt: "Disetujui Manajemen",
  return: "Dikembalikan",
  close: "Ditutup",
  close_exception: "Ditutup (Pengecualian)",
  start: "Dimulai",
  submit_evidence: "Bukti Dikirim",
  accept: "Diterima",
  change_due: "Due Date Diubah",
  effectiveness: "Efektivitas Dicatat",
  schedule: "Dijadwalkan",
  verify: "Diverifikasi",
  correct: "Dikoreksi",
  // Monitoring APD (stock_<jenis mutasi>)
  stock_opening: "Stok Awal Dicatat",
  stock_in: "Barang Masuk Dicatat",
  stock_out: "Barang Keluar Dicatat",
  stock_return: "Pengembalian Dicatat",
  stock_adjust: "Stok Disesuaikan",
  void: "Dibatalkan",
  set_mr: "Nomor MR Diisi",
};

export const ACTION_COLORS: Record<string, StatusColor> = {
  create: "blue",
  update: "sky",
  delete: "red",
  submit: "amber",
  approve: "green",
  reject: "red",
  cancel: "gray",
  followup: "orange",
  override: "violet",
  admin_edit: "violet",
  correct: "violet",
  report: "blue",
  classify: "sky",
  start_investigation: "amber",
  save_investigation: "sky",
  submit_review: "amber",
  approve_ehs: "green",
  approve_mgmt: "green",
  return: "orange",
  close: "green",
  close_exception: "gray",
  start: "sky",
  submit_evidence: "amber",
  accept: "green",
  change_due: "orange",
  effectiveness: "green",
  schedule: "blue",
  verify: "green",
  stock_opening: "gray",
  stock_in: "green",
  stock_out: "blue",
  stock_return: "violet",
  stock_adjust: "orange",
  void: "red",
  set_mr: "sky",
};

export function resolveStatus(map: Record<string, StatusDef>, value: string | null | undefined): StatusDef {
  if (!value) return { label: "-", color: "gray" };
  return map[value] ?? { label: value, color: "gray" };
}

// ---------------------------------------------------------------- Safe Hub (rancangan §2.5)
// Pemetaan warna design system prototipe. Label per modul di lib/<modul>-rules.ts boleh
// menurunkan dari sini. Status tidak boleh dibedakan warna saja: badge selalu berlabel.

/** Status umum workflow K3 (jenis B, rancangan §2.3) */
export const WORKFLOW_STATUS: Record<string, StatusDef> = {
  draft: { label: "Draft", color: "gray" },
  open: { label: "Open", color: "blue" },
  in_progress: { label: "In Progress", color: "amber" },
  waiting_verification: { label: "Menunggu Verifikasi", color: "violet" },
  returned: { label: "Dikembalikan", color: "amber" },
  closed: { label: "Closed", color: "green" },
  overdue: { label: "Overdue", color: "red" },
  rejected: { label: "Ditolak", color: "red" },
  published: { label: "Terbit", color: "gray" },
};

/** Status masa berlaku turunan (rancangan §2.4): dihitung dari tanggal, tidak disimpan. */
export const EXPIRY_STATUS: Record<string, StatusDef> = {
  valid: { label: "Berlaku", color: "green" },
  expiring: { label: "Akan Kedaluwarsa", color: "amber" },
  expired: { label: "Kedaluwarsa", color: "red" },
  none: { label: "Belum Ada", color: "gray" },
};

/** Status rumus KPI (Kamus KPI, rancangan §2.8) */
export const KPI_STATUS: Record<string, StatusDef> = {
  draft: { label: "Rumus belum disahkan", color: "gray" },
  approved: { label: "Disahkan", color: "green" },
};
