"use client";

// Form Pengajuan APD = isi digital "Form Berita Acara Kehilangan/Kerusakan/Pengajuan APD" + "Form Request APD" (P4).
// Revisi 2026-12-07: tanggal rencana kirim; selain Karyawan baru wajib alasan + foto (dipilih di sini, diunggah ke
// apd/<id>/ setelah draf tersimpan); panel stok gudang di samping tiap baris APD (staf K3).
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Trash2, X } from "lucide-react";
import { Field } from "@/components/form-bits";
import { FileDropzone } from "@/components/form/file-dropzone";
import { SearchableSelect } from "@/components/form/searchable-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { defaultWarehouse, EVIDENCE_HINTS, lineStock, needsDeduction, stockWarehouses, needsEvidence, REASON_HINTS, REASON_LABELS, REASONS, type Reason, type StockCtx } from "@/lib/apd-rules";
import { BUCKET_LAMPIRAN } from "@/lib/app-config";
import { compressImage, safeStorageName } from "@/lib/attachments";
import type { FormState } from "@/lib/form-state";
import { todayWib } from "@/lib/format";
import { useOnline } from "@/lib/offline/use-online";
import { createClient } from "@/lib/supabase/client";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { saveRequestAction, syncRequestEvidenceAction } from "../actions";
import { StockPanel, warehouseLabel } from "./stock-compare";

type TypeOpt = { id: string; code: string; name: string; sizeKind: string; spec: string | null };
type ItemOpt = { id: string; code: string; name: string; typeId: string; size: string | null };
type EmpOpt = { id: string; code: string | null; name: string; jobTitle: string; siteId: string; sizes: Record<string, string> };
type Line = { key: number; type_id: string; item_id: string; size: string; qty: string; note: string };
export type RequestInit = {
  id: string;
  employeeId: string;
  reason: Reason;
  negligence: boolean;
  incidentOn: string | null;
  lastReceivedOn: string | null;
  plannedOn: string | null;
  explanation: string | null;
  deductionAck: boolean;
  mrNo: string | null;
  /** jumlah foto yang sudah ada di apd/<id>/ */
  fileCount: number;
  lines: { typeId: string; itemId: string | null; size: string | null; qty: number; note: string | null }[];
};

/** Set awal karyawan baru (Form Request APD "Standar & Jenis APD GMI"). */
const NEW_HIRE_SET: [code: string, qty: number][] = [
  ["safety_shoes", 1],
  ["safety_glass", 1],
  ["safety_helmet", 1],
  ["earplug", 1],
  ["mask_carbon", 2],
  ["padlock", 1],
  ["safety_glove", 2],
  ["uniform_shirt", 1],
  ["uniform_tshirt", 3],
  ["safety_vest", 1],
];

let seq = 0;
const nextKey = () => ++seq;

export function RequestForm({
  types,
  items,
  employees,
  stockCtx,
  initial,
  defaultEmployee,
  defaultReason,
}: {
  types: TypeOpt[];
  items: ItemOpt[];
  employees: EmpOpt[];
  /** null = bukan staf K3 (stok tidak ditampilkan) */
  stockCtx: StockCtx | null;
  initial?: RequestInit;
  defaultEmployee?: string | null;
  defaultReason?: Reason | null;
}) {
  const router = useRouter();
  const online = useOnline();
  const [employeeId, setEmployeeId] = useState<string | null>(initial?.employeeId ?? defaultEmployee ?? (employees.length === 1 ? employees[0].id : null));
  const [reason, setReason] = useState<Reason>(initial?.reason ?? defaultReason ?? "periodic");
  const [negligence, setNegligence] = useState(initial?.negligence ?? false);
  const [incidentOn, setIncidentOn] = useState(initial?.incidentOn ?? "");
  const [lastReceivedOn, setLastReceivedOn] = useState(initial?.lastReceivedOn ?? "");
  // rencana kirim: bawaan = tanggal dibuat (hari ini), bisa digeser
  const [plannedOn, setPlannedOn] = useState(initial?.plannedOn ?? todayWib());
  const [explanation, setExplanation] = useState(initial?.explanation ?? "");
  const [deductionAck, setDeductionAck] = useState(initial?.deductionAck ?? false);
  const [mrNo, setMrNo] = useState(initial?.mrNo ?? "");
  const [files, setFiles] = useState<File[]>([]);
  // gudang pembanding stok: null = bawaan (gudang di site karyawan)
  const [whPick, setWhPick] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>(
    initial?.lines.map((l) => ({ key: nextKey(), type_id: l.typeId, item_id: l.itemId ?? "", size: l.size ?? "", qty: String(l.qty), note: l.note ?? "" })) ?? [],
  );
  const [state, setState] = useState<FormState | null>(null);
  const [pending, setPending] = useState<null | "save" | "upload">(null);
  const emp = employees.find((e) => e.id === employeeId) ?? null;
  const typeById = useMemo(() => new Map(types.map((t) => [t.id, t])), [types]);
  const err = (k: string) => state?.fieldErrors?.[k]?.[0];
  const deduction = needsDeduction(reason, negligence);
  const incident = reason === "damaged" || reason === "lost";
  const evidence = needsEvidence(reason);
  const existingFiles = initial?.fileCount ?? 0;
  const whReq = emp ? { locationId: emp.siteId } : null;
  const whOptions = stockCtx && whReq ? stockWarehouses(stockCtx, whReq) : [];
  const whId = stockCtx && whReq ? defaultWarehouse(stockCtx, whReq, whPick) : null;
  const minPlan = initial?.plannedOn && initial.plannedOn < todayWib() ? initial.plannedOn : todayWib();

  const addLine = (typeId = "", qty = 1) =>
    setLines((ls) => [...ls, { key: nextKey(), type_id: typeId, item_id: "", size: (typeId && emp?.sizes[typeId]) || "", qty: String(qty), note: "" }]);
  const setLine = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const addNewHireSet = () => {
    const have = new Set(lines.map((l) => l.type_id));
    NEW_HIRE_SET.forEach(([code, qty]) => {
      const t = types.find((x) => x.code === code);
      if (t && !have.has(t.id)) addLine(t.id, qty);
    });
  };

  const fail = (message: string, fieldErrors: Record<string, string[]>) => {
    setState({ status: "error", message, fieldErrors, ts: Date.now() });
    toast.error(message);
  };

  const submit = async () => {
    if (!employeeId) return fail("Pilih karyawan.", { employee_id: ["Pilih karyawan"] });
    if (evidence && existingFiles + files.length === 0) return fail("Lampirkan minimal satu foto bukti.", { files: [`Wajib untuk alasan ${REASON_LABELS[reason]}`] });
    setPending("save");
    const res = await saveRequestAction(initial?.id ?? null, {
      employee_id: employeeId,
      reason,
      negligence: reason === "damaged" ? negligence : false,
      incident_on: incident ? incidentOn : "",
      last_received_on: lastReceivedOn,
      planned_on: plannedOn,
      explanation,
      deduction_ack: deduction ? deductionAck : false,
      mr_no: mrNo,
      lines: lines.map((l) => ({ type_id: l.type_id, item_id: l.item_id, size: l.size, qty: l.qty, note: l.note })),
    });
    setState(res);
    if (res.status !== "ok") {
      setPending(null);
      toast.error(res.message);
      return;
    }
    const id = (res.data?.id as string) ?? initial?.id;
    // foto hanya relevan untuk alasan selain karyawan baru; diunggah setelah draf ada (policy storage = pembuat, saat draf)
    if (id && evidence && files.length) {
      setPending("upload");
      const supabase = createClient();
      let failed = 0;
      for (const f of files) {
        const file = await compressImage(f);
        const { error } = await supabase.storage.from(BUCKET_LAMPIRAN).upload(`apd/${id}/${Date.now()}-${safeStorageName(file.name)}`, file, { contentType: file.type || undefined });
        if (error) failed++;
      }
      await syncRequestEvidenceAction(id);
      if (failed) toast.error(`${failed} foto gagal diunggah. Unggah ulang di halaman detail.`);
    }
    setPending(null);
    toast.success(res.message);
    router.push(`/apd/pengajuan/${id}`);
    router.refresh();
  };

  return (
    <div className="col-span-12 flex max-w-5xl flex-col gap-5">
      <section className="space-y-4 rounded-xl border bg-card p-4">
        <h2 className="font-semibold">Data karyawan</h2>
        <Field label="Karyawan" htmlFor="apd-employee" required error={err("employee_id")} hint={emp ? [emp.code ? `NRP ${emp.code}` : "NRP belum ada", emp.jobTitle].join(" · ") : "Nama, NRP, jabatan, dan site diambil dari data Manpower."}>
          <SearchableSelect
            id="apd-employee"
            value={employeeId}
            onValueChange={(v) => setEmployeeId(v)}
            options={employees.map((e) => ({ value: e.id, label: e.name, description: e.code ? `${e.code} · ${e.jobTitle}` : e.jobTitle }))}
            placeholder="Pilih karyawan"
            clearable={employees.length > 1}
            invalid={!!err("employee_id")}
          />
        </Field>
        {employees.length === 0 && <p className="text-sm text-amber-700 dark:text-amber-400">Akun Anda belum terhubung ke data karyawan. Minta HR menautkan akun di Manpower.</p>}
        <div className="flex flex-wrap gap-x-6 gap-y-4">
          <Field label="Tanggal rencana kirim" htmlFor="apd-plan" required error={err("planned_on")} hint="Planning pengiriman APD. Bawaan = tanggal pengajuan dibuat.">
            <Input id="apd-plan" type="date" min={minPlan} value={plannedOn} onChange={(e) => setPlannedOn(e.target.value)} className="w-48" />
          </Field>
          <Field label="Terakhir dapat APD" htmlFor="apd-last" hint="Opsional, sesuai Form Berita Acara.">
            <Input id="apd-last" type="date" max={todayWib()} value={lastReceivedOn} onChange={(e) => setLastReceivedOn(e.target.value)} className="w-48" />
          </Field>
        </div>
      </section>

      <section className="space-y-4 rounded-xl border bg-card p-4">
        <h2 className="font-semibold">Alasan permintaan</h2>
        <div role="radiogroup" aria-label="Alasan permintaan APD" className="grid gap-2 sm:grid-cols-2">
          {REASONS.map((r) => (
            <label key={r} className={cn("flex cursor-pointer gap-3 rounded-lg border p-3 text-sm", reason === r ? "border-primary bg-primary/5" : "hover:bg-accent/40")}>
              <input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} className="mt-0.5 size-4" />
              <span><strong className="block font-medium">{REASON_LABELS[r]}</strong><small className="text-xs text-muted-foreground">{REASON_HINTS[r]}</small></span>
            </label>
          ))}
        </div>
        {reason === "damaged" && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={negligence} onChange={(e) => setNegligence(e.target.checked)} className="mt-0.5 size-4" />
            <span>Rusak karena kelalaian karyawan</span>
          </label>
        )}
        {incident && (
          <Field label={reason === "lost" ? "Tanggal kehilangan" : "Tanggal kerusakan"} htmlFor="apd-incident" required error={err("incident_on")}>
            <Input id="apd-incident" type="date" max={todayWib()} value={incidentOn} onChange={(e) => setIncidentOn(e.target.value)} className="w-48" />
          </Field>
        )}
        <Field
          label={evidence ? "Alasan / penjelasan pergantian APD" : "Penjelasan (opsional)"}
          htmlFor="apd-expl"
          required={evidence}
          hint={evidence ? "Wajib, minimal 10 karakter. Ceritakan kondisi APD dan sebabnya." : undefined}
          error={err("explanation")}
        >
          <Textarea id="apd-expl" rows={3} maxLength={2000} value={explanation} onChange={(e) => setExplanation(e.target.value)} className="text-base md:text-sm" />
        </Field>
        {evidence && (
          <Field label="Foto bukti" htmlFor="apd-files" required error={err("files")} hint={`${EVIDENCE_HINTS[reason]} Minimal 1 foto; dikompres otomatis.`}>
            <div className="space-y-2">
              {existingFiles > 0 && <p className="text-xs text-muted-foreground">{existingFiles} foto sudah terlampir. Tambahkan bila perlu.</p>}
              <FileDropzone id="apd-files" multiple accept="image/*" disabled={!!pending} onFiles={(fs) => setFiles((cur) => [...cur, ...fs].slice(0, 10))} hint="Foto APD (maks. 10)" />
              {files.length > 0 && (
                <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5" aria-label="Foto yang akan diunggah">
                  {files.map((f, i) => (
                    <li key={`${f.name}-${i}`}>
                      <FileThumb file={f} onRemove={() => setFiles((cur) => cur.filter((_, j) => j !== i))} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Field>
        )}
        {deduction && (
          <label className={cn("flex items-start gap-2 rounded-lg border p-3 text-sm", deductionAck ? "border-primary/40 bg-primary/5" : "border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40")}>
            <input type="checkbox" checked={deductionAck} onChange={(e) => setDeductionAck(e.target.checked)} className="mt-0.5 size-4" />
            <span>
              <strong className="block">Pernyataan pemotongan gaji</strong>
              Dikarenakan kelalaian saya dalam menjaga dan merawat APD Perusahaan yang diberikan kepada saya seperti tersebut di atas, maka dengan ini saya
              bersedia untuk dilakukan pemotongan gaji untuk penggantian APD yang rusak/hilang.
            </span>
          </label>
        )}
        <Field label="No MR (sistem perusahaan)" htmlFor="apd-mr" hint="Opsional, mis. GMI/MR/XI/26/TAL/848.">
          <Input id="apd-mr" maxLength={60} value={mrNo} onChange={(e) => setMrNo(e.target.value)} className="w-72 max-w-full" />
        </Field>
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold">APD yang diminta</h2>
            {stockCtx && !emp && <p className="text-xs text-muted-foreground">Stok gudang tampil di samping tiap APD setelah karyawan dipilih.</p>}
          </div>
          <span className="flex gap-2">
            {reason === "new_hire" && <Button type="button" size="sm" variant="outline" onClick={addNewHireSet}>Isi set karyawan baru</Button>}
            <Button type="button" size="sm" variant="outline" onClick={() => addLine()}><Plus /> Tambah APD</Button>
          </span>
        </div>
        {whOptions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
            <label htmlFor="apd-wh" className="font-medium">Bandingkan dengan stok gudang</label>
            <select id="apd-wh" value={whId ?? ""} onChange={(e) => setWhPick(e.target.value)} className="h-8 max-w-full rounded-md border bg-background px-2 text-sm">
              {whOptions.map((w) => <option key={w.id} value={w.id}>{warehouseLabel(w)}</option>)}
            </select>
            <span className="text-xs text-muted-foreground">Angka stok hanya untuk gudang ini; gudang lain tampil sebagai rincian.</span>
          </div>
        )}
        {err("lines") && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{err("lines")}</p>}
        {lines.length === 0 ? (
          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Belum ada APD. Klik Tambah APD.</p>
        ) : (
          <ul className="space-y-2">
            {lines.map((l, i) => {
              const t = typeById.get(l.type_id);
              const itemOpts = items.filter((x) => x.typeId === l.type_id);
              const s = stockCtx && emp && l.type_id ? lineStock(stockCtx, { id: initial?.id, locationId: emp.siteId }, { typeId: l.type_id, itemId: l.item_id || null, size: l.size, need: Number(l.qty) || 0 }, whId) : null;
              return (
                <li key={l.key} className={cn("grid gap-3 rounded-lg border p-3", stockCtx && "md:grid-cols-[minmax(0,1fr)_17rem]")}>
                  <div className="grid gap-2 sm:grid-cols-[1fr_8rem_5rem_auto] sm:items-end">
                    <Field label={`APD ${i + 1}`} htmlFor={`apd-type-${l.key}`}>
                      <select
                        id={`apd-type-${l.key}`}
                        value={l.type_id}
                        onChange={(e) => setLine(l.key, { type_id: e.target.value, item_id: "", size: (emp?.sizes[e.target.value] ?? l.size) || "" })}
                        className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                      >
                        <option value="">Pilih jenis APD</option>
                        {types.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    </Field>
                    <Field label={t?.sizeKind === "color" ? "Warna" : "Ukuran"} htmlFor={`apd-size-${l.key}`}>
                      <Input id={`apd-size-${l.key}`} value={l.size} maxLength={20} disabled={t?.sizeKind === "none"} onChange={(e) => setLine(l.key, { size: e.target.value })} placeholder={t?.sizeKind === "shoe" ? "mis. 41" : t?.sizeKind === "clothing" ? "S-5XL" : ""} />
                    </Field>
                    <Field label="Qty" htmlFor={`apd-qty-${l.key}`}>
                      <Input id={`apd-qty-${l.key}`} type="number" min={1} max={500} value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} />
                    </Field>
                    <Button type="button" size="icon" variant="ghost" aria-label={`Hapus APD ${i + 1}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 /></Button>
                    {itemOpts.length > 0 && (
                      <select aria-label={`Barang spesifik APD ${i + 1}`} value={l.item_id} onChange={(e) => setLine(l.key, { item_id: e.target.value })} className="h-8 rounded-md border bg-background px-2 text-xs text-muted-foreground sm:col-span-4">
                        <option value="">Barang spesifik (opsional, diisi gudang)</option>
                        {itemOpts.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}
                      </select>
                    )}
                    {t?.spec && <small className="text-xs text-muted-foreground sm:col-span-4">Standar: {t.spec}</small>}
                  </div>
                  {stockCtx &&
                    (s ? (
                      <StockPanel s={s} />
                    ) : (
                      <p className="flex items-center justify-center rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">
                        {emp ? "Pilih jenis APD untuk melihat stok." : "Pilih karyawan untuk melihat stok gudang site-nya."}
                      </p>
                    ))}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={submit} disabled={!!pending || !online}>
          {pending && <Loader2 className="animate-spin" />} {pending === "upload" ? "Mengunggah foto..." : initial ? "Simpan Perubahan" : "Simpan Draf"}
        </Button>
        <span className="text-xs text-muted-foreground">Setelah draf tersimpan, Ajukan dari halaman detail untuk approval HSE → HR → HSE Dept Head.</span>
      </div>
    </div>
  );
}

/** Pratinjau foto terpilih (URL objek dibuat sekali per file, dilepas saat dilepas). */
function FileThumb({ file, onRemove }: { file: File; onRemove: () => void }) {
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    <div className="group relative aspect-square overflow-hidden rounded-md border bg-muted">
      {/* eslint-disable-next-line @next/next/no-img-element -- pratinjau blob lokal */}
      <img src={url} alt={file.name} className="size-full object-cover" />
      <button type="button" onClick={onRemove} aria-label={`Hapus ${file.name}`} className="absolute top-1 right-1 rounded-full bg-background/90 p-1 shadow-sm hover:bg-background">
        <X className="size-3.5" />
      </button>
    </div>
  );
}
