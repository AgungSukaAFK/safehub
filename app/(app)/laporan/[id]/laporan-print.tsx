"use client";

// Dokumen cetak Laporan Periode (A4): kop perusahaan + Lourdes diulang tiap halaman (thead), data dokumen, isi per bagian
// dalam format tabel, lalu tanda tangan dari jalur approval. Mengalir (tidak diukur): nomor halaman dari @page print-flow.
import type { ReactNode } from "react";
import { PrintMeta, PrintSectionTitle } from "@/components/print/print-brand";
import { PrintFooter, PrintKop, PrintSignatures } from "@/components/print/printable-document";
import { PrintPortal } from "@/components/print/print-portal";
import { useNow } from "@/hooks/use-now";
import { APP_NAME, APP_URL } from "@/lib/app-config";
import type { Company } from "@/lib/company-types";
import { formatDate, formatDateTime, formatNumber } from "@/lib/format";
import { monthLabel } from "@/lib/inspeksi-rules";
import type { ReportDetail } from "@/lib/laporan";
import { completenessSummary, REPORT_STATUS, type ReportSection } from "@/lib/laporan-rules";
import { APPROVAL_TYPE_LABELS } from "@/lib/status";
import { MONTHS_LONG } from "@/lib/tsp-rules";

const TH = "border border-black bg-neutral-200 px-[5px] py-[3px] text-left text-[9.5px] font-bold uppercase";
const TD = "border border-black px-[5px] py-[3px] align-top text-[10px]";

/** Angka ringkas dalam kotak 4 kolom. */
function Stats({ items }: { items: [string, string | number | null][] }) {
  return (
    <table className="w-full table-fixed border-collapse">
      <tbody>
        {Array.from({ length: Math.ceil(items.length / 4) }, (_, r) => items.slice(r * 4, r * 4 + 4)).map((row, r) => (
          <tr key={r}>
            {row.map(([label, v]) => (
              <td key={label} className="border border-black px-[6px] py-[4px] align-top">
                <span className="block text-[8.5px] text-neutral-700 uppercase">{label}</span>
                <span className={v === null ? "text-[9.5px] text-neutral-600 italic" : "text-[13px] font-bold tabular-nums"}>{v === null ? "Belum tersedia" : typeof v === "number" ? formatNumber(v) : v}</span>
              </td>
            ))}
            {row.length < 4 && Array.from({ length: 4 - row.length }, (_, i) => <td key={`x${i}`} className="border border-black" />)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const Muted = ({ children }: { children: ReactNode }) => <p className="text-[10px] text-neutral-600 italic">{children}</p>;

export function LaporanPrint({
  doc,
  company,
  siteName,
  printedBy,
  incidentCategories,
  inspectionTypes,
}: {
  doc: ReportDetail;
  company: Company | null;
  siteName: string;
  printedBy: string;
  incidentCategories: Record<string, string>;
  inspectionTypes: Record<string, string>;
}) {
  const now = useNow();
  const d = doc.data;
  const [yr, mo] = doc.period.split("-").map(Number);
  const published = doc.status === "published" && doc.fromSnapshot;
  const comp = completenessSummary(doc.completeness);
  const code = `${doc.code}${doc.shownVersion ? ` v${doc.shownVersion}` : ""}`;

  const body = (s: ReportSection): ReactNode => {
    switch (s.source) {
      case "narrative":
        return s.narrative?.trim() ? <p className="text-[10.5px] leading-relaxed whitespace-pre-wrap">{s.narrative}</p> : <Muted>Belum diisi.</Muted>;
      case "kpi":
        return (
          <Stats
            items={[
              ["Fatality", d.kpi.fatality],
              ["LTI", d.kpi.lti],
              ["LTIFR", d.kpi.ltifr],
              ["LTISR", d.kpi.ltisr],
              ["Near Miss", d.kpi.near_miss],
              ["Property Damage", d.kpi.property_damage],
              ["Jam kerja", d.kpi.hours],
            ]}
          />
        );
      case "incidents":
        return d.incidents.rows.length === 0 ? (
          <Muted>Tidak ada kejadian pada periode ini (NIHIL).</Muted>
        ) : (
          <table className="w-full border-collapse">
            <thead>
              <tr><th className={`${TH} w-[28px] text-center`}>No</th><th className={TH}>Nomor</th><th className={TH}>Tanggal</th><th className={TH}>Kategori final</th></tr>
            </thead>
            <tbody>
              {d.incidents.rows.map((r, i) => (
                <tr key={r.id}>
                  <td className={`${TD} text-center`}>{i + 1}</td>
                  <td className={`${TD} font-mono`}>{r.code}</td>
                  <td className={TD}>{formatDate(r.date)}</td>
                  <td className={TD}>{r.category ? (incidentCategories[r.category] ?? r.category) : <i>Belum diklasifikasi</i>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        );
      case "findings":
        return (
          <Stats
            items={[
              ["Temuan baru", d.findings.opened],
              ["Temuan ditutup", d.findings.closed],
              ["Terbuka akhir periode", d.findings.open_end],
              ["Overdue (saat ini)", d.findings.overdue_now],
              ["Tindakan ditutup", d.findings.actions_closed],
              ["Menunggu verifikasi", d.findings.actions_waiting],
            ]}
          />
        );
      case "inspections":
        return d.inspections.length === 0 ? (
          <Muted>Tidak ada inspeksi terjadwal pada periode ini.</Muted>
        ) : (
          <table className="w-full border-collapse">
            <thead>
              <tr><th className={TH}>Jenis inspeksi</th><th className={`${TH} text-right`}>Rencana</th><th className={`${TH} text-right`}>Realisasi</th><th className={`${TH} text-right`}>Capaian</th></tr>
            </thead>
            <tbody>
              {d.inspections.map((x) => (
                <tr key={x.type_code}>
                  <td className={TD}>{inspectionTypes[x.type_code] ?? x.type_code}</td>
                  <td className={`${TD} text-right tabular-nums`}>{x.plan}</td>
                  <td className={`${TD} text-right tabular-nums`}>{x.actual}</td>
                  <td className={`${TD} text-right tabular-nums`}>{x.plan ? `${Math.round((x.actual / x.plan) * 100)}%` : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        );
      case "tsp":
        return (
          <div className="space-y-[5px]">
            <Stats
              items={[
                [`Capaian s.d. ${MONTHS_LONG[mo - 1]} ${yr}`, d.tsp.achievement === null ? null : `${d.tsp.achievement}%`],
                ["Program sesuai rencana", `${d.tsp.programs_met}/${d.tsp.programs_total}`],
                ["Bukti lengkap", d.tsp.evidence_pct === null ? null : `${d.tsp.evidence_pct}%`],
              ]}
            />
            {d.tsp.lagging.length > 0 && (
              <table className="w-full border-collapse">
                <thead>
                  <tr><th className={TH}>No program</th><th className={TH}>Program tertinggal</th><th className={`${TH} text-right`}>Aktual / rencana</th><th className={TH}>Alasan</th></tr>
                </thead>
                <tbody>
                  {d.tsp.lagging.map((l) => (
                    <tr key={l.program_id}>
                      <td className={TD}>{l.no}</td>
                      <td className={TD}>{l.name}</td>
                      <td className={`${TD} text-right tabular-nums`}>{l.actual}/{l.plan}</td>
                      <td className={TD}>{l.reason ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <Muted>Rumus capaian TSP belum disahkan.</Muted>
          </div>
        );
      case "maintenance": {
        const m = d.maintenance;
        if (!m || !m.has_data) return <Muted>Belum ada data maintenance diimpor untuk site ini.</Muted>;
        return (
          <div className="space-y-[5px]">
            <Stats
              items={[
                ["PA", m.pa === null ? null : `${m.pa}%`],
                ["MTBF", m.mtbf_hours === null ? null : `${formatNumber(m.mtbf_hours)} jam`],
                ["MTTR", m.mttr_hours === null ? null : `${formatNumber(m.mttr_hours)} jam`],
                ["PS Accuracy", m.ps.accuracy === null ? null : `${m.ps.accuracy}% (${m.ps.on_time}/${m.ps.planned})`],
                ["Backlog Open", `${m.backlog.total} (${m.backlog.high} tinggi)`],
                ["Readiness LIB", m.lib.readiness_pct === null ? null : `${m.lib.readiness_pct}%`],
                ["Part non-moving", m.lib.non_moving],
                ["Scrap aktual", m.scrap.actual_kg === null ? null : `${formatNumber(m.scrap.actual_kg)} kg`],
              ]}
            />
            <Muted>
              Sumber: sistem maintenance (impor Excel){m.last_sync ? `, diperbarui ${formatDateTime(m.last_sync)}` : ""}. {m.units_operating} unit operasi · {m.breakdown_count} breakdown (
              {formatNumber(m.breakdown_hours)} jam). Rumus belum disahkan.
            </Muted>
          </div>
        );
      }
      case "issues": {
        const i = d.issues;
        if (!i) return <Muted>Isu Terbuka belum tercatat pada versi laporan ini.</Muted>;
        return (
          <div className="space-y-[5px]">
            <Stats items={[["Terbuka akhir periode", i.open_end], ["Baru", i.opened], ["Ditutup", i.closed], ["Overdue (saat ini)", i.overdue_now]]} />
            {i.rows.length > 0 && (
              <table className="w-full border-collapse">
                <thead>
                  <tr><th className={TH}>Nomor</th><th className={TH}>Isu</th><th className={TH}>Due date</th></tr>
                </thead>
                <tbody>
                  {i.rows.map((r) => (
                    <tr key={r.id}>
                      <td className={`${TD} font-mono`}>{r.code}</td>
                      <td className={TD}>{r.title}</td>
                      <td className={TD}>{formatDate(r.due_date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        );
      }
      default:
        return <Muted>Belum tersedia. Datanya menyusul bersama modulnya.</Muted>;
    }
  };

  const signatures = [
    { role: "Disusun oleh", name: doc.authorName ?? "-", caption: "HSE", signedAt: null as string | null },
    ...doc.steps
      .filter((s) => s.status !== "skipped")
      .map((s) => ({ role: APPROVAL_TYPE_LABELS[s.type] ?? s.type, name: s.approver.name, caption: s.approver.department, signedAt: s.status === "approved" && s.decidedAt ? formatDateTime(s.decidedAt) : null })),
  ];

  return (
    <PrintPortal>
      <div className="printable-document print-only print-flow bg-white text-black">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <td className="p-0">
                <PrintKop company={company} title={doc.templateName} code={code} date={monthLabel(doc.period)} codeLabel="No. Laporan" dateLabel="Periode" />
              </td>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="p-0 align-top">
                <PrintMeta
                  items={[
                    { label: "Formulir", value: `${doc.templateCode} · ${doc.revision}` },
                    { label: "Site", value: siteName },
                    { label: "Status", value: REPORT_STATUS[doc.status]?.label ?? doc.status },
                    { label: "Versi", value: doc.shownVersion ? `v${doc.shownVersion} (snapshot terkunci)` : "Draf (angka dihitung saat ini)" },
                    { label: "Disusun oleh", value: doc.authorName },
                    { label: "Kelengkapan", value: `${comp.pct}% terpenuhi` },
                    ...(doc.correctionReason ? [{ label: "Alasan koreksi", value: doc.correctionReason, wide: true }] : []),
                    ...(doc.submitNote ? [{ label: "Catatan pengajuan", value: doc.submitNote, wide: true }] : []),
                  ]}
                />
                {!published && (
                  <p className="mt-[6px] rounded-[3px] border border-dashed border-black px-[8px] py-[4px] text-center text-[9.5px] font-semibold">
                    DRAF · belum terbit, angka dapat berubah sampai laporan disetujui.
                  </p>
                )}
                <div className="mt-[10px] space-y-[12px]">
                  {d.sections.map((s, i) => (
                    <section key={s.key} style={{ breakInside: s.source === "narrative" ? "auto" : "avoid" }}>
                      <PrintSectionTitle no={i + 1}>{s.title}</PrintSectionTitle>
                      {body(s)}
                    </section>
                  ))}
                </div>
                <section className="mt-[14px]" style={{ breakInside: "avoid" }}>
                  <PrintSectionTitle>Pengesahan</PrintSectionTitle>
                  <PrintSignatures signatures={signatures} mode={published ? "qr" : "basah"} qrValue={`${APP_URL}/laporan/${doc.id}${doc.shownVersion ? `?versi=${doc.shownVersion}` : ""}`} />
                  {published && <p className="mt-[4px] text-center text-[8.5px] text-neutral-600">Pindai QR untuk membuka laporan ini di {APP_NAME}.</p>}
                </section>
              </td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td className="p-0 pt-[8px]">
                <PrintFooter printedBy={printedBy} printedAt={now ? formatDateTime(now) : ""} />
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </PrintPortal>
  );
}
