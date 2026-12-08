"use server";

// Riwayat Unit objek inspeksi: zod → RPC inspection_object_event_* (admin + HSE/HSE Senior, dicek DB).
import { revalidatePath } from "next/cache";
import { fail, invalid, NOT_ALLOWED, ok, type FormState } from "@/lib/action-state";
import { actionAccess } from "@/lib/auth";
import { k3DbError } from "@/lib/k3-actions";
import { objectEventSchema } from "@/lib/objek-rules";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/utils";

export async function saveObjectEventAction(id: string | null, values: unknown): Promise<FormState> {
  if (!(await actionAccess("viewer"))) return NOT_ALLOWED;
  if (id && !isUuid(id)) return fail("Catatan tidak valid.");
  const parsed = objectEventSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("inspection_object_event_save", { p_id: id as string, p: parsed.data });
  if (error) return k3DbError(error);
  const r = data as { id: string; object_id: string };
  revalidatePath(`/inspeksi/objek/${r.object_id}`);
  revalidatePath("/master");
  return ok(id ? "Catatan diperbarui." : "Catatan ditambahkan.", { id: r.id });
}

export async function deleteObjectEventAction(id: string, reason: string): Promise<FormState> {
  if (!isUuid(id) || !(await actionAccess("viewer"))) return NOT_ALLOWED;
  const trimmed = reason.trim().slice(0, 500);
  if (trimmed.length < 5) return fail("Alasan minimal 5 karakter.", { reason: ["Minimal 5 karakter"] });
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("inspection_object_event_delete", { p_id: id, p_reason: trimmed });
  if (error) return k3DbError(error);
  revalidatePath(`/inspeksi/objek/${(data as { object_id: string }).object_id}`);
  return ok("Catatan dihapus.");
}
