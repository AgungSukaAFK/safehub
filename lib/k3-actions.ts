// Helper Server Action modul K3 (bukan "use server": diimpor actions.ts per modul).
import "server-only";
import { dbError, fail, type FormState } from "@/lib/action-state";
import { BUCKET_LAMPIRAN } from "@/lib/app-config";
import type { createClient } from "@/lib/supabase/server";

type DbErrorLike = { code?: string; message: string; details?: string | null; hint?: string | null };

/**
 * Seperti dbError, tetapi 42501 dari RPC K3 (pesan Bahasa Indonesia, mis. "Hanya HSE yang ...")
 * ditampilkan apa adanya. Pesan RLS mentah PostgREST tetap diganti pesan umum (dbError → CCTV).
 */
export function k3DbError(e: DbErrorLike): FormState {
  if (e.code === "42501" && !/row-level security|permission denied/i.test(e.message)) {
    void dbError(e); // tetap tercatat CCTV security.rls_denied
    return fail(e.message);
  }
  return dbError(e);
}

/** JSON payload FormData → unknown (null = tidak terbaca). */
export function readPayload(fd: FormData, key = "payload"): unknown {
  try {
    return JSON.parse(String(fd.get(key) ?? "{}"));
  } catch {
    return null;
  }
}

type StorageClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Hapus file lampiran record yang baru dihapus RPC (daftar path dari RPC `*_delete`). Lewat sesi user: policy
 * storage mengizinkan file yatim milik penghapusnya (k3_attachment_orphan, 38). Gagal tidak menggagalkan aksi
 * (record sudah terhapus); hasil = jumlah file yang gagal dihapus.
 */
export async function removeAttachments(supabase: StorageClient, paths: unknown): Promise<number> {
  const list = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === "string" && p.length > 0) : [];
  let failed = 0;
  for (let i = 0; i < list.length; i += 100) {
    const chunk = list.slice(i, i + 100);
    const { error } = await supabase.storage.from(BUCKET_LAMPIRAN).remove(chunk);
    if (error) failed += chunk.length;
  }
  return failed;
}

/** Pesan hasil hapus record K3 beserta temuan turunannya. */
export function deletedMessage(code: string, findingCodes: unknown, actionCount: unknown, failedFiles: number): string {
  const codes = Array.isArray(findingCodes) ? (findingCodes as string[]) : [];
  const actions = typeof actionCount === "number" ? actionCount : 0;
  let msg = `${code} dihapus.`;
  if (codes.length) msg += ` Temuan ${codes.join(", ")}${actions ? ` dan ${actions} tindakan PICA` : ""} ikut terhapus.`;
  if (failedFiles) msg += ` ${failedFiles} file lampiran gagal dihapus.`;
  return msg;
}
