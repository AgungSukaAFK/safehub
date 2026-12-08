// Objek inspeksi: Riwayat Unit (37) + data stiker QR. Aman dipakai client & server.
import { z } from "zod";
import { APP_URL } from "@/lib/app-config";

export const OBJECT_EVENT_KINDS = [
  { value: "repair", label: "Perbaikan" },
  { value: "maintenance", label: "Maintenance" },
  { value: "refill", label: "Isi ulang" },
  { value: "replace", label: "Penggantian" },
  { value: "other", label: "Lainnya" },
] as const;
export type ObjectEventKind = (typeof OBJECT_EVENT_KINDS)[number]["value"];
export const objectEventLabel = (k: string) => OBJECT_EVENT_KINDS.find((x) => x.value === k)?.label ?? k;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Tanggal tidak valid");

/** Cermin RPC inspection_object_event_save (DB tetap penjaga terakhir). */
export const objectEventSchema = z
  .object({
    object_id: z.string().uuid(),
    kind: z.enum(["repair", "maintenance", "refill", "replace", "other"], { errorMap: () => ({ message: "Pilih jenis catatan" }) }),
    done_on: isoDate,
    description: z.string().trim().min(5, "Keterangan minimal 5 karakter").max(2000),
    performer: z.string().trim().max(120).optional().nullable(),
    new_expires_on: isoDate.or(z.literal("")).optional().nullable(),
  })
  .refine((v) => !v.new_expires_on || v.new_expires_on > v.done_on, {
    message: "Harus setelah tanggal pelaksanaan",
    path: ["new_expires_on"],
  });
export type ObjectEventInput = z.input<typeof objectEventSchema>;

/** Folder storage (bucket lampiran) */
export const objectPhotoFolder = (objectId: string) => `objek/${objectId}/foto`;
export const objectEventFolder = (objectId: string, eventId: string) => `objek/${objectId}/riwayat/${eventId}`;
export const MAX_OBJECT_PHOTOS = 10;
export const MAX_EVENT_FILES = 5;

// ---------------------------------------------------------------- stiker QR
export type StickerData = {
  id: string;
  code: string;
  kindLabel: string;
  name: string;
  siteName: string;
  areaName: string;
  spec: string | null;
  /** YYYY-MM-DD */
  expiresOn: string | null;
  companyName: string;
  /** data URL / path same-origin (aman untuk canvas), null = tulis nama perusahaan */
  companyLogo: string | null;
  isActive: boolean;
};

/** Isi QR = tautan halaman unit (dibuka kamera HP biasa; perlu login). Selalu domain produksi. */
export const objectUnitUrl = (id: string) => `${APP_URL}/inspeksi/objek/${id}`;
export const stickerFileName = (code: string) => `stiker-${code}.png`;
