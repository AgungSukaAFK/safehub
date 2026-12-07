"use client";

// Koreksi pengajuan yang sudah disetujui (apd_request_amend): tanpa approval ulang. Jumlah hanya boleh turun dan tidak di bawah
// yang sudah dikirim / diterima gudang; barang hanya yang sejenis. Semua perubahan + alasan = satu baris Riwayat.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, PencilLine } from "lucide-react";
import { Field } from "@/components/form-bits";
import { SearchableSelect } from "@/components/form/searchable-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { FormState } from "@/lib/form-state";
import { todayWib } from "@/lib/format";
import { useOnline } from "@/lib/offline/use-online";
import { toast } from "@/lib/toast";
import { amendRequestAction } from "../../actions";

export type AmendLine = {
  id: string;
  lineNo: number;
  typeId: string;
  typeName: string;
  itemId: string | null;
  size: string | null;
  qty: number;
  /** minimal = max(terkirim, diterima gudang, 1) */
  min: number;
  supplied: number;
  received: number;
  note: string | null;
};
export type AmendItem = { id: string; code: string; name: string; typeId: string; size: string | null; isActive: boolean };

type LineState = { itemId: string; size: string; qty: string; note: string };

export function RequestAmendSheet({
  id,
  code,
  plannedOn,
  mrNo,
  hasReceipt,
  requirePlan,
  lines,
  items,
}: {
  id: string;
  code: string;
  plannedOn: string | null;
  mrNo: string | null;
  hasReceipt: boolean;
  requirePlan: boolean;
  lines: AmendLine[];
  items: AmendItem[];
}) {
  const router = useRouter();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [state, setState] = useState<FormState | null>(null);
  const init = () => ({
    plan: plannedOn ?? "",
    mr: mrNo ?? "",
    reason: "",
    lines: Object.fromEntries(lines.map((l) => [l.id, { itemId: l.itemId ?? "", size: l.size ?? "", qty: String(l.qty), note: l.note ?? "" }])) as Record<string, LineState>,
  });
  const [v, setV] = useState(init);
  const today = todayWib();
  const err = (k: string) => state?.fieldErrors?.[k]?.[0];

  const setLine = (lid: string, patch: Partial<LineState>) => setV((p) => ({ ...p, lines: { ...p.lines, [lid]: { ...p.lines[lid], ...patch } } }));
  const lineError = (l: AmendLine): string | null => {
    const q = Number(v.lines[l.id].qty);
    if (!Number.isInteger(q)) return "Isi angka bulat.";
    if (q > l.qty) return `Tidak bisa dinaikkan (maks. ${l.qty}). Buat pengajuan baru untuk tambahan.`;
    if (q < l.min) return `Minimal ${l.min} (sudah dikirim ${l.supplied}, diterima gudang ${l.received}).`;
    return null;
  };
  const planError = v.plan
    ? v.plan !== (plannedOn ?? "") && v.plan < today
      ? "Tidak boleh sebelum hari ini."
      : null
    : requirePlan
      ? "Wajib diisi."
      : null;
  const mrError = !v.mr.trim() && mrNo && hasReceipt ? "MR sudah ada penerimaan; tidak bisa dikosongkan." : null;
  const reasonError = v.reason.trim().length < 10 ? "Minimal 10 karakter." : null;
  const blocked = !!planError || !!mrError || !!reasonError || lines.some((l) => lineError(l));

  const submit = async () => {
    setPending(true);
    const res = await amendRequestAction(id, {
      planned_on: v.plan,
      mr_no: v.mr,
      reason: v.reason,
      lines: lines.map((l) => {
        const s = v.lines[l.id];
        return { id: l.id, item_id: s.itemId, size: s.size, qty: s.qty, note: s.note };
      }),
    });
    setPending(false);
    setState(res);
    if (res.status === "ok") {
      toast.success(res.message);
      setOpen(false);
      router.refresh();
    } else toast.error(res.message);
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setV(init());
          setState(null);
        }
      }}
    >
      <SheetTrigger render={<Button variant="outline"><PencilLine /> Koreksi</Button>} />
      <SheetContent className="w-full gap-0 sm:max-w-xl">
        <SheetHeader className="border-b">
          <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Koreksi pengajuan disetujui</p>
          <SheetTitle>{code}</SheetTitle>
          <SheetDescription>
            Tanpa approval ulang. Jumlah hanya boleh dikurangi (tidak di bawah yang sudah dikirim atau diterima gudang); barang hanya yang sejenis. Jenis APD, karyawan,
            dan alasan pengajuan tidak bisa diubah. Semua perubahan dan alasannya tercatat di Riwayat.
          </SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Rencana kirim" htmlFor="am-plan" required={requirePlan} error={planError ?? err("planned_on")}>
              <Input id="am-plan" type="date" value={v.plan} min={today} onChange={(e) => setV((p) => ({ ...p, plan: e.target.value }))} className="text-base md:text-sm" />
            </Field>
            <Field label="No MR" htmlFor="am-mr" error={mrError ?? err("mr_no")} hint={mrNo ? undefined : "Kosong = belum ada MR."}>
              <Input id="am-mr" value={v.mr} maxLength={60} onChange={(e) => setV((p) => ({ ...p, mr: e.target.value }))} className="text-base md:text-sm" />
            </Field>
          </div>
          <fieldset className="space-y-3">
            <legend className="mb-2 text-sm font-medium">Baris APD</legend>
            {lines.map((l) => {
              const s = v.lines[l.id];
              const opts = items
                .filter((i) => i.typeId === l.typeId && (i.isActive || i.id === l.itemId))
                .map((i) => ({ value: i.id, label: `${i.code} · ${i.name}${i.isActive ? "" : " (nonaktif)"}` }));
              const le = lineError(l);
              return (
                <div key={l.id} className="space-y-3 rounded-lg border p-3">
                  <p className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                    <span className="font-medium">{l.lineNo}. {l.typeName}</span>
                    <small className="text-xs text-muted-foreground">Qty disetujui {l.qty} · terkirim {l.supplied} · diterima gudang {l.received}</small>
                  </p>
                  <div className="grid gap-3 sm:grid-cols-[1fr_6rem_6rem]">
                    <Field label="Barang" htmlFor={`am-item-${l.id}`} hint="Kosong = belum ditentukan.">
                      <SearchableSelect
                        id={`am-item-${l.id}`}
                        value={s.itemId || null}
                        onValueChange={(x) => {
                          const it = items.find((i) => i.id === x);
                          setLine(l.id, { itemId: x ?? "", ...(it?.size ? { size: it.size } : {}) });
                        }}
                        options={opts}
                        placeholder="Pilih barang"
                      />
                    </Field>
                    <Field label="Ukuran" htmlFor={`am-size-${l.id}`}>
                      <Input id={`am-size-${l.id}`} value={s.size} maxLength={20} onChange={(e) => setLine(l.id, { size: e.target.value })} className="text-base md:text-sm" />
                    </Field>
                    <Field label="Qty" htmlFor={`am-qty-${l.id}`} required>
                      <Input
                        id={`am-qty-${l.id}`}
                        inputMode="numeric"
                        value={s.qty}
                        aria-invalid={!!le}
                        onChange={(e) => setLine(l.id, { qty: e.target.value.replace(/[^\d]/g, "") })}
                        className="text-base tabular-nums md:text-sm"
                      />
                    </Field>
                  </div>
                  {le && <p className="text-xs text-red-700 dark:text-red-400" role="alert">{le}</p>}
                  <p className="text-xs text-muted-foreground">Rentang qty: {l.min} – {l.qty}</p>
                  <Field label="Catatan baris" htmlFor={`am-note-${l.id}`}>
                    <Input id={`am-note-${l.id}`} value={s.note} maxLength={500} onChange={(e) => setLine(l.id, { note: e.target.value })} className="text-base md:text-sm" />
                  </Field>
                </div>
              );
            })}
          </fieldset>
          <Field label="Alasan koreksi" htmlFor="am-reason" required hint="Minimal 10 karakter. Tercatat di Riwayat." error={v.reason ? reasonError ?? err("reason") : err("reason")}>
            <Textarea id="am-reason" rows={3} maxLength={500} value={v.reason} onChange={(e) => setV((p) => ({ ...p, reason: e.target.value }))} placeholder="mis. karyawan hanya butuh 1 pasang, sisa dibatalkan" className="text-base md:text-sm" />
          </Field>
        </div>
        <SheetFooter className="flex-row justify-end border-t">
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>Batal</Button>
          <Button type="button" onClick={submit} disabled={pending || !online || blocked}>
            {pending && <Loader2 className="animate-spin" />} Simpan koreksi
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
