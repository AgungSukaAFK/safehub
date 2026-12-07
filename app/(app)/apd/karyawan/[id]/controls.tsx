"use client";

// Kontrol halaman APD per karyawan: ukuran semua jenis berukuran (apd_sizes_save), riwayat awal tambah/ubah/hapus (+ alasan).
import { useState, type ReactElement } from "react";
import { useRouter } from "next/navigation";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { QuickSheet } from "@/components/form/quick-sheet";
import type { SelectOption } from "@/components/form/searchable-select";
import { Textarea } from "@/components/ui/textarea";
import { todayWib } from "@/lib/format";
import { toast } from "@/lib/toast";
import { deleteIssueHistoryAction, saveIssueHistoryAction, saveSizesAction } from "../../actions";

export function SizesSheet({ trigger, employeeId, types, sizes }: { trigger: ReactElement; employeeId: string; types: { id: string; name: string; hint: string }[]; sizes: Record<string, string> }) {
  return (
    <QuickSheet
      trigger={trigger}
      eyebrow="Ukuran APD"
      title="Ubah Ukuran"
      description="Dipakai sebagai bawaan saat membuat pengajuan dan di matriks APD Karyawan. Kosongkan untuk menghapus ukuran."
      fields={types.map((t) => ({ name: t.id, label: t.name, maxLength: 20, placeholder: t.hint }))}
      initial={sizes}
      onSubmit={(v) => saveSizesAction(employeeId, v)}
    />
  );
}

export type HistoryInit = { id: string; typeId: string; issuedOn: string; qty: number | null; size: string | null; note: string | null };

export function HistorySheet({ trigger, employeeId, types, row }: { trigger: ReactElement; employeeId: string; types: SelectOption[]; row?: HistoryInit }) {
  return (
    <QuickSheet
      trigger={trigger}
      eyebrow="Riwayat awal APD"
      title={row ? "Ubah Riwayat" : "Tambah Riwayat"}
      description="Penerimaan APD sebelum tercatat di aplikasi (kartu APD / sheet Populasi Manpower). Jatuh tempo = penerimaan terbaru per jenis (riwayat atau OUT) + periodik Matrix APD."
      submitLabel={row ? "Simpan perubahan" : "Tambah"}
      fields={[
        { name: "type_id", label: "Jenis APD", type: "select", options: types, required: true },
        { name: "issued_on", label: "Tanggal terima", type: "date", required: true },
        { name: "qty", label: "Jumlah", type: "number", hint: "Opsional, 1-100." },
        { name: "size", label: "Ukuran", maxLength: 20 },
        { name: "note", label: "Catatan", type: "textarea", maxLength: 500 },
        { name: "reason", label: row ? "Alasan perubahan" : "Sumber / alasan", type: "textarea", required: true, maxLength: 500, hint: "Minimal 10 karakter. Tercatat di Riwayat.", placeholder: row ? "mis. tanggal salah ketik" : "mis. dari kartu APD lama 2025" },
      ]}
      initial={row ? { type_id: row.typeId, issued_on: row.issuedOn, qty: row.qty, size: row.size, note: row.note } : { issued_on: todayWib() }}
      onSubmit={(v) => saveIssueHistoryAction(row?.id ?? null, { ...v, employee_id: employeeId })}
    />
  );
}

export function DeleteHistoryButton({ id, employeeId, label }: { id: string; employeeId: string; label: string }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  return (
    <ConfirmDialog
      trigger={<button type="button" className="text-xs text-red-700 underline underline-offset-2 dark:text-red-400">Hapus</button>}
      title={`Hapus riwayat ${label}?`}
      description="Jatuh tempo jenis ini dihitung ulang dari penerimaan lain (bila ada). Salinan terakhir dan alasan tetap tercatat di Riwayat dan Audit Trail."
      confirmText="Ya, hapus"
      destructive
      confirmDisabled={reason.trim().length < 10}
      onConfirm={async () => {
        const res = await deleteIssueHistoryAction(id, reason, employeeId);
        if (res.status !== "ok") {
          toast.error(res.message);
          throw new Error(res.message);
        }
        toast.success(res.message);
        router.refresh();
      }}
    >
      <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Alasan (minimal 10 karakter)" aria-label="Alasan menghapus" maxLength={500} />
    </ConfirmDialog>
  );
}
