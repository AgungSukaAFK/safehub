"use client";

// Foto unit (beberapa): Storage objek/<id>/foto/ langsung dari browser (policy: admin + HSE/HSE Senior), tanpa tabel.
// Gambar dikompres (WebP ≤ 1920 px) sebelum diunggah; halaman di-refresh supaya signed URL baru dimuat server.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FileDropzone } from "@/components/form/file-dropzone";
import { Button } from "@/components/ui/button";
import { BUCKET_LAMPIRAN } from "@/lib/app-config";
import { compressImage, safeStorageName } from "@/lib/attachments";
import { MAX_OBJECT_PHOTOS, objectPhotoFolder } from "@/lib/objek-rules";
import { createClient } from "@/lib/supabase/client";
import { toast } from "@/lib/toast";

export type PhotoFile = { path: string; name: string; url: string | null };

/** Unggah gambar ke folder; mengembalikan jumlah yang berhasil. */
export async function uploadImages(folder: string, files: File[]): Promise<number> {
  const supabase = createClient();
  let okCount = 0;
  for (const f of files) {
    const file = await compressImage(f);
    const { error } = await supabase.storage.from(BUCKET_LAMPIRAN).upload(`${folder}/${safeStorageName(file.name)}`, file, { contentType: file.type });
    if (error) toast.error(`${f.name} gagal diunggah`, { description: error.message });
    else okCount++;
  }
  return okCount;
}

export function PhotoGrid({ photos, onDelete, label }: { photos: PhotoFile[]; onDelete?: (p: PhotoFile) => Promise<void>; label: string }) {
  return (
    <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4" aria-label={label}>
      {photos.map((p, i) => (
        <li key={p.path} className="group relative aspect-square overflow-hidden rounded-lg border bg-muted">
          {p.url ? (
            <a href={p.url} target="_blank" rel="noopener" aria-label={`Buka foto ${i + 1}`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- signed URL storage, ukuran bebas */}
              <img src={p.url} alt={`${label} ${i + 1}`} loading="lazy" className="size-full object-cover transition-transform group-hover:scale-105" />
            </a>
          ) : (
            <span className="flex size-full items-center justify-center p-1 text-center text-[11px] text-muted-foreground">{p.name}</span>
          )}
          {onDelete && (
            <ConfirmDialog
              title="Hapus foto ini?"
              description="Foto dihapus permanen dari penyimpanan."
              confirmText="Hapus"
              destructive
              onConfirm={() => onDelete(p)}
              trigger={
                <Button type="button" variant="secondary" size="icon-sm" aria-label={`Hapus foto ${i + 1}`} className="absolute top-1 right-1 opacity-90 shadow-sm">
                  <Trash2 />
                </Button>
              }
            />
          )}
        </li>
      ))}
    </ul>
  );
}

export async function removeFile(path: string) {
  const { error } = await createClient().storage.from(BUCKET_LAMPIRAN).remove([path]);
  if (error) {
    toast.error("Foto gagal dihapus", { description: error.message });
    throw error;
  }
}

export function ObjectPhotos({ objectId, photos, canManage }: { objectId: string; photos: PhotoFile[]; canManage: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const room = MAX_OBJECT_PHOTOS - photos.length;

  const onFiles = async (files: File[]) => {
    const take = files.slice(0, Math.max(room, 0));
    if (take.length < files.length) toast.error(`Maksimal ${MAX_OBJECT_PHOTOS} foto per unit.`);
    if (!take.length) return;
    setBusy(true);
    const n = await uploadImages(objectPhotoFolder(objectId), take);
    setBusy(false);
    if (n) toast.success(`${n} foto ditambahkan.`);
    router.refresh();
  };
  const onDelete = async (p: PhotoFile) => {
    await removeFile(p.path);
    toast.success("Foto dihapus.");
    router.refresh();
  };

  return (
    <div className="space-y-3">
      {photos.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada foto unit.</p>
      ) : (
        <PhotoGrid photos={photos} onDelete={canManage ? onDelete : undefined} label="Foto unit" />
      )}
      {canManage && room > 0 && (
        <FileDropzone
          multiple
          accept="image/jpeg,image/png,image/webp"
          loading={busy}
          onFiles={onFiles}
          title="Tambah foto: klik, seret, atau tempel"
          hint={`JPG/PNG/WebP, dikompres otomatis. Sisa ${room} dari ${MAX_OBJECT_PHOTOS} foto.`}
        />
      )}
    </div>
  );
}
