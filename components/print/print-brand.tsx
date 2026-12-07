// Bagian bersama dokumen cetak: logo Lourdes (pemilik platform), blok data dokumen. Ukuran px (tidak ikut preferensi font).
import type { ReactNode } from "react";
import { APP_NAME } from "@/lib/app-config";
import { cn } from "@/lib/utils";

/** Logo Lourdes + nama aplikasi (kanan kop). */
export function LourdesMark({ className, size = "md" }: { className?: string; size?: "sm" | "md" }) {
  return (
    <div className={cn("flex shrink-0 flex-col items-end leading-none", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/lourdes.png" alt="Lourdes" className={cn("w-auto object-contain", size === "md" ? "h-[34px]" : "h-[14px]")} />
      {size === "md" && <span className="mt-[3px] text-[8px] font-semibold tracking-[0.18em] text-neutral-600 uppercase">{APP_NAME}</span>}
    </div>
  );
}

/** Data dokumen dua kolom: label rata, titik dua sejajar, nilai tebal; `wide` = selebar blok. */
export type PrintMetaItem = { label: string; value: ReactNode; wide?: boolean };
export function PrintMeta({ items, labelWidth = 112 }: { items: PrintMetaItem[]; labelWidth?: number }) {
  return (
    <dl className="grid grid-cols-2 gap-x-[18px] gap-y-[3px] rounded-[3px] border border-neutral-400 bg-neutral-50 px-[10px] py-[7px] text-[10.5px] leading-snug">
      {items.map((it) => (
        <div key={it.label} className={cn("flex min-w-0", it.wide && "col-span-2")}>
          <dt className="shrink-0 text-neutral-700" style={{ width: labelWidth }}>{it.label}</dt>
          <dd className="min-w-0 flex-1 font-semibold whitespace-pre-wrap before:mr-[4px] before:font-normal before:content-[':']">{it.value || "-"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Judul bagian di dalam dokumen cetak. */
export function PrintSectionTitle({ children, no }: { children: ReactNode; no?: number | string }) {
  return (
    <h2 className="mb-[5px] flex items-center gap-[6px] border-b-[1.5px] border-black pb-[2px] text-[11.5px] font-bold tracking-wide uppercase">
      {no !== undefined && <span className="inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-[2px] bg-black px-[3px] text-[9.5px] text-white">{no}</span>}
      {children}
    </h2>
  );
}
