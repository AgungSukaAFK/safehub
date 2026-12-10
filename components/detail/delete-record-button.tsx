"use client";

// Tombol hapus permanen record K3 (inspeksi, observasi) dengan alasan wajib >= 10 karakter. Temuan turunan
// disebut di dialog karena ikut terhapus (38). Berhasil → kembali ke daftar.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { FormState } from "@/lib/action-state";
import { useOnline } from "@/lib/offline/use-online";
import { toast } from "@/lib/toast";

const MIN_REASON = 10;

export function DeleteRecordButton({
  id,
  code,
  noun,
  findingCodes,
  action,
  redirectTo,
}: {
  id: string;
  code: string;
  /** "inspeksi" / "observasi" */
  noun: string;
  findingCodes: string[];
  action: (id: string, reason: string) => Promise<FormState>;
  redirectTo: string;
}) {
  const router = useRouter();
  const online = useOnline();
  const [reason, setReason] = useState("");
  const short = reason.trim().length < MIN_REASON;

  return (
    <ConfirmDialog
      title={`Hapus ${noun} ${code}?`}
      description={
        <>
          Data, jawaban, dan foto lampiran dihapus permanen dan tidak bisa dipulihkan. Alasan tercatat di riwayat
          aktivitas dan Audit Trail.
          {findingCodes.length > 0 && (
            <span className="mt-2 block font-medium text-destructive">
              Temuan {findingCodes.join(", ")} beserta seluruh tindakan PICA-nya ikut terhapus.
            </span>
          )}
        </>
      }
      confirmText={`Hapus ${noun[0].toUpperCase()}${noun.slice(1)}`}
      destructive
      confirmDisabled={short}
      onOpenChange={() => setReason("")}
      onConfirm={async () => {
        const res = await action(id, reason);
        if (res.status !== "ok") {
          toast.error(res.message ?? "Gagal menghapus.");
          throw new Error(res.message);
        }
        toast.success(res.message ?? "Dihapus.");
        router.replace(redirectTo);
        router.refresh();
      }}
      trigger={
        <Button type="button" variant="outline" size="sm" disabled={!online} className="text-destructive hover:text-destructive">
          <Trash2 /> Hapus
        </Button>
      }
    >
      <div className="space-y-1.5">
        <Label htmlFor="delete-reason">Alasan (wajib, min. {MIN_REASON} karakter)</Label>
        <Textarea
          id="delete-reason"
          rows={3}
          maxLength={1000}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="text-base md:text-sm"
        />
      </div>
    </ConfirmDialog>
  );
}
