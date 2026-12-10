"use client";

// Form template checklist: butir = daftar terpisah (maks. 100). Tulis lewat RPC inspection_template_save.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Save } from "lucide-react";
import { ChecklistItemsEditor, itemProblem, toItemInput, toItemRow, type UnitOption } from "./items-editor";
import { Field } from "@/components/form-bits";
import { MasterInlineLink } from "@/components/master-shortcut";
import { useApp } from "@/components/providers/app-context";
import { SearchableSelect, type SelectOption } from "@/components/form/searchable-select";
import { Content } from "@/components/list/content";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { FormState } from "@/lib/form-state";
import type { TemplateItemInput } from "@/lib/inspeksi-rules";
import { useOnline } from "@/lib/offline/use-online";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { saveTemplateAction } from "../actions";

export function TemplateForm({
  id,
  initial,
  types,
  categories,
  objectKinds,
  units,
}: {
  id: string | null;
  initial: { name: string; typeCode: string; objectKinds: string[]; findingCategory: string; isActive: boolean; items: TemplateItemInput[] };
  types: SelectOption[];
  categories: SelectOption[];
  /** jenis objek inspeksi (Master Data → Jenis Objek) */
  objectKinds: SelectOption[];
  /** satuan butir berjumlah (Master Data → Satuan) */
  units: UnitOption[];
}) {
  const router = useRouter();
  const online = useOnline();
  const { access } = useApp();
  const isAdmin = access.role === "admin" || access.platformAdmin;
  const [v, setV] = useState(() => ({ ...initial, rows: initial.items.map((item, i) => toItemRow(item, `i${i}`)) }));
  const [tried, setTried] = useState(false);
  const [state, setState] = useState<FormState | null>(null);
  const [pending, setPending] = useState(false);
  const items = v.rows.filter((r) => r.text.trim()).map(toItemInput);
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV((p) => ({ ...p, [k]: val }));
  const err = (k: string) => state?.fieldErrors?.[k]?.[0];
  const toggleKind = (k: string) => set("objectKinds", v.objectKinds.includes(k) ? v.objectKinds.filter((x) => x !== k) : [...v.objectKinds, k]);

  const save = async () => {
    setTried(true);
    const bad = v.rows.findIndex((r) => itemProblem(r));
    if (bad >= 0) {
      toast.error(`Butir ${bad + 1}: ${itemProblem(v.rows[bad])}.`);
      return;
    }
    setPending(true);
    const res = await saveTemplateAction(id, {
      type_code: v.typeCode,
      name: v.name,
      object_kinds: v.objectKinds,
      finding_category: v.findingCategory,
      is_active: v.isActive,
      items,
    });
    setPending(false);
    setState(res);
    if (res.status === "ok") {
      toast.success(res.message);
      router.push("/inspeksi/template");
      router.refresh();
    } else toast.error(res.message);
  };

  return (
    <div className="col-span-12 mx-auto w-full max-w-3xl space-y-4">
      <Content title={id ? "Ubah Template" : "Template Baru"} size="lg">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nama template" htmlFor="tp-name" required error={err("name")} className="sm:col-span-2">
            <Input id="tp-name" value={v.name} maxLength={120} onChange={(e) => set("name", e.target.value)} className="text-base md:text-sm" />
          </Field>
          <Field label="Jenis inspeksi" htmlFor="tp-type" required error={err("type_code")}>
            <SearchableSelect id="tp-type" value={v.typeCode || null} onValueChange={(x) => set("typeCode", x ?? "")} options={types} placeholder="Pilih jenis" />
          </Field>
          <Field label="Kategori temuan otomatis" htmlFor="tp-cat" required error={err("finding_category")} hint="Dipakai saat butir tidak sesuai dijadikan temuan">
            <SearchableSelect id="tp-cat" value={v.findingCategory || null} onValueChange={(x) => set("findingCategory", x ?? "")} options={categories} placeholder="Pilih kategori" />
          </Field>
          <Field
            label="Jenis objek yang diperiksa"
            required
            className="sm:col-span-2"
            error={err("object_kinds")}
            hint="Saat menjadwalkan, unit dipilih dari daftar Master Data → Objek Inspeksi (bisa banyak unit sekaligus). Jenis objek tidak ada di daftar? Tambahkan dulu di Master Data → Jenis Objek."
          >
            {objectKinds.length === 0 ? (
              <p className="text-sm text-muted-foreground">Belum ada jenis objek. {isAdmin ? "Tambahkan" : "Admin menambahkannya"} di Master Data → Jenis Objek.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Jenis objek yang diperiksa">
                {objectKinds.map((k) => {
                  const on = v.objectKinds.includes(k.value);
                  return (
                    <button
                      key={k.value}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggleKind(k.value)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors hover:bg-accent",
                        on && "border-primary bg-primary/10 font-medium text-primary hover:bg-primary/15",
                      )}
                    >
                      {on && <Check className="size-3.5" aria-hidden />}
                      {k.label}
                    </button>
                  );
                })}
              </div>
            )}
            <span className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
              <MasterInlineLink kind="jenis-objek">Kelola jenis objek</MasterInlineLink>
              <MasterInlineLink kind="objek-inspeksi">Kelola unit (Objek Inspeksi)</MasterInlineLink>
            </span>
          </Field>
          <label className="flex items-center justify-between gap-3 rounded-lg border p-3">
            <span className="text-sm font-medium">Template aktif</span>
            <Switch checked={v.isActive} onCheckedChange={(c) => set("isActive", c)} aria-label="Template aktif" />
          </label>
        </div>
      </Content>
      <Content title="Butir Checklist" description={`${items.length} butir · maks. 100`} size="lg">
        <p className="mb-3 text-sm text-muted-foreground">
          Butir Jumlah dan Kondisi dinilai otomatis dari syarat yang Anda isi. Pemeriksa tetap bisa mengubah hasilnya dengan komentar.
        </p>
        <ChecklistItemsEditor rows={v.rows} onChange={(rows) => set("rows", rows)} units={units} error={err("items")} showProblems={tried} />
        <span className="mt-2 block">
          <MasterInlineLink kind="satuan">Kelola satuan</MasterInlineLink>
        </span>
      </Content>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => router.push("/inspeksi/template")}>
          Batal
        </Button>
        <Button type="button" onClick={save} disabled={pending || !online || items.length === 0 || !v.name.trim() || v.objectKinds.length === 0}>
          {pending ? <Loader2 className="animate-spin" /> : <Save />} Simpan Template
        </Button>
      </div>
    </div>
  );
}
