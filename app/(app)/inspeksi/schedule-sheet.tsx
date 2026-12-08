"use client";

// "Jadwalkan Inspeksi" (prototipe ScheduleModal) sebagai Sheet. Tulis lewat Server Action → RPC
// inspection_schedule (DB memeriksa fungsi HSE/Pengawas/PJO, pemeriksa aktif, unit cocok).
// Unit SELALU dipilih dari Master Data → Objek Inspeksi sesuai jenis objek template (banyak sekaligus, satu
// inspeksi per unit). Template tanpa jenis objek (lama) belum bisa dijadwalkan: diarahkan ke form template.
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarPlus, Loader2, Search, TriangleAlert } from "lucide-react";
import { Field } from "@/components/form-bits";
import { MasterInlineLink } from "@/components/master-shortcut";
import { SearchableSelect, type SelectOption } from "@/components/form/searchable-select";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import type { FormState } from "@/lib/form-state";
import type { ScheduleObject } from "@/lib/inspeksi";
import { nowWibLocal } from "@/lib/kejadian-rules";
import { useOnline } from "@/lib/offline/use-online";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { scheduleInspectionAction } from "./actions";

export type TemplateOption = { id: string; name: string; typeCode: string; objectKinds: string[] };

/** `datetime-local` WIB → ISO dengan offset +07:00 (disimpan UTC di DB). */
const wibToIso = (v: string) => (v ? `${v.length === 16 ? `${v}:00` : v}+07:00` : "");

export function ScheduleSheet({
  siteId,
  siteName,
  templates,
  areas,
  objects,
  objectKinds,
  people,
  companies,
  defaultCompany,
  defaultInspectorId,
  defaultDate,
  canEditTemplates,
}: {
  siteId: string;
  siteName: string;
  templates: TemplateOption[];
  areas: SelectOption[];
  /** unit aktif site ini */
  objects: ScheduleObject[];
  /** label jenis objek (kode → nama) */
  objectKinds: SelectOption[];
  people: SelectOption[];
  companies: SelectOption[];
  defaultCompany: string | null;
  defaultInspectorId: string | null;
  /** YYYY-MM-DD, tanggal awal pemilih */
  defaultDate: string;
  /** HSE/admin: tautan ke form template bila template belum punya jenis objek */
  canEditTemplates: boolean;
}) {
  const router = useRouter();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<FormState | null>(null);
  const [pending, setPending] = useState(false);
  const [v, setV] = useState({
    template_id: "",
    planned_at: `${defaultDate}T08:00`,
    inspector_id: defaultInspectorId ?? "",
    company_code: defaultCompany,
  });
  const [picked, setPicked] = useState<string[]>([]);
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV((p) => ({ ...p, [k]: val }));
  const tpl = templates.find((t) => t.id === v.template_id);
  const byUnit = !!tpl && tpl.objectKinds.length > 0;
  const err = (k: string) => state?.fieldErrors?.[k]?.[0];

  // unit yang cocok dengan template + perusahaan; pilihan lama yang tidak cocok lagi dibuang saat kirim
  const candidates = useMemo(
    () => (tpl ? objects.filter((o) => tpl.objectKinds.includes(o.kindCode) && (!v.company_code || o.companyCode === v.company_code)) : []),
    [objects, tpl, v.company_code],
  );
  const pickedValid = picked.filter((id) => candidates.some((o) => o.id === id));

  const submit = async () => {
    setPending(true);
    const res = await scheduleInspectionAction({ ...v, object_ids: pickedValid, location_id: siteId, planned_at: wibToIso(v.planned_at) });
    setPending(false);
    setState(res);
    if (res.status === "ok") {
      toast.success(res.message);
      setOpen(false);
      setV((p) => ({ ...p, template_id: "" }));
      setPicked([]);
      router.refresh();
    } else toast.error(res.message);
  };

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={<Button />}>
        <CalendarPlus /> Jadwalkan Inspeksi
      </SheetTrigger>
      <SheetContent className="w-full gap-0 sm:max-w-md">
        <SheetHeader className="border-b">
          <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Jadwal baru</p>
          <SheetTitle>Jadwalkan Inspeksi</SheetTitle>
          <SheetDescription>{siteName}. Pemeriksa menerima notifikasi dan tugas di Tugas Saya.</SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {companies.length > 1 && (
            <Field label="Perusahaan" htmlFor="sc-company" required error={err("company_code")}>
              <SearchableSelect id="sc-company" value={v.company_code} onValueChange={(x) => set("company_code", x)} options={companies} placeholder="Pilih perusahaan" />
            </Field>
          )}
          <Field label="Jenis inspeksi" htmlFor="sc-tpl" required error={err("template_id")}>
            <SearchableSelect id="sc-tpl" value={v.template_id || null} onValueChange={(x) => set("template_id", x ?? "")} options={templates.map((t) => ({ value: t.id, label: t.objectKinds.length ? t.name : `${t.name} (belum ada jenis objek)` }))} placeholder="Pilih jenis inspeksi" />
          </Field>
          {byUnit ? (
            <UnitPicker
              units={candidates}
              areas={areas}
              kinds={objectKinds}
              picked={pickedValid}
              onChange={setPicked}
              error={err("object_ids")}
              kindNames={tpl.objectKinds.map((k) => objectKinds.find((x) => x.value === k)?.label ?? k).join(" / ")}
            />
          ) : tpl ? (
            <div role="alert" className="flex gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
              <div className="space-y-1">
                <p className="font-medium">Template ini belum punya jenis objek, jadi belum bisa dijadwalkan.</p>
                {canEditTemplates ? (
                  <Link href={`/inspeksi/template/${tpl.id}`} className="font-medium text-primary hover:underline">
                    Atur jenis objek di template
                  </Link>
                ) : (
                  <p className="text-muted-foreground">Minta HSE atau admin mengatur jenis objek di Inspeksi → Template.</p>
                )}
              </div>
            </div>
          ) : (
            <Field label="Unit" required>
              <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">Pilih jenis inspeksi dulu, lalu pilih unitnya di sini.</p>
            </Field>
          )}
          <Field label="Tanggal & waktu" htmlFor="sc-when" required error={err("planned_at")}>
            <Input id="sc-when" type="datetime-local" value={v.planned_at} min={nowWibLocal().slice(0, 10) + "T00:00"} onChange={(e) => set("planned_at", e.target.value)} className="text-base md:text-sm" />
          </Field>
          <Field label="Pemeriksa" htmlFor="sc-insp" required error={err("inspector_id")}>
            <SearchableSelect id="sc-insp" value={v.inspector_id || null} onValueChange={(x) => set("inspector_id", x ?? "")} options={people} placeholder="Pilih pemeriksa" />
          </Field>
        </div>
        <SheetFooter className="flex-row items-center justify-end border-t">
          {byUnit && pickedValid.length > 1 && <span className="mr-auto text-xs text-muted-foreground">{pickedValid.length} inspeksi akan dibuat</span>}
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            Batal
          </Button>
          <Button type="button" onClick={submit} disabled={pending || !online || !byUnit || pickedValid.length === 0}>
            {pending && <Loader2 className="animate-spin" />} {byUnit && pickedValid.length > 1 ? `Simpan ${pickedValid.length} Jadwal` : "Simpan Jadwal"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

/** Daftar unit bercentang: saring area + cari, "Pilih semua" berlaku untuk unit yang sedang tampil. */
function UnitPicker({
  units,
  areas,
  kinds,
  picked,
  onChange,
  error,
  kindNames,
}: {
  units: ScheduleObject[];
  areas: SelectOption[];
  kinds: SelectOption[];
  picked: string[];
  onChange: (ids: string[]) => void;
  error?: string;
  kindNames: string;
}) {
  const [area, setArea] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const areaName = (id: string) => areas.find((a) => a.value === id)?.label ?? "-";
  const unitAreas = areas.filter((a) => units.some((u) => u.areaId === a.value));
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = units.filter(
    (u) => (!area || u.areaId === area) && words.every((w) => `${u.code} ${u.name} ${areaName(u.areaId)}`.toLowerCase().includes(w)),
  );
  const pickedSet = new Set(picked);
  const shownPicked = shown.filter((u) => pickedSet.has(u.id)).length;
  const allShown = shown.length > 0 && shownPicked === shown.length;
  const multiKind = new Set(units.map((u) => u.kindCode)).size > 1;

  const toggle = (id: string) => onChange(pickedSet.has(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const toggleAll = () => {
    const ids = new Set(shown.map((u) => u.id));
    onChange(allShown ? picked.filter((x) => !ids.has(x)) : [...new Set([...picked, ...ids])]);
  };

  return (
    <Field
      label="Unit"
      required
      error={error}
      hint={picked.length > 1 ? "Satu inspeksi dibuat untuk setiap unit, masing-masing dengan nomor dan hasil sendiri." : `Jenis: ${kindNames}`}
    >
      {units.length === 0 ? (
        <div className="space-y-1.5 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          <p>Belum ada unit {kindNames} aktif di site ini. Admin menambahkannya di Master Data → Objek Inspeksi.</p>
          <MasterInlineLink kind="objek-inspeksi">Tambah unit di Master Data</MasterInlineLink>
        </div>
      ) : (
        <div className="rounded-lg border">
          <div className="flex flex-col gap-2 border-b p-2">
            {unitAreas.length > 1 && (
              <SearchableSelect
                id="sc-unit-area"
                value={area}
                onValueChange={setArea}
                options={[{ value: "", label: "Semua area" }, ...unitAreas]}
                placeholder="Semua area"
              />
            )}
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari ID atau lokasi…" aria-label="Cari unit" className="h-8 pl-8 text-base md:text-sm" />
            </div>
          </div>
          <label className="flex cursor-pointer items-center gap-2.5 border-b bg-muted/40 px-3 py-2 text-sm">
            <Checkbox checked={allShown} indeterminate={shownPicked > 0 && !allShown} onCheckedChange={toggleAll} disabled={shown.length === 0} />
            <span className="font-medium">{area || words.length ? `Pilih semua yang tampil (${shown.length})` : `Pilih semua (${shown.length})`}</span>
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">{picked.length} dipilih</span>
          </label>
          <ul className="max-h-72 overflow-y-auto" aria-label="Daftar unit">
            {shown.length === 0 && <li className="px-3 py-4 text-center text-sm text-muted-foreground">Tidak ada unit yang cocok.</li>}
            {shown.map((u) => (
              <li key={u.id}>
                <label className={cn("flex cursor-pointer items-start gap-2.5 px-3 py-2 text-sm hover:bg-accent/50", pickedSet.has(u.id) && "bg-primary/5")}>
                  <Checkbox className="mt-0.5" checked={pickedSet.has(u.id)} onCheckedChange={() => toggle(u.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2">
                      <span className="font-mono text-xs font-semibold">{u.code}</span>
                      {multiKind && <span className="text-xs text-muted-foreground">{kinds.find((k) => k.value === u.kindCode)?.label}</span>}
                      {u.expired && <span className="rounded border border-destructive/40 px-1 text-[11px] text-destructive">Kedaluwarsa</span>}
                    </span>
                    <span className="block truncate">{u.name}</span>
                    <span className="block text-xs text-muted-foreground">{areaName(u.areaId)}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="flex justify-end border-t px-3 py-1.5 empty:hidden">
            <MasterInlineLink kind="objek-inspeksi">Kelola unit</MasterInlineLink>
          </div>
        </div>
      )}
    </Field>
  );
}
