"use client";

// Dokumen cetak A4 generik (frontend-guide §19.2, port PaginatedPrintDocument). Baris tabel diukur
// di kontainer tersembunyi lalu dipecah per halaman → "Halaman X dari Y" akurat. Semua ukuran
// memakai px (bukan rem) supaya preferensi ukuran font user tidak mengubah hasil ukur.
// Render: <div className="print-only"> di halaman detail; tampil hanya saat cetak.

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { QRCodeSVG } from "qrcode.react";
import { useHydrated } from "@/hooks/use-hydrated";
import type { Company } from "@/lib/company-types";
import { cn } from "@/lib/utils";
import { LourdesMark } from "./print-brand";
import { PrintPortal } from "./print-portal";

export type PrintColumn<Row> = { label: string; className?: string; cell: (row: Row, index: number) => ReactNode };
export type PrintSignature = {
  role: string;
  name: string;
  caption?: string | null;
  /** waktu (sudah diformat) tanda tangan digital; null = belum */
  signedAt?: string | null;
  /** default "Disetujui" → "Disetujui secara digital, <waktu>" */
  signedVerb?: string;
};
/** qr = tanda tangan digital + QR · basah = ruang tanda tangan kosong · preview = watermark PRATINJAU */
export type PrintMode = "qr" | "basah" | "preview";

type Props<Row> = {
  company: Company | null;
  title: string;
  code: string;
  date: string;
  /** blok info di halaman pertama (pemohon, departemen, …) */
  meta: ReactNode;
  columns: PrintColumn<Row>[];
  rows: Row[];
  /** ringkasan total di halaman terakhir */
  summary?: ReactNode;
  signatures: PrintSignature[];
  mode: PrintMode;
  /** isi QR (default: URL detail dokumen) */
  qrValue: string;
  qrCaption: string;
  printedBy: string;
  printedAt: string;
};

const PAGE_H = "266mm"; // A4 297mm − margin 2×15mm, sisakan 1mm supaya tidak meluber ke halaman kosong

/** Kop: logo + identitas perusahaan (kiri), logo Lourdes (kanan), garis ganda, lalu judul + nomor & tanggal dalam kotak. */
export function PrintKop({ company, title, code, date, codeLabel = "No. Dokumen", dateLabel = "Tanggal" }: { company: Company | null; title: string; code: string; date: string; codeLabel?: string; dateLabel?: string }) {
  const contact = [company?.phone && `Telp. ${company.phone}`, company?.email].filter(Boolean).join(" · ");
  return (
    <div className="mb-[10px]">
      <div className="flex items-center gap-[12px] pb-[7px]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={company?.logoUrl ?? "/gmi-logo.webp"} alt="" className="h-[46px] w-auto shrink-0 object-contain" />
        <div className="min-w-0 flex-1 leading-tight">
          <p className="text-[15px] font-bold tracking-wide uppercase">{company?.name ?? "-"}</p>
          {company?.address && <p className="mt-[1px] text-[9.5px] text-neutral-700">{company.address}</p>}
          {contact && <p className="text-[9.5px] text-neutral-700">{contact}</p>}
        </div>
        <LourdesMark />
      </div>
      <div className="h-[4px] border-y-[1.5px] border-black" />
      <div className="mt-[9px] flex items-stretch justify-between gap-[12px]">
        <p className="self-center text-[15px] leading-tight font-bold tracking-wide uppercase">{title}</p>
        <table className="shrink-0 border-collapse text-[9.5px]">
          <tbody>
            <tr>
              <th className="border border-black bg-neutral-100 px-[6px] py-[2px] text-left font-semibold">{codeLabel}</th>
              <td className="border border-black px-[6px] py-[2px] font-mono font-semibold whitespace-nowrap">{code}</td>
            </tr>
            <tr>
              <th className="border border-black bg-neutral-100 px-[6px] py-[2px] text-left font-semibold">{dateLabel}</th>
              <td className="border border-black px-[6px] py-[2px] whitespace-nowrap">{date}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Kop(p: { company: Company | null; title: string; code: string; date: string }) {
  return <PrintKop {...p} />;
}

function Head<Row>({ columns }: { columns: PrintColumn<Row>[] }) {
  return (
    <thead>
      <tr>
        {columns.map((c) => (
          <th key={c.label} className={cn("border border-black bg-neutral-200 px-[5px] py-[4px] text-left text-[9.5px] font-bold tracking-wide uppercase", c.className)}>
            {c.label}
          </th>
        ))}
      </tr>
    </thead>
  );
}

function BodyRow<Row>({ columns, row, index }: { columns: PrintColumn<Row>[]; row: Row; index: number }) {
  return (
    <tr className={index % 2 ? "bg-neutral-50" : undefined}>
      {columns.map((c) => (
        <td key={c.label} className={cn("border border-black px-[5px] py-[3px] align-top text-[10px]", c.className)}>
          {c.cell(row, index)}
        </td>
      ))}
    </tr>
  );
}

/** Kolom tanda tangan: maks. 4 per baris, kotak berbingkai, QR saat tanda tangan digital. */
export function PrintSignatures({ signatures, mode, qrValue }: { signatures: PrintSignature[]; mode: PrintMode; qrValue: string }) {
  const cols = Math.min(Math.max(signatures.length, 1), 4);
  return (
    <div className="grid gap-[6px]" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {signatures.map((s, i) => (
        <div key={`${s.role}-${s.name}-${i}`} className="flex flex-col rounded-[3px] border border-neutral-500 text-center text-[9.5px]" style={{ breakInside: "avoid" }}>
          <p className="border-b border-neutral-500 bg-neutral-100 px-[4px] py-[2px] font-semibold">{s.role}</p>
          <div className="flex h-[66px] items-center justify-center">
            {mode === "qr" && s.signedAt ? <QRCodeSVG value={qrValue} size={54} level="M" /> : null}
          </div>
          <div className="px-[4px] pb-[4px]">
            <p className="border-t border-dotted border-black pt-[2px] font-semibold">{s.name}</p>
            {s.caption && <p className="text-[8.5px] text-neutral-700">{s.caption}</p>}
            {mode === "qr" && s.signedAt && <p className="text-[8px] text-neutral-700 italic">{s.signedVerb ?? "Disetujui"} secara digital, {s.signedAt}</p>}
          </div>
        </div>
      ))}
    </div>
  );
}

function Tail({ summary, signatures, mode, qrValue, qrCaption }: Pick<Props<unknown>, "summary" | "signatures" | "mode" | "qrValue" | "qrCaption">) {
  return (
    <div className="mt-[10px] space-y-[10px]">
      {summary}
      <PrintSignatures signatures={signatures} mode={mode} qrValue={qrValue} />
      {mode === "qr" && <p className="text-center text-[8.5px] text-neutral-600">{qrCaption}</p>}
    </div>
  );
}

/** Kaki halaman: pencetak · merek Lourdes · nomor halaman. */
export function PrintFooter({ printedBy, printedAt, page, pages }: { printedBy: string; printedAt: string; page?: number; pages?: number }) {
  return (
    <div className="mt-auto flex items-center justify-between gap-[8px] border-t border-neutral-400 pt-[4px] text-[8.5px] text-neutral-600">
      <span className="min-w-0 flex-1">
        Dicetak oleh {printedBy}
        {printedAt ? ` · ${printedAt}` : ""}
      </span>
      <LourdesMark size="sm" className="opacity-80" />
      <span className="flex-1 text-right">{page && pages ? `Halaman ${page} dari ${pages}` : ""}</span>
    </div>
  );
}

function Footer(p: { printedBy: string; printedAt: string; page: number; pages: number }) {
  return <PrintFooter {...p} />;
}

export function PrintableDocument<Row>(props: Props<Row>) {
  const { company, title, code, date, meta, columns, rows, mode } = props;
  const measureRef = useRef<HTMLDivElement>(null);
  // kontainer ukur baru ada setelah portal terpasang (setelah hydration)
  const hydrated = useHydrated();
  const [pages, setPages] = useState<number[][]>([rows.map((_, i) => i)]);

  useLayoutEffect(() => {
    const root = measureRef.current;
    if (!root) return;
    const h = (sel: string) => root.querySelector<HTMLElement>(sel)?.getBoundingClientRect().height ?? 0;
    const pageH = h("[data-m=page]");
    const first = h("[data-m=first]");
    const other = h("[data-m=other]");
    const thead = h("[data-m=table] thead");
    const tail = h("[data-m=tail]");
    const footer = h("[data-m=footer]");
    const rowHs = Array.from(root.querySelectorAll<HTMLElement>("[data-m=table] tbody tr")).map((r) => r.getBoundingClientRect().height);

    // flow-root di kontainer ukur mencegah margin anak "bocor" (margin collapse) dari hasil ukur;
    // SLACK menyerap pembulatan sub-pixel antar baris
    const SLACK = 6;
    const out: number[][] = [];
    let cur: number[] = [];
    let avail = pageH - footer - first - thead - SLACK;
    rowHs.forEach((rh, i) => {
      if (rh > avail && cur.length) {
        out.push(cur);
        cur = [];
        avail = pageH - footer - other - thead - SLACK;
      }
      cur.push(i);
      avail -= rh;
    });
    if (tail > avail && cur.length) {
      out.push(cur);
      cur = [];
    }
    out.push(cur);
    const raf = requestAnimationFrame(() => setPages(out));
    return () => cancelAnimationFrame(raf);
  }, [hydrated, rows, columns, props.summary, props.signatures, mode, meta]);

  const tailProps = { summary: props.summary, signatures: props.signatures, mode, qrValue: props.qrValue, qrCaption: props.qrCaption };

  return (
    <PrintPortal>
      {/* kontainer ukur: lebar isi A4, tidak terlihat, tidak ikut tercetak */}
      <div ref={measureRef} aria-hidden className="printable-document no-print pointer-events-none fixed top-0 left-[-10000px] w-[180mm] bg-white text-black invisible">
        <div data-m="page" style={{ height: PAGE_H }} />
        <div data-m="first" className="flow-root">
          <Kop company={company} title={title} code={code} date={date} />
          <div className="mb-[8px]">{meta}</div>
        </div>
        <div data-m="other" className="flow-root">
          <Kop company={company} title={title} code={code} date={date} />
        </div>
        <table data-m="table" className="w-full border-collapse">
          <Head columns={columns} />
          <tbody>
            {rows.map((r, i) => (
              <BodyRow key={i} columns={columns} row={r} index={i} />
            ))}
          </tbody>
        </table>
        <div data-m="tail" className="flow-root">
          <Tail {...tailProps} />
        </div>
        <div data-m="footer" className="flow-root">
          <Footer printedBy={props.printedBy} printedAt={props.printedAt} page={1} pages={1} />
        </div>
      </div>

      <div className="printable-document print-only bg-white text-black">
        {pages.map((idx, p) => {
          const last = p === pages.length - 1;
          return (
            <section key={p} className="relative flex flex-col overflow-hidden" style={{ height: PAGE_H, breakAfter: last ? "auto" : "page" }}>
              {mode === "preview" && (
                <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <span className="-rotate-[35deg] text-[96px] font-black tracking-widest text-neutral-300/50">PRATINJAU</span>
                </div>
              )}
              <Kop company={company} title={title} code={code} date={date} />
              {p === 0 && <div className="mb-[8px]">{meta}</div>}
              {idx.length > 0 && (
                <table className="w-full border-collapse">
                  <Head columns={columns} />
                  <tbody>
                    {idx.map((i) => (
                      <BodyRow key={i} columns={columns} row={rows[i]} index={i} />
                    ))}
                  </tbody>
                </table>
              )}
              {last && <Tail {...tailProps} />}
              <Footer printedBy={props.printedBy} printedAt={props.printedAt} page={p + 1} pages={pages.length} />
            </section>
          );
        })}
      </div>
    </PrintPortal>
  );
}
