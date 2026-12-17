"use client";

// Jejak satu transaksi In / Out: siapa mencatat + kapan, berapa kali dikoreksi, siapa membatalkan; tombol jam = rincian perubahan.
import { History } from "lucide-react";
import { ActivityLogDialog } from "@/components/detail/activity-log-dialog";
import { Button } from "@/components/ui/button";
import type { MoveRow } from "@/lib/apd";
import { APD_MOVE_FIELD_LABELS } from "@/lib/apd-rules";
import { formatDate, formatDateTime } from "@/lib/format";

const byLine = (m: MoveRow) => `${m.createdBy ?? (m.source === "import" ? "Impor Excel" : "Sistem")} · ${formatDateTime(m.createdAt)}`;

export function MoveTrace({ move: m }: { move: MoveRow }) {
  // inline-block: coretan baris yang dibatalkan tidak ikut mencoret jejaknya
  return (
    <span className="inline-block text-left">
      {m.createdBy ?? (m.source === "import" ? "Impor Excel" : "Sistem")}
      <small className="block text-muted-foreground">{formatDateTime(m.createdAt)}</small>
      {m.corrections > 0 && <small className="block font-medium text-violet-700 dark:text-violet-400">Dikoreksi {m.corrections}×</small>}
      {m.voidedAt && (
        <small className="block font-medium text-red-700 dark:text-red-400">
          Dibatalkan{m.voidedBy ? ` ${m.voidedBy}` : ""} · {formatDateTime(m.voidedAt)}
        </small>
      )}
    </span>
  );
}

export function MoveHistoryButton({ move: m }: { move: MoveRow }) {
  return (
    <ActivityLogDialog
      entity="apd_stock_moves"
      recordId={m.id}
      fieldLabels={APD_MOVE_FIELD_LABELS}
      emptyText={m.source === "import" ? `Dari impor Excel lama, dicatat ${byLine(m)}. Belum pernah diubah sejak itu.` : undefined}
      trigger={<Button size="icon-sm" variant="ghost" aria-label={`Riwayat transaksi ${m.itemCode} ${formatDate(m.movedOn)}`}><History /></Button>}
    />
  );
}
