import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { ActivityLogDialog } from "@/components/detail/activity-log-dialog";
import { StatusBadge } from "@/components/detail/status-badge";
import { ExpiryChip } from "@/components/expiry-chip";
import { Content } from "@/components/list/content";
import { PageHeader } from "@/components/page-header";
import { StickerButton } from "@/components/sticker/object-sticker";
import { buttonVariants } from "@/components/ui/button";
import { UserProfileCard } from "@/components/user/user-profile-card";
import { requireAccess } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { getInspectionObject, getStickerData } from "@/lib/inspeksi";
import { INSPECTION_STATUS } from "@/lib/inspeksi-rules";
import { todayWibIso } from "@/lib/k3";
import { MASTER_FIELD_LABELS, masterHref } from "@/lib/master-rules";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/utils";
import { ObjectEvents } from "./object-events";
import { ObjectPhotos } from "./object-photos";

export async function generateMetadata({ params }: PageProps<"/inspeksi/objek/[id]">): Promise<Metadata> {
  const { id } = await params;
  if (!isUuid(id)) return { title: "Objek Inspeksi" };
  const supabase = await createClient();
  const { data } = await supabase.from("inspection_objects").select("code").eq("id", id).maybeSingle();
  return { title: data?.code ?? "Objek Inspeksi" };
}

// Halaman satu unit (APAR, kotak P3K, ...) = tujuan QR stiker: data unit, foto, Riwayat Unit, riwayat inspeksi.
// Data unit diubah admin di Master Data → Objek Inspeksi; foto & Riwayat Unit dikelola admin + HSE/HSE Senior.
export default async function InspectionObjectPage({ params }: PageProps<"/inspeksi/objek/[id]">) {
  const access = await requireAccess("viewer");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const supabase = await createClient();
  const [o, sticker] = await Promise.all([getInspectionObject(supabase, id), getStickerData(supabase, [id])]);
  if (!o) notFound();
  const isAdmin = access.role === "admin" || access.platformAdmin;
  // cermin object_manager() di DB
  const canManage = isAdmin || (!access.functions.includes("auditor") && access.functions.some((f) => f === "hse" || f === "hse_senior"));
  const last = o.inspections.find((i) => i.displayStatus === "verified" || i.displayStatus === "submitted");

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono">{o.code}</span>
            {!o.isActive && <span className="rounded-md border px-2 py-0.5 text-xs font-normal text-muted-foreground">Nonaktif</span>}
          </span>
        }
        description={`${o.kindLabel} · ${o.siteName} · ${o.areaName}`}
        actions={
          <>
            {sticker[0] && <StickerButton data={sticker[0]} />}
            {isAdmin && (
              <>
                <ActivityLogDialog entity="inspection_objects" recordId={o.id} fieldLabels={MASTER_FIELD_LABELS} />
                <Link href={masterHref("objek-inspeksi", `/inspeksi/objek/${o.id}`)} className={buttonVariants({ variant: "outline" })}>
                  <Pencil /> Ubah di Master Data
                </Link>
              </>
            )}
          </>
        }
      />

      <div className="col-span-12 flex flex-col gap-4 lg:col-span-4 lg:gap-6">
        <Content title="Data Unit" className="col-span-12">
          <dl className="grid gap-3 text-sm">
            <Item label="ID unit" value={<span className="font-mono font-semibold">{o.code}</span>} />
            <Item label="Jenis" value={o.kindLabel} />
            <Item label="Site · Area" value={`${o.siteName} · ${o.areaName}`} />
            <Item label="Lokasi detail" value={o.name} />
            <Item label="Merek / tipe / kapasitas" value={o.spec ?? "-"} />
            <Item label="Kedaluwarsa" value={o.expiry.state === "none" ? "-" : <ExpiryChip expiry={o.expiry} />} />
            <Item label="Nomor label fisik lama" value={o.legacyLabel ?? "-"} />
            <Item label="Inspeksi terakhir" value={last ? `${formatDate(last.plannedAt)} (${last.code})` : "Belum pernah"} />
          </dl>
        </Content>
        <Content title="Foto Unit" description={`${o.photos.length} foto`} className="col-span-12">
          <ObjectPhotos objectId={o.id} photos={o.photos} canManage={canManage} />
        </Content>
      </div>

      <div className="col-span-12 flex flex-col gap-4 lg:col-span-8 lg:gap-6">
        <Content title="Riwayat Unit" description="Perbaikan, maintenance, isi ulang, penggantian, dan catatan lain" className="col-span-12">
          <ObjectEvents
            objectId={o.id}
            today={todayWibIso()}
            canManage={canManage}
            events={o.events.map((e) => ({
              id: e.id,
              kind: e.kind,
              doneOn: e.doneOn,
              description: e.description,
              performer: e.performer,
              newExpiresOn: e.newExpiresOn,
              creator: e.creator ? { id: e.creator.id, name: e.creator.name, avatarUrl: e.creator.avatarUrl } : null,
              files: e.files,
            }))}
          />
        </Content>

        <Content title="Riwayat Inspeksi" description={`${o.inspections.length} inspeksi tercatat untuk unit ini`} className="col-span-12">
          {o.inspections.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Belum ada inspeksi untuk unit ini.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {o.inspections.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-sm">
                  <Link href={`/inspeksi/${i.id}`} className="font-mono text-xs font-medium text-primary hover:underline">
                    {i.code}
                  </Link>
                  <span className="w-24 text-muted-foreground tabular-nums">{formatDate(i.plannedAt)}</span>
                  <span className="min-w-0 flex-1 truncate">{i.title}</span>
                  {i.summary && (i.summary.noncompliant ?? 0) > 0 && (
                    <span className="text-xs text-destructive">{i.summary.noncompliant} tidak sesuai</span>
                  )}
                  {i.inspector && <UserProfileCard userId={i.inspector.id} name={i.inspector.name} avatarUrl={i.inspector.avatarUrl} size="xs" />}
                  <StatusBadge value={i.displayStatus} map={INSPECTION_STATUS} />
                </li>
              ))}
            </ul>
          )}
        </Content>
      </div>
    </>
  );
}

function Item({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}
