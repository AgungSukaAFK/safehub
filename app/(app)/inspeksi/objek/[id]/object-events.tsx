"use client";

// Riwayat Unit: perbaikan, maintenance, isi ulang, penggantian, lainnya. Tulis lewat Server Action → RPC
// (admin + HSE/HSE Senior). Foto bukti diunggah SETELAH catatan tersimpan ke objek/<unit>/riwayat/<catatan>/.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Field } from "@/components/form-bits";
import { DatePicker } from "@/components/form/date-picker";
import { FileDropzone } from "@/components/form/file-dropzone";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { UserProfileCard } from "@/components/user/user-profile-card";
import type { FormState } from "@/lib/form-state";
import { formatDate } from "@/lib/format";
import { MAX_EVENT_FILES, OBJECT_EVENT_KINDS, objectEventFolder, objectEventLabel, type ObjectEventKind } from "@/lib/objek-rules";
import { useOnline } from "@/lib/offline/use-online";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { deleteObjectEventAction, saveObjectEventAction } from "../actions";
import { PhotoGrid, removeFile, uploadImages, type PhotoFile } from "./object-photos";

export type EventView = {
  id: string;
  kind: string;
  doneOn: string;
  description: string;
  performer: string | null;
  newExpiresOn: string | null;
  creator: { id: string; name: string; avatarUrl: string | null } | null;
  files: PhotoFile[];
};

const KIND_CLASS: Record<string, string> = {
  repair: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  maintenance: "border-sky-500/40 bg-sky-500/10 text-sky-800 dark:text-sky-300",
  refill: "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
  replace: "border-violet-500/40 bg-violet-500/10 text-violet-800 dark:text-violet-300",
  other: "border-border bg-muted text-muted-foreground",
};

export function ObjectEvents({ objectId, events, canManage, today }: { objectId: string; events: EventView[]; canManage: boolean; today: string }) {
  const router = useRouter();
  const [editing, setEditing] = useState<EventView | "new" | null>(null);
  const [reason, setReason] = useState("");

  const onDelete = async (e: EventView) => {
    for (const f of e.files) await removeFile(f.path);
    const res = await deleteObjectEventAction(e.id, reason);
    if (res.status !== "ok") {
      toast.error(res.message);
      throw new Error(res.message);
    }
    toast.success(res.message);
    setReason("");
    router.refresh();
  };
  const onDeleteFile = async (p: PhotoFile) => {
    await removeFile(p.path);
    toast.success("Foto dihapus.");
    router.refresh();
  };

  return (
    <div className="space-y-3">
      {canManage && (
        <Button type="button" variant="outline" size="sm" onClick={() => setEditing("new")}>
          <Plus /> Tambah catatan
        </Button>
      )}
      {events.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">Belum ada catatan perbaikan, maintenance, isi ulang, atau penggantian.</p>
      ) : (
        <ol className="relative space-y-4 border-l pl-5" aria-label="Riwayat unit">
          {events.map((e) => (
            <li key={e.id} className="relative">
              <span className="absolute top-1.5 -left-[1.6rem] size-2.5 rounded-full border-2 border-background bg-primary" aria-hidden />
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className={cn("rounded-md border px-2 py-0.5 text-xs font-medium", KIND_CLASS[e.kind] ?? KIND_CLASS.other)}>{objectEventLabel(e.kind)}</span>
                <span className="text-sm font-medium tabular-nums">{formatDate(e.doneOn)}</span>
                {e.performer && <span className="text-xs text-muted-foreground">oleh {e.performer}</span>}
                {canManage && (
                  <span className="ml-auto flex gap-1">
                    <Button type="button" variant="ghost" size="icon-sm" aria-label="Ubah catatan" onClick={() => setEditing(e)}>
                      <Pencil />
                    </Button>
                    <ConfirmDialog
                      title={`Hapus catatan ${objectEventLabel(e.kind)} ${formatDate(e.doneOn)}?`}
                      description="Catatan dan foto buktinya dihapus. Alasan tercatat di log."
                      confirmText="Hapus"
                      destructive
                      confirmDisabled={reason.trim().length < 5}
                      onConfirm={() => onDelete(e)}
                      onOpenChange={(o) => !o && setReason("")}
                      trigger={
                        <Button type="button" variant="ghost" size="icon-sm" aria-label="Hapus catatan">
                          <Trash2 />
                        </Button>
                      }
                    >
                      <Field label="Alasan hapus" htmlFor={`del-${e.id}`} required hint="Minimal 5 karakter, mis. salah unit.">
                        <Textarea id={`del-${e.id}`} value={reason} onChange={(x) => setReason(x.target.value)} maxLength={500} rows={2} />
                      </Field>
                    </ConfirmDialog>
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm whitespace-pre-line [overflow-wrap:anywhere]">{e.description}</p>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {e.newExpiresOn && <span>Kedaluwarsa baru: <strong className="font-medium text-foreground">{formatDate(e.newExpiresOn)}</strong></span>}
                {e.creator && (
                  <span className="flex items-center gap-1">
                    Dicatat <UserProfileCard userId={e.creator.id} name={e.creator.name} avatarUrl={e.creator.avatarUrl} size="xs" />
                  </span>
                )}
              </div>
              {e.files.length > 0 && (
                <div className="mt-2 max-w-md">
                  <PhotoGrid photos={e.files} onDelete={canManage ? onDeleteFile : undefined} label={`Foto ${objectEventLabel(e.kind)}`} />
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {canManage && editing && (
        <EventSheet
          key={editing === "new" ? "new" : editing.id}
          objectId={objectId}
          event={editing === "new" ? null : editing}
          today={today}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function EventSheet({ objectId, event, today, onClose }: { objectId: string; event: EventView | null; today: string; onClose: () => void }) {
  const router = useRouter();
  const online = useOnline();
  const [open, setOpen] = useState(true);
  const [pending, setPending] = useState(false);
  const [state, setState] = useState<FormState | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [v, setV] = useState({
    kind: (event?.kind ?? "") as ObjectEventKind | "",
    done_on: event?.doneOn ?? today,
    description: event?.description ?? "",
    performer: event?.performer ?? "",
    new_expires_on: event?.newExpiresOn ?? "",
  });
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV((p) => ({ ...p, [k]: val }));
  const err = (k: string) => state?.fieldErrors?.[k]?.[0];
  const room = MAX_EVENT_FILES - (event?.files.length ?? 0);
  const close = () => {
    setOpen(false);
    onClose();
  };

  const submit = async () => {
    setPending(true);
    const res = await saveObjectEventAction(event?.id ?? null, { ...v, object_id: objectId });
    setState(res);
    if (res.status !== "ok") {
      setPending(false);
      toast.error(res.message);
      return;
    }
    const id = (res.data as { id: string }).id;
    if (files.length) await uploadImages(objectEventFolder(objectId, id), files.slice(0, room));
    setPending(false);
    toast.success(res.message);
    close();
    router.refresh();
  };

  return (
    <Sheet open={open} onOpenChange={(o) => !o && close()}>
      <SheetContent className="w-full gap-0 sm:max-w-md">
        <SheetHeader className="border-b">
          <SheetTitle>{event ? "Ubah catatan" : "Tambah catatan riwayat"}</SheetTitle>
          <SheetDescription>Perbaikan, maintenance, isi ulang, penggantian, atau catatan lain untuk unit ini.</SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <Field label="Jenis" required error={err("kind")}>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Jenis catatan">
              {OBJECT_EVENT_KINDS.map((k) => {
                const on = v.kind === k.value;
                return (
                  <button
                    key={k.value}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set("kind", k.value)}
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
          </Field>
          <Field label="Tanggal pelaksanaan" htmlFor="ev-date" required error={err("done_on")}>
            <DatePicker id="ev-date" value={v.done_on || null} onValueChange={(x) => set("done_on", x ?? "")} max={today} />
          </Field>
          <Field label="Keterangan" htmlFor="ev-desc" required error={err("description")} hint="Apa yang dikerjakan / diganti.">
            <Textarea id="ev-desc" value={v.description} maxLength={2000} rows={3} onChange={(e) => set("description", e.target.value)} className="text-base md:text-sm" />
          </Field>
          <Field label="Pelaksana / vendor" htmlFor="ev-by" error={err("performer")} hint="Opsional. Mis. PT Api Aman, tim mekanik.">
            <Input id="ev-by" value={v.performer} maxLength={120} onChange={(e) => set("performer", e.target.value)} className="text-base md:text-sm" />
          </Field>
          <Field
            label="Tanggal kedaluwarsa baru"
            htmlFor="ev-exp"
            error={err("new_expires_on")}
            hint="Opsional. Diisi saat isi ulang / penggantian: kedaluwarsa unit ikut diperbarui (catatan terbaru yang berlaku)."
          >
            <DatePicker id="ev-exp" value={v.new_expires_on || null} onValueChange={(x) => set("new_expires_on", x ?? "")} min={v.done_on || undefined} />
          </Field>
          {room > 0 && (
            <Field label="Foto bukti" hint={`Opsional, maks. ${room} foto. Diunggah setelah catatan tersimpan.`}>
              <FileDropzone multiple accept="image/jpeg,image/png,image/webp" onFiles={(f) => setFiles((p) => [...p, ...f].slice(0, room))} title="Pilih foto: klik, seret, atau tempel" />
              {files.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs">
                  {files.map((f, i) => (
                    <li key={`${f.name}-${i}`} className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate">{f.name}</span>
                      <Button type="button" variant="ghost" size="icon-sm" aria-label={`Batalkan ${f.name}`} onClick={() => setFiles((p) => p.filter((_, j) => j !== i))}>
                        <Trash2 />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </Field>
          )}
        </div>
        <SheetFooter className="flex-row justify-end border-t">
          <Button type="button" variant="outline" onClick={close}>
            Batal
          </Button>
          <Button type="button" onClick={submit} disabled={pending || !online || !v.kind || v.description.trim().length < 5}>
            {pending && <Loader2 className="animate-spin" />} Simpan
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
