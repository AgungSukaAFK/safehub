import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { History, Pencil, Plus, Ruler } from "lucide-react";
import { ActivityLogDialog } from "@/components/detail/activity-log-dialog";
import { StatusBadge } from "@/components/detail/status-badge";
import { Content } from "@/components/list/content";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { getEmployeeApd, listApdTypes } from "@/lib/apd";
import { APD_HISTORY_FIELD_LABELS, HOLDING_STATE, MOVE_KIND, SIZE_KIND_LABELS, type SIZE_KINDS } from "@/lib/apd-rules";
import { requireAccess } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { cn, isUuid } from "@/lib/utils";
import { MoveHistoryButton, MoveTrace } from "../../move-history";
import { DeleteHistoryButton, HistorySheet, SizesSheet } from "./controls";

export async function generateMetadata({ params }: PageProps<"/apd/karyawan/[id]">): Promise<Metadata> {
  const { id } = await params;
  if (!isUuid(id)) return { title: "APD Karyawan" };
  const supabase = await createClient();
  const { data } = await supabase.from("employees").select("name").eq("id", id).maybeSingle();
  return { title: data?.name ? `APD ${data.name}` : "APD Karyawan" };
}

// APD per karyawan (staf K3): jatuh tempo per jenis, ukuran, riwayat awal (dapat dikoreksi), dan pengiriman OUT/retur.
export default async function EmployeeApdPage({ params }: PageProps<"/apd/karyawan/[id]">) {
  const access = await requireAccess("viewer");
  const isAdmin = access.role === "admin" || access.platformAdmin;
  if (!isAdmin && !access.functions.some((f) => f !== "karyawan")) redirect("/apd/saya");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const supabase = await createClient();
  const [d, types] = await Promise.all([getEmployeeApd(supabase, id), listApdTypes(supabase)]);
  if (!d) notFound();
  const writer = isAdmin || !access.functions.includes("auditor");
  // cermin apd_manager() / people_manager() (DB tetap penjaga terakhir)
  const canEdit = isAdmin || (writer && access.functions.some((f) => ["hse", "hse_senior", "scm", "hr"].includes(f)));
  const sized = types.filter((t) => t.isActive && t.sizeKind !== "none");
  const typeOptions = types.filter((t) => t.isActive).map((t) => ({ value: t.id, label: t.name }));
  const e = d.employee;

  return (
    <>
      <PageHeader
        title={e.name}
        description={[e.code ? `NRP ${e.code}` : "NRP belum ada", e.jobTitle, e.site, e.status !== "active" ? "Nonaktif" : null].filter(Boolean).join(" · ")}
        actions={
          <>
            <Link href={`/manpower/${e.id}`} className="text-sm underline underline-offset-2">Profil Manpower</Link>
            <Link href="/apd?tab=karyawan" className="text-sm underline underline-offset-2">Matriks APD Karyawan</Link>
          </>
        }
      />

      <Content title="Jatuh Tempo per Jenis" description="Penerimaan terbaru per jenis (OUT dari gudang atau riwayat awal) + periodik Matrix APD.">
        {d.holdings.length === 0 ? (
          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Belum ada penerimaan APD tercatat.</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {d.holdings.map((h) => (
              <li key={h.typeCode} className="rounded-lg border p-3">
                <div className="flex items-start justify-between gap-2">
                  <strong className="font-medium">{h.typeName}</strong>
                  <StatusBadge value={h.state} map={HOLDING_STATE} />
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{h.lastItem}{h.size ? ` · ukuran ${h.size}` : ""}</p>
                <p className="mt-1 text-sm">
                  Diterima {formatDate(h.lastOn)} · ganti {formatDate(h.nextDue)}{" "}
                  <small className="text-muted-foreground">({h.daysLeft < 0 ? `lewat ${-h.daysLeft} hari` : `${h.daysLeft} hari lagi`})</small>
                </p>
              </li>
            ))}
          </ul>
        )}
      </Content>

      <div className="col-span-12 flex flex-col gap-4 lg:flex-row lg:items-start">
        <Content
          title="Ukuran"
          className="lg:w-[22rem] lg:shrink-0"
          cardAction={
            canEdit && sized.length > 0 ? (
              <SizesSheet
                trigger={<Button size="sm" variant="outline"><Ruler /> Ubah</Button>}
                employeeId={e.id}
                types={sized.map((t) => ({ id: t.id, name: t.name, hint: SIZE_KIND_LABELS[t.sizeKind as (typeof SIZE_KINDS)[number]] ?? "" }))}
                sizes={d.sizes}
              />
            ) : undefined
          }
        >
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            {sized.map((t) => (
              <div key={t.id}>
                <dt className="text-xs text-muted-foreground">{t.name}</dt>
                <dd className="font-medium">{d.sizes[t.id] ?? "-"}</dd>
              </div>
            ))}
          </dl>
        </Content>

        <Content
          title="Riwayat Awal"
          description="Penerimaan sebelum aplikasi (sheet Populasi Manpower / kartu APD). Penerimaan baru dicatat lewat OUT gudang, bukan di sini."
          className="min-w-0 flex-1"
          cardAction={canEdit ? <HistorySheet trigger={<Button size="sm" variant="outline"><Plus /> Tambah</Button>} employeeId={e.id} types={typeOptions} /> : undefined}
        >
          {d.history.length === 0 ? (
            <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Tidak ada riwayat awal.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    {["Jenis APD", "Tanggal terima", "Qty", "Ukuran", "Catatan", ""].map((h, i) => (
                      <th key={i} scope="col" className={cn("px-3 py-2 text-left font-medium", i === 2 && "text-right")}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {d.history.map((h) => (
                    <tr key={h.id} className="border-t">
                      <td className="px-3 py-2 font-medium">{h.typeName}</td>
                      <td className="px-3 py-2">{formatDate(h.issuedOn)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{h.qty ?? "-"}</td>
                      <td className="px-3 py-2">{h.size ?? "-"}</td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">{h.note ?? ""}</td>
                      <td className="px-3 py-2">
                        <span className="flex items-center justify-end gap-1">
                          {canEdit && (
                            <HistorySheet
                              trigger={<Button size="icon-sm" variant="ghost" aria-label={`Ubah riwayat ${h.typeName} ${formatDate(h.issuedOn)}`}><Pencil /></Button>}
                              employeeId={e.id}
                              types={typeOptions}
                              row={h}
                            />
                          )}
                          <ActivityLogDialog
                            entity="apd_issue_history"
                            recordId={h.id}
                            fieldLabels={APD_HISTORY_FIELD_LABELS}
                            trigger={<Button size="icon-sm" variant="ghost" aria-label={`Riwayat perubahan ${h.typeName}`}><History /></Button>}
                          />
                          {canEdit && <DeleteHistoryButton id={h.id} employeeId={e.id} label={`${h.typeName} ${formatDate(h.issuedOn)}`} />}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Content>
      </div>

      <Content title="Pengiriman & Retur" description="OUT dari gudang ke karyawan ini. Koreksi atau pembatalan dilakukan di tab In / Out.">
        {d.moves.length === 0 ? (
          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Belum ada pengiriman tercatat.</p>
        ) : (
          <ul className="divide-y rounded-lg border text-sm">
            {d.moves.map((m) => (
              <li key={m.id} className={cn("flex flex-wrap items-center justify-between gap-2 px-3 py-2", m.voidedAt && "text-muted-foreground line-through")}>
                <span>
                  {formatDate(m.movedOn)} · <strong className="text-xs font-semibold">{MOVE_KIND[m.kind as keyof typeof MOVE_KIND]?.label ?? m.kind}</strong> ·{" "}
                  <span className="font-mono text-xs">{m.itemCode}</span> {m.itemName} × {m.qty}
                </span>
                <small className="text-xs text-muted-foreground">
                  {[m.refNo, m.warehouse].filter(Boolean).join(" · ")}
                  {m.requestId && <> · <Link href={`/apd/pengajuan/${m.requestId}`} className="underline underline-offset-2">{m.requestCode}</Link></>}
                </small>
                <span className="flex w-full items-center justify-between gap-2 text-xs"><span><MoveTrace move={m} /></span><MoveHistoryButton move={m} /></span>
              </li>
            ))}
          </ul>
        )}
      </Content>
    </>
  );
}
