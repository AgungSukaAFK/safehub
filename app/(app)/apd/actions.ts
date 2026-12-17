"use server";

// Server Action Monitoring APD. zod → RPC / approval engine (hak dicek di DB) → push untuk notifikasi yang dibuat RPC.
import { revalidatePath } from "next/cache";
import { fail, invalid, NOT_ALLOWED, ok, type FormState } from "@/lib/action-state";
import { APD_EXPORT_TABS, buildApdExport, type ApdExportTab } from "@/lib/apd-export";
import { APD_IMPORT_MAX_BYTES, parseApdPopulation, parseApdWorkbook, type ApdImportSummary, type ApdPopulationSummary } from "@/lib/apd-excel";
import { issueHistorySchema, itemSchema, moveEditSchema, moveSchema, requestAmendSchema, requestMovesSchema, requestSchema, stockAdjustSchema, typeSchema } from "@/lib/apd-rules";
import { WORKBOOK_MODE_LABELS, workbookOptionsSchema, workbookTotals, type ApdWorkbookOptions, type ApdWorkbookResult } from "@/lib/apd-workbook";
import { getStockByWarehouse, pageMoves, parseMoveParams, type MoveRow } from "@/lib/apd";
import { actionAccess } from "@/lib/auth";
import { cctv } from "@/lib/cctv";
import { todayWib } from "@/lib/format";
import { k3DbError, readPayload } from "@/lib/k3-actions";
import { notificationIds, sendPushForNotifications } from "@/lib/push";
import { parseSiteParam } from "@/lib/sites";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/utils";

const DOC = "apd_request";
const refresh = (requestId?: string) => {
  revalidatePath("/apd");
  revalidatePath("/apd/pengajuan");
  revalidatePath("/apd/saya");
  revalidatePath("/apd/stok/[id]", "page");
  revalidatePath("/tugas");
  if (requestId) revalidatePath(`/apd/pengajuan/${requestId}`);
};
const nullId = (id: string | null) => (id ?? null) as string;
const blank = <T,>(v: T): Exclude<T, "" | undefined> | null => (v === "" || v === undefined ? null : (v as Exclude<T, "" | undefined>));

// ---------------------------------------------------------------- master
export async function saveApdTypeAction(id: string | null, values: unknown): Promise<FormState> {
  if ((id !== null && !isUuid(id)) || !(await actionAccess("viewer"))) return NOT_ALLOWED;
  const parsed = typeSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error);
  const supabase = await createClient();
  const v = parsed.data;
  const { error } = await supabase.rpc("apd_type_save", { p_id: nullId(id), p: { ...v, interval_days: blank(v.interval_days) } });
  if (error) return k3DbError(error);
  refresh();
  return ok(id ? "Jenis APD diperbarui." : "Jenis APD ditambahkan.");
}

export async function saveApdItemAction(id: string | null, values: unknown): Promise<FormState> {
  if ((id !== null && !isUuid(id)) || !(await actionAccess("viewer"))) return NOT_ALLOWED;
  const parsed = itemSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error);
  const supabase = await createClient();
  const v = parsed.data;
  const { error } = await supabase.rpc("apd_item_save", { p_id: nullId(id), p: { ...v, min_stock: blank(v.min_stock) } });
  if (error) return k3DbError(error);
  refresh();
  return ok(id ? "Barang diperbarui." : `Barang ${v.code} ditambahkan.`);
}

// ---------------------------------------------------------------- stok
export async function saveMoveAction(values: unknown): Promise<FormState> {
  if (!(await actionAccess("viewer"))) return NOT_ALLOWED;
  const parsed = moveSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error);
  const supabase = await createClient();
  const v = parsed.data;
  const p = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, blank(x) ?? null])) as Record<string, string | number | null>;
  const { data, error } = await supabase.rpc("apd_move_save", { p });
  if (error) return k3DbError(error);
  await sendPushForNotifications(notificationIds(data));
  const r = data as { id: string; stock: number };
  let requestId: string | undefined;
  if (v.request_line_id) {
    const { data: l } = await supabase.from("apd_request_lines").select("request_id").eq("id", v.request_line_id).maybeSingle();
    requestId = l?.request_id;
  }
  refresh(requestId);
  return ok(`Transaksi In / Out dicatat. Stok sekarang ${r.stock}.`, { id: r.id, stock: r.stock });
}

/**
 * Sesuaikan stok dari stok fisik: selisih dicatat sebagai Penyesuaian (belum pernah ada transaksi di gudang itu = Stok awal), sama
 * dengan impor Stock opname. Stok sistem dibaca ulang; bila sudah beda dengan yang dilihat user, tidak dicatat.
 */
export async function adjustStockAction(values: unknown): Promise<FormState> {
  if (!(await actionAccess("viewer"))) return NOT_ALLOWED;
  const parsed = stockAdjustSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error);
  const v = parsed.data;
  const supabase = await createClient();
  const known = (await getStockByWarehouse(supabase))[`${v.warehouse_id}|${v.item_id}`];
  const system = known ?? 0;
  if (system !== v.seen) return fail(`Stok sistem baru saja berubah dari ${v.seen} menjadi ${system}. Periksa lagi lalu simpan ulang.`);
  if (v.physical === system) return fail("Stok fisik sama dengan stok sistem; tidak ada yang perlu disesuaikan.", { physical: ["Sama dengan stok sistem"] });
  const { data, error } = await supabase.rpc("apd_move_save", {
    p: {
      warehouse_id: v.warehouse_id,
      item_id: v.item_id,
      kind: known === undefined ? "opening" : "adjust",
      qty: v.physical - system,
      moved_on: todayWib(),
      note: `Stok fisik ${v.physical}, sistem ${system}. ${v.reason}`,
    },
  });
  if (error) return k3DbError(error);
  refresh();
  const { stock } = data as { stock: number };
  // transaksi lain masuk tepat di antara baca & simpan: selisih tetap tercatat, user diberi tahu
  if (stock !== v.physical) return ok(`Penyesuaian dicatat, tetapi ada transaksi lain di saat yang sama: stok sekarang ${stock}. Cek Kartu Stok.`);
  return ok(`Stok disesuaikan dari ${system} menjadi ${stock}.`);
}

/** Transaksi terakhir satu barang untuk modal detail di tab Stok (staf K3; loader sama dengan Kartu Stok). */
export async function loadStockMovesAction(itemId: string, warehouse: string | null): Promise<{ rows: MoveRow[]; total: number } | { error: string }> {
  const access = await actionAccess("viewer");
  const staff = !!access && (access.role === "admin" || access.platformAdmin || access.functions.some((f) => f !== "karyawan"));
  if (!staff || !isUuid(itemId) || (warehouse !== null && !isUuid(warehouse))) return { error: "Transaksi tidak tersedia." };
  try {
    const { rows, total } = await pageMoves(await createClient(), { ...parseMoveParams({}), item: itemId, warehouse, size: 10 }, null, access.locationIds);
    return { rows, total };
  } catch (e) {
    console.error("[apd stok detail]", e);
    return { error: "Transaksi gagal dimuat. Coba lagi." };
  }
}

/** Edit transaksi (apd_move_update): alasan wajib, nilai lama/baru masuk Riwayat; stok gudang lama & baru dicek ulang di DB. */
export async function updateMoveAction(id: string, values: unknown): Promise<FormState> {
  if (!isUuid(id) || !(await actionAccess("viewer"))) return NOT_ALLOWED;
  const parsed = moveEditSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error);
  const { linked, kind, reason, employee_id, recipient_name, dest_location_id, ...v } = parsed.data;
  const p: Record<string, string | number | null> = {
    ...v,
    ref_no: v.ref_no ?? "",
    pic: v.pic ?? "",
    note: v.note ?? "",
    reason,
  };
  // penerima hanya dikirim bila boleh diubah (pengiriman pengajuan: penerima tetap dari pengajuan)
  if (!linked && (kind === "out" || kind === "return")) {
    p.employee_id = employee_id ?? "";
    p.recipient_name = employee_id ? "" : (recipient_name ?? "");
  }
  if (kind === "out") p.dest_location_id = dest_location_id ?? "";
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("apd_move_update", { p_id: id, p });
  if (error) return k3DbError(error);
  const r = data as { id: string; stock: number };
  const { data: m } = await supabase.from("apd_stock_moves").select("request_line:apd_request_lines(request_id)").eq("id", id).maybeSingle();
  refresh((m?.request_line as { request_id: string } | null)?.request_id);
  return ok(`Transaksi diperbarui. Stok barang ini di gudang sekarang ${r.stock}.`, r);
}

export async function voidMoveAction(id: string, reason: string): Promise<FormState> {
  if (!isUuid(id) || !(await actionAccess("viewer"))) return NOT_ALLOWED;
  const trimmed = reason.trim().slice(0, 1000);
  if (trimmed.length < 10) return fail("Alasan pembatalan minimal 10 karakter.", { reason: ["Minimal 10 karakter"] });
  const supabase = await createClient();
  const { error } = await supabase.rpc("apd_move_void", { p_id: id, p_reason: trimmed });
  if (error) return k3DbError(error);
  refresh();
  return ok("Transaksi In / Out dibatalkan; stok dihitung ulang.");
}

// ---------------------------------------------------------------- pengajuan
export async function saveRequestAction(id: string | null, values: unknown): Promise<FormState> {
  if ((id !== null && !isUuid(id)) || !(await actionAccess("viewer"))) return NOT_ALLOWED;
  const parsed = requestSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error);
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("apd_request_save", {
    p_id: nullId(id),
    p: {
      ...v,
      incident_on: blank(v.incident_on),
      last_received_on: blank(v.last_received_on),
      lines: v.lines.map((l) => ({ ...l, item_id: blank(l.item_id) })),
    },
  });
  if (error) return k3DbError(error);
  const r = data as { id: string; code: string };
  refresh(r.id);
  return ok(id ? "Pengajuan diperbarui." : `Pengajuan ${r.code} disimpan sebagai draf.`, { id: r.id, code: r.code });
}

/** Setelah foto diunggah ke apd/<id>/: hitung ulang jumlah file. */
export async function syncRequestEvidenceAction(id: string): Promise<FormState> {
  if (!isUuid(id) || !(await actionAccess("viewer"))) return NOT_ALLOWED;
  const supabase = await createClient();
  const { error } = await supabase.rpc("apd_request_sync_evidence", { p_id: id });
  if (error) return k3DbError(error);
  refresh(id);
  return ok("Foto bukti diperbarui.");
}

export async function submitRequestAction(id: string): Promise<FormState> {
  if (!isUuid(id) || !(await actionAccess("viewer"))) return NOT_ALLOWED;
  const supabase = await createClient();
  await supabase.rpc("apd_request_sync_evidence", { p_id: id });
  const { data, error } = await supabase.rpc("approval_start", { p_doc_type: DOC, p_record_id: id });
  if (error) return k3DbError(error);
  await sendPushForNotifications(notificationIds(data));
  refresh(id);
  return ok("Pengajuan diajukan. Approver pertama sudah diberi tahu.");
}

export async function decideRequestAction(approvalId: string, decision: "approved" | "rejected", note: string, requestId: string): Promise<FormState> {
  if (!isUuid(approvalId) || !isUuid(requestId) || !["approved", "rejected"].includes(decision) || !(await actionAccess("viewer"))) return NOT_ALLOWED;
  const trimmed = note.trim().slice(0, 1000);
  if (decision === "rejected" && trimmed.length < 5) return fail("Alasan pengembalian wajib diisi (minimal 5 karakter).", { note: ["Minimal 5 karakter"] });
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("approval_decide", { p_approval_id: approvalId, p_decision: decision, p_note: trimmed || undefined });
  if (error) return k3DbError(error);
  await sendPushForNotifications(notificationIds(data));
  refresh(requestId);
  return ok(decision === "approved" ? "Persetujuan dicatat." : "Pengajuan dikembalikan ke pemohon.");
}

/** Tarik pengajuan yang sedang menunggu approval → kembali draf. */
export async function withdrawRequestAction(id: string, note: string): Promise<FormState> {
  if (!isUuid(id) || !(await actionAccess("viewer"))) return NOT_ALLOWED;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("approval_cancel", { p_doc_type: DOC, p_record_id: id, p_note: note.trim().slice(0, 500) || undefined });
  if (error) return k3DbError(error);
  await sendPushForNotifications(notificationIds(data));
  refresh(id);
  return ok("Pengajuan ditarik dan kembali menjadi draf.");
}

export async function cancelRequestAction(id: string, note: string): Promise<FormState> {
  if (!isUuid(id) || !(await actionAccess("viewer"))) return NOT_ALLOWED;
  const trimmed = note.trim().slice(0, 1000);
  if (trimmed.length < 10) return fail("Alasan pembatalan minimal 10 karakter.", { note: ["Minimal 10 karakter"] });
  const supabase = await createClient();
  const { error } = await supabase.rpc("apd_request_cancel", { p_id: id, p_note: trimmed });
  if (error) return k3DbError(error);
  refresh(id);
  return ok("Pengajuan dibatalkan.");
}

/** Dipanggil sebelum printWithFileName (CCTV). Gagal = cetak tetap jalan. */
export async function logApdPrintAction(id: string, code: string, mode: "qr" | "basah" | "preview"): Promise<void> {
  if (!isUuid(id) || !(await actionAccess("viewer"))) return;
  await cctv({
    category: "export",
    action: "export.print",
    summary: `Mencetak Berita Acara APD ${code} (${mode === "qr" ? "dengan QR" : mode === "basah" ? "tanda tangan basah" : "pratinjau"})`,
    entity: "apd_requests",
    recordId: id,
    recordLabel: code,
    metadata: { mode },
  });
}

// ---------------------------------------------------------------- impor workbook Monitoring APD (boleh diulang, apd_import_workbook)
async function readWorkbook(formData: FormData) {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) throw new Error("Pilih file Excel Monitoring APD (.xlsx).");
  if (file.size > APD_IMPORT_MAX_BYTES) throw new Error(`File terlalu besar (maks. ${APD_IMPORT_MAX_BYTES / 1024 / 1024} MB).`);
  return { name: file.name, ...(await parseApdWorkbook(await file.arrayBuffer())) };
}

export type ApdImportPreview = { status: "ok"; summary: ApdImportSummary } | { status: "error"; message: string };

/** Langkah 1: baca workbook, kembalikan ringkasan + kode site (data belum ditulis). */
export async function previewApdImportAction(formData: FormData): Promise<ApdImportPreview> {
  if (!(await actionAccess("viewer"))) return { status: "error", message: NOT_ALLOWED.message ?? "Tidak diizinkan." };
  try {
    const { summary } = await readWorkbook(formData);
    return { status: "ok", summary };
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : "File tidak bisa dibaca." };
  }
}

export type ApdWorkbookPreview = { status: "ok"; result: ApdWorkbookResult } | { status: "error"; message: string };

/** Baca ulang file di server (bukan data dari browser) + pilihan wizard → RPC apd_import_workbook (40). dryRun = pratinjau, tidak menulis. */
async function runWorkbook(formData: FormData, dryRun: boolean): Promise<{ name: string; options: ApdWorkbookOptions; result: ApdWorkbookResult } | { error: FormState }> {
  if (!(await actionAccess("viewer"))) return { error: NOT_ALLOWED };
  const parsed = workbookOptionsSchema.safeParse(readPayload(formData, "options"));
  if (!parsed.success) return { error: fail(parsed.error.issues[0]?.message ?? "Pilihan impor tidak valid.") };
  const o = parsed.data;
  if (!dryRun && o.mode === "replace" && o.reason.length < 10) return { error: fail("Alasan mengganti data minimal 10 karakter.") };
  let wb: Awaited<ReturnType<typeof readWorkbook>>;
  try {
    wb = await readWorkbook(formData);
  } catch (e) {
    return { error: fail(e instanceof Error ? e.message : "File tidak bisa dibaca.") };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("apd_import_workbook", {
    p_company: "GMI",
    p_sites: o.sites,
    p: wb.payload,
    p_warehouse: o.warehouse,
    p_opts: { mode: o.mode, sections: o.sections, delete_scope: o.deleteScope, reason: o.mode === "replace" ? o.reason : "", filename: wb.name, dry_run: dryRun },
  });
  if (error) return { error: k3DbError(error) };
  return { name: wb.name, options: o, result: data as unknown as ApdWorkbookResult };
}

/** Langkah 2: pratinjau perubahan. Proses yang sama persis dengan impor, lalu dibatalkan di DB. */
export async function previewApdWorkbookAction(formData: FormData): Promise<ApdWorkbookPreview> {
  const r = await runWorkbook(formData, true);
  return "error" in r ? { status: "error", message: r.error.message ?? "Pratinjau gagal." } : { status: "ok", result: r.result };
}

/** Langkah 3: impor (satu transaksi, boleh diulang). */
export async function commitApdWorkbookAction(formData: FormData): Promise<FormState> {
  const r = await runWorkbook(formData, false);
  if ("error" in r) return r.error;
  const total = workbookTotals(r.result.counts);
  const text = `${total.new} baru, ${total.updated} diperbarui, ${total.deleted} dihapus`;
  await cctv({
    category: "config",
    action: "import.commit",
    summary: `Impor workbook Monitoring APD dari ${r.name} (${WORKBOOK_MODE_LABELS[r.options.mode]}): ${text}`,
    entity: "apd_stock_moves",
    metadata: { filename: r.name, mode: r.options.mode, sections: r.options.sections, delete_scope: r.options.mode === "replace" ? r.options.deleteScope : null, reason: r.options.reason || null, ...r.result.counts },
  });
  refresh();
  revalidatePath("/apd/impor");
  return ok(`Impor selesai: ${text}.`);
}

// ---------------------------------------------------------------- karyawan dari sheet Populasi Manpower (boleh diulang)
export type ApdPopulationPreview = { status: "ok"; summary: ApdPopulationSummary } | { status: "error"; message: string };

async function readPopulation(formData: FormData) {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) throw new Error("Pilih file Excel Monitoring APD (.xlsx).");
  if (file.size > APD_IMPORT_MAX_BYTES) throw new Error(`File terlalu besar (maks. ${APD_IMPORT_MAX_BYTES / 1024 / 1024} MB).`);
  return { name: file.name, ...(await parseApdPopulation(await file.arrayBuffer())) };
}

export async function previewApdPopulationAction(formData: FormData): Promise<ApdPopulationPreview> {
  if (!(await actionAccess("viewer"))) return { status: "error", message: NOT_ALLOWED.message ?? "Tidak diizinkan." };
  try {
    return { status: "ok", summary: (await readPopulation(formData)).summary };
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : "File tidak bisa dibaca." };
  }
}

/** Baca ulang file di server (bukan data dari browser) → RPC apd_import_population (buat/cocokkan karyawan + tautan otomatis). */
export async function commitApdPopulationAction(formData: FormData): Promise<FormState> {
  if (!(await actionAccess("viewer"))) return NOT_ALLOWED;
  let sites: Record<string, string>;
  try {
    sites = JSON.parse(String(formData.get("sites") ?? "{}"));
  } catch {
    return fail("Pemetaan site tidak valid.");
  }
  if (typeof sites !== "object" || !Object.values(sites).every((v) => typeof v === "string" && isUuid(v))) return fail("Pilih lokasi untuk setiap site.");
  let wb: Awaited<ReturnType<typeof readPopulation>>;
  try {
    wb = await readPopulation(formData);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "File tidak bisa dibaca.");
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("apd_import_population", { p_company: String(formData.get("company") ?? "GMI"), p_sites: sites, p: wb.payload });
  if (error) return k3DbError(error);
  const r = data as { created: number; matched: number; sizes: number; issues: number; linked_moves: number; linked_requests: number; skipped: unknown[] };
  await cctv({
    category: "config",
    action: "import.commit",
    summary: `Impor karyawan APD (Populasi Manpower) dari ${wb.name}: ${r.created} baru, ${r.matched} dicocokkan, ${r.issues} riwayat, ${r.linked_moves + r.linked_requests} data lama tertaut`,
    entity: "employees",
    metadata: { filename: wb.name, ...r, skipped: r.skipped.length },
  });
  refresh();
  revalidatePath("/manpower");
  return ok(
    `Selesai: ${r.created} karyawan baru (tanpa NRP), ${r.matched} sudah ada, ${r.sizes} ukuran, ${r.issues} riwayat. Tertaut otomatis: ${r.linked_moves} pengiriman & ${r.linked_requests} pengajuan lama.${r.skipped.length ? ` ${r.skipped.length} dilewati (nama ganda).` : ""}`,
    r,
  );
}

/** Tautkan satu nama data lama (site tertentu) ke karyawan. */
export async function linkRecipientAction(name: string, locationId: string, employeeId: string): Promise<FormState> {
  if (!name.trim() || !isUuid(locationId) || !isUuid(employeeId) || !(await actionAccess("viewer"))) return NOT_ALLOWED;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("apd_link_recipient", { p_name: name, p_location: locationId, p_employee: employeeId });
  if (error) return k3DbError(error);
  const r = data as { linked_moves: number; linked_requests: number };
  refresh();
  return ok(`${name} ditautkan: ${r.linked_moves} pengiriman, ${r.linked_requests} pengajuan.`);
}

// ---------------------------------------------------------------- MR & IN/OUT per pengajuan (28)
export async function setMrAction(id: string, mrNo: string): Promise<FormState> {
  if (!isUuid(id) || !(await actionAccess("viewer"))) return NOT_ALLOWED;
  const v = mrNo.trim().slice(0, 60);
  const supabase = await createClient();
  const { error } = await supabase.rpc("apd_request_set_mr", { p_id: id, p_mr_no: v });
  if (error) return k3DbError(error);
  refresh(id);
  return ok(v ? `Nomor MR ${v} disimpan.` : "Nomor MR dihapus.");
}

/** Koreksi pengajuan yang sudah disetujui: rencana kirim, MR, barang/ukuran/catatan baris, jumlah turun saja. */
export async function amendRequestAction(id: string, values: unknown): Promise<FormState> {
  if (!isUuid(id) || !(await actionAccess("viewer"))) return NOT_ALLOWED;
  const parsed = requestAmendSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error);
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("apd_request_amend", {
    p_id: id,
    p: {
      planned_on: v.planned_on ?? "",
      mr_no: v.mr_no ?? "",
      reason: v.reason,
      lines: v.lines.map((l) => ({ id: l.id, item_id: l.item_id ?? "", size: l.size ?? "", qty: l.qty, note: l.note ?? "" })),
    },
  });
  if (error) return k3DbError(error);
  refresh(id);
  const n = (data as { lines_changed: number }).lines_changed;
  return ok(n ? `Koreksi disimpan (${n} baris berubah).` : "Koreksi disimpan.");
}

// ---------------------------------------------------------------- APD per karyawan: ukuran & riwayat awal
export async function saveSizesAction(employeeId: string, sizes: Record<string, string>): Promise<FormState> {
  if (!isUuid(employeeId) || !(await actionAccess("viewer"))) return NOT_ALLOWED;
  const entries = Object.entries(sizes ?? {});
  if (entries.length > 50 || !entries.every(([k, x]) => isUuid(k) && typeof x === "string" && x.trim().length <= 20)) return fail("Ukuran maksimal 20 karakter.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("apd_sizes_save", { p_employee: employeeId, p: Object.fromEntries(entries.map(([k, x]) => [k, x.trim()])) });
  if (error) return k3DbError(error);
  refresh();
  revalidatePath(`/apd/karyawan/${employeeId}`);
  return ok("Ukuran APD disimpan.");
}

export async function saveIssueHistoryAction(id: string | null, values: unknown): Promise<FormState> {
  if ((id !== null && !isUuid(id)) || !(await actionAccess("viewer"))) return NOT_ALLOWED;
  const parsed = issueHistorySchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error);
  const v = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("apd_issue_history_save", {
    p_id: nullId(id),
    p: { ...v, qty: blank(v.qty), size: v.size ?? "", note: v.note ?? "" },
  });
  if (error) return k3DbError(error);
  refresh();
  revalidatePath(`/apd/karyawan/${v.employee_id}`);
  return ok(id ? "Riwayat diperbarui; jatuh tempo dihitung ulang." : "Riwayat ditambahkan; jatuh tempo dihitung ulang.");
}

export async function deleteIssueHistoryAction(id: string, reason: string, employeeId: string): Promise<FormState> {
  if (!isUuid(id) || !isUuid(employeeId) || !(await actionAccess("viewer"))) return NOT_ALLOWED;
  const trimmed = reason.trim().slice(0, 500);
  if (trimmed.length < 10) return fail("Alasan minimal 10 karakter.", { reason: ["Minimal 10 karakter"] });
  const supabase = await createClient();
  const { error } = await supabase.rpc("apd_issue_history_delete", { p_id: id, p_reason: trimmed });
  if (error) return k3DbError(error);
  refresh();
  revalidatePath(`/apd/karyawan/${employeeId}`);
  return ok("Riwayat dihapus; jatuh tempo dihitung ulang.");
}

/** kind in = terima barang MR ke gudang; out = kirim ke karyawan dari gudang. Semua baris satu transaksi. */
export async function requestMovesAction(kind: "in" | "out", values: unknown): Promise<FormState> {
  if (!["in", "out"].includes(kind) || !(await actionAccess("viewer"))) return NOT_ALLOWED;
  const parsed = requestMovesSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error);
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("apd_request_moves", {
    p_kind: kind,
    p: { ...v, ref_no: blank(v.ref_no), pic: blank(v.pic), note: blank(v.note), lines: v.lines.filter((l) => l.qty > 0) },
  });
  if (error) return k3DbError(error);
  await sendPushForNotifications(notificationIds(data));
  const r = data as { count: number; units: number };
  refresh(v.request_id);
  return ok(kind === "in" ? `Barang MR diterima: ${r.units} unit (${r.count} baris). Stok gudang bertambah.` : `APD dikirim: ${r.units} unit (${r.count} baris). Stok berkurang, pengajuan & jatuh tempo karyawan diperbarui.`, r);
}

// ---------------------------------------------------------------- ekspor Excel: jumlah "Semua data" (dihitung saat menu dibuka)
export async function countApdExportAction(tab: string): Promise<number> {
  const access = await actionAccess("viewer");
  if (!access || !APD_EXPORT_TABS.includes(tab as ApdExportTab) || tab === "lengkap") return 0;
  const { siteId, label, sites } = await parseSiteParam({ site: "semua" }, access);
  try {
    const out = await buildApdExport(await createClient(), tab as ApdExportTab, {}, { site: siteId, siteLabel: label, siteNames: Object.fromEntries(sites.map((s) => [s.id, s.name])), locationIds: access.locationIds });
    return out.count;
  } catch {
    return 0;
  }
}
