"use client";

// Ekspor lengkap Monitoring APD: satu workbook berisi semua sheet (ikut pilihan site, tanpa filter tab). Route /apd/ekspor?tab=lengkap.
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { FileSpreadsheet, Loader2 } from "lucide-react";
import { downloadExcel } from "@/components/list/excel-download-menu";
import { Button } from "@/components/ui/button";
import { useOnline } from "@/lib/offline/use-online";

export function FullExportButton() {
  const sp = useSearchParams();
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    const params = new URLSearchParams({ tab: "lengkap", mode: "filter" });
    const site = sp.get("site");
    if (site) params.set("site", site);
    await downloadExcel(`/apd/ekspor?${params}`, "Monitoring_APD.xlsx");
    setBusy(false);
  };
  return (
    <Button variant="ghost" size="sm" onClick={run} disabled={busy || !online} title="Semua sheet: Ringkasan, Pengajuan, MTR MR, Stok, IN, OUT, RETUR, APD Karyawan, Matrix, Barang">
      {busy ? <Loader2 className="animate-spin" /> : <FileSpreadsheet />} {busy ? "Menyiapkan..." : "Ekspor lengkap"}
    </Button>
  );
}
