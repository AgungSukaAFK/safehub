"use client";

// Impor workbook Monitoring APD (stok & transaksi), boleh diulang: file → pilih sheet + cara impor → gudang & site → periksa perubahan → impor.
// Pratinjau = RPC yang sama dengan impor (dry run), jadi wajib diulang setiap pilihan berubah.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Loader2, SearchCheck, Upload } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FileDropzone } from "@/components/form/file-dropzone";
import { Content } from "@/components/list/content";
import { Button, buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { ApdImportSummary } from "@/lib/apd-excel";
import {
  WORKBOOK_MODE_HINTS, WORKBOOK_MODE_LABELS, WORKBOOK_MODES, WORKBOOK_SECTION_LABELS, WORKBOOK_SECTIONS, workbookTotals,
  type ApdWorkbookResult, type WorkbookMode, type WorkbookSection,
} from "@/lib/apd-workbook";
import { formatNumber } from "@/lib/format";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { commitApdWorkbookAction, previewApdImportAction, previewApdWorkbookAction } from "../actions";
import { WorkbookResultView } from "./workbook-result";

const LOCATION_HINT: Record<string, string> = { HO: "Site karyawan Head Office" };
const SUGGEST_HO = "HEAD OFFICE (KM 8A)";

/** Saran awal: nama lokasi persis (HO) atau satu-satunya lokasi yang memuat kode site sebagai kata. Admin tetap memeriksa. */
export function suggestLocation(code: string, locations: { id: string; name: string }[]): string {
  if (code === "HO") return locations.find((l) => l.name === SUGGEST_HO)?.id ?? "";
  const hits = locations.filter((l) => new RegExp(`\\b${code}\\b`, "i").test(l.name));
  return hits.length === 1 ? hits[0].id : "";
}

export function ApdImportWizard({ locations, warehouses, defaultWarehouse, isAdmin }: {
  locations: { id: string; name: string }[];
  warehouses: { id: string; name: string }[];
  /** gudang impor sebelumnya (supaya tidak salah pilih saat mengulang) */
  defaultWarehouse: string | null;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [summary, setSummary] = useState<ApdImportSummary | null>(null);
  const [sections, setSections] = useState<WorkbookSection[]>([...WORKBOOK_SECTIONS]);
  const [mode, setMode] = useState<WorkbookMode>("upsert");
  const [deleteScope, setDeleteScope] = useState<"import" | "all">("import");
  const [reason, setReason] = useState("");
  const [sites, setSites] = useState<Record<string, string>>({});
  const [wh, setWh] = useState(defaultWarehouse ?? (warehouses.length === 1 ? warehouses[0].id : ""));
  const [busy, setBusy] = useState<"read" | "check" | null>(null);
  const [preview, setPreview] = useState<ApdWorkbookResult | null>(null);

  const needSites = sections.includes("out") || sections.includes("requests");
  const missing = summary && needSites ? summary.sites.filter((s) => !sites[s]) : [];
  const blocked = sections.length === 0 ? "Centang minimal satu data." : !wh ? "Pilih gudang tujuan stok." : missing.length ? `Site belum dipetakan: ${missing.join(", ")}.` : null;
  /** setiap perubahan pilihan membatalkan pratinjau */
  const change = (fn: () => void) => {
    setPreview(null);
    fn();
  };

  const formData = () => {
    const fd = new FormData();
    fd.set("file", file!);
    fd.set("options", JSON.stringify({ mode, sections, deleteScope, reason, warehouse: wh, sites: Object.fromEntries(Object.entries(sites).filter(([, v]) => v)) }));
    return fd;
  };

  const pick = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    setBusy("read");
    setPreview(null);
    const fd = new FormData();
    fd.set("file", f);
    const res = await previewApdImportAction(fd);
    setBusy(null);
    if (res.status === "error") return void toast.error(res.message);
    setFile(f);
    setSummary(res.summary);
    setSites(Object.fromEntries(res.summary.sites.map((s) => [s, suggestLocation(s, locations)])));
  };

  const check = async () => {
    setBusy("check");
    const res = await previewApdWorkbookAction(formData());
    setBusy(null);
    if (res.status === "error") return void toast.error(res.message);
    setPreview(res.result);
  };

  const commit = async () => {
    const res = await commitApdWorkbookAction(formData());
    if (res.status !== "ok") {
      toast.error(res.message ?? "Impor gagal.");
      throw new Error(res.message);
    }
    toast.success(res.message ?? "Impor selesai.");
    router.push("/apd?tab=stok");
    router.refresh();
  };

  const totals = preview && workbookTotals(preview.counts);
  const nothing = !!totals && totals.new + totals.updated + totals.deleted === 0;
  const info: Record<WorkbookSection, string> | null = summary && {
    items: `${summary.items} kode`,
    opening: `${summary.opening} barang · ${formatNumber(summary.openingUnits)} unit`,
    in: `${summary.ins} baris · ${formatNumber(summary.inUnits)} unit`,
    out: `${summary.outs} baris · ${formatNumber(summary.outUnits)} unit`,
    requests: `${summary.requests} pengajuan dari ${summary.mrRows} baris MR`,
  };

  return (
    <>
      <Content title="Stok & Transaksi: 1. Pilih file" description="File Monitoring APD (.xlsx) dengan sheet Master Barang APD, Update Stock, IN, OUT, dan MTR MR. Boleh diulang kapan saja dengan file yang lebih baru.">
        <FileDropzone accept=".xlsx" loading={busy === "read"} onFiles={pick} hint={file ? `Terbaca: ${file.name}` : "Maks. 1,5 MB"} />
      </Content>

      {summary && info && (
        <>
          <Content title="2. Data dan cara impor">
            <div className="grid gap-6 lg:grid-cols-2">
              <fieldset>
                <legend className="mb-2 text-sm font-medium">Data yang diimpor</legend>
                <ul className="divide-y rounded-lg border">
                  {WORKBOOK_SECTIONS.map((s) => (
                    <li key={s}>
                      <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm">
                        <input type="checkbox" className="size-4 accent-primary" checked={sections.includes(s)} onChange={(e) => change(() => setSections((v) => WORKBOOK_SECTIONS.filter((x) => (x === s ? e.target.checked : v.includes(x)))))} />
                        <span className="font-medium">{WORKBOOK_SECTION_LABELS[s]}</span>
                        <span className="ml-auto text-right text-xs text-muted-foreground">{info[s]}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
              <fieldset>
                <legend className="mb-2 text-sm font-medium">Cara impor</legend>
                <ul className="divide-y rounded-lg border">
                  {WORKBOOK_MODES.map((k) => (
                    <li key={k}>
                      <label className="flex cursor-pointer items-start gap-3 px-3 py-2 text-sm">
                        <input type="radio" name="apd-mode" className="mt-0.5 size-4 accent-primary" checked={mode === k} onChange={() => change(() => setMode(k))} />
                        <span>
                          <span className={cn("font-medium", k === "replace" && "text-red-700 dark:text-red-400")}>{WORKBOOK_MODE_LABELS[k]}</span>
                          <small className="block text-xs text-muted-foreground">{WORKBOOK_MODE_HINTS[k]}</small>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
            </div>

            {mode === "replace" && (
              <div className="mt-4 space-y-4 rounded-lg border border-red-300 p-4 dark:border-red-900">
                <fieldset className="space-y-2 text-sm">
                  <legend className="mb-2 font-medium">Data yang dihapus</legend>
                  <label className="flex cursor-pointer items-start gap-3">
                    <input type="radio" name="apd-scope" className="mt-0.5 size-4 accent-primary" checked={deleteScope === "import"} onChange={() => change(() => setDeleteScope("import"))} />
                    <span>Hanya hasil impor Excel sebelumnya<small className="block text-xs text-muted-foreground">Transaksi yang dicatat langsung di aplikasi tetap ada.</small></span>
                  </label>
                  <label className={cn("flex items-start gap-3", isAdmin ? "cursor-pointer" : "opacity-60")}>
                    <input type="radio" name="apd-scope" disabled={!isAdmin} className="mt-0.5 size-4 accent-primary" checked={deleteScope === "all"} onChange={() => change(() => setDeleteScope("all"))} />
                    <span>
                      Semua transaksi di gudang terpilih, termasuk yang dicatat di aplikasi{!isAdmin && " (hanya admin)"}
                      <small className="block text-xs text-muted-foreground">Stok awal termasuk penyesuaian, OUT termasuk retur. Pengajuan yang pengirimannya ikut terhapus kembali berstatus belum terkirim.</small>
                    </span>
                  </label>
                </fieldset>
                <div className="space-y-1">
                  <label htmlFor="apd-reason" className="text-sm font-medium">Alasan mengganti data (min. 10 karakter)</label>
                  <Textarea id="apd-reason" value={reason} maxLength={500} rows={2} onChange={(e) => setReason(e.target.value)} />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <a href="/apd/ekspor?tab=lengkap&mode=semua" className={buttonVariants({ variant: "outline", size: "sm" })}><Download /> Unduh data saat ini</a>
                  <p className="text-xs text-muted-foreground">Simpan sebagai cadangan sebelum mengganti. Pengajuan yang dibuat di aplikasi tidak pernah dihapus.</p>
                </div>
              </div>
            )}

            {summary.notes.length > 0 && (
              <details className="mt-4 text-sm">
                <summary className="cursor-pointer text-muted-foreground">{summary.notes.length} catatan pembersihan data</summary>
                <ul className="mt-2 list-disc space-y-0.5 pl-5 text-muted-foreground">{summary.notes.map((n) => <li key={n}>{n}</li>)}</ul>
              </details>
            )}
          </Content>

          <Content title="3. Gudang dan site" description="Stok awal, IN, dan OUT dari Excel dicatat di gudang ini. Site menentukan lokasi karyawan penerima; lokasi yang belum ada dibuat dulu di konsol platform.">
            <label className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-medium">Gudang tujuan stok</span>
              <select value={wh} onChange={(e) => change(() => setWh(e.target.value))} className="h-9 w-72 max-w-full rounded-md border bg-background px-2 text-sm">
                <option value="">{warehouses.length ? "Pilih gudang" : "Belum ada gudang: tambah di Master Data → Gudang APD"}</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </label>
            {needSites && (
              <ul className="mt-4 divide-y rounded-lg border">
                {summary.sites.map((s) => (
                  <li key={s} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                    <label htmlFor={`site-${s}`} className="min-w-0">
                      <strong className="font-mono">{s}</strong>
                      {LOCATION_HINT[s] && <small className="block text-xs text-muted-foreground">{LOCATION_HINT[s]}</small>}
                    </label>
                    <select id={`site-${s}`} value={sites[s] ?? ""} onChange={(e) => change(() => setSites((m) => ({ ...m, [s]: e.target.value })))} className="h-9 w-72 max-w-full rounded-md border bg-background px-2 text-sm">
                      <option value="">Pilih lokasi</option>
                      {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                    </select>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button onClick={check} disabled={!!blocked || busy !== null}>{busy === "check" ? <Loader2 className="animate-spin" /> : <SearchCheck />} Periksa Perubahan</Button>
              <p role={blocked ? "alert" : undefined} className={cn("text-sm", blocked ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>{blocked ?? "Belum ada data yang ditulis pada langkah ini."}</p>
            </div>
          </Content>

          {preview && totals && (
            <Content title="4. Periksa, lalu impor" description={nothing ? "Isi Excel sudah sama dengan data di aplikasi. Tidak ada yang perlu diimpor." : `${totals.new} baru, ${totals.updated} diperbarui, ${totals.deleted} dihapus.`}>
              <WorkbookResultView result={preview} sections={sections} />
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <ConfirmDialog
                  title={mode === "replace" ? `Hapus ${totals.deleted} data lama, lalu impor dari Excel?` : "Impor data dari Excel?"}
                  description={`${totals.new} baru, ${totals.updated} diperbarui, ${totals.deleted} dihapus. Semua ditulis sekaligus; bila ada yang gagal, tidak ada yang berubah.`}
                  confirmText={mode === "replace" ? "Hapus & Impor" : "Impor"}
                  destructive={mode === "replace"}
                  onConfirm={commit}
                  trigger={<Button variant={mode === "replace" ? "destructive" : "default"} disabled={nothing || (mode === "replace" && reason.trim().length < 10)}><Upload /> {mode === "replace" ? "Hapus & Impor" : "Impor Sekarang"}</Button>}
                />
                {mode === "replace" && reason.trim().length < 10 && <p role="alert" className="text-sm text-amber-700 dark:text-amber-400">Isi alasan mengganti data di langkah 2.</p>}
              </div>
            </Content>
          )}
        </>
      )}
    </>
  );
}
