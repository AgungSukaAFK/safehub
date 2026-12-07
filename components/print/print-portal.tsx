"use client";

// Dokumen cetak dirender langsung di <body> (bukan di dalam halaman): saat cetak, CSS menyembunyikan semua anak body
// lain (sidebar, isi web, toast), jadi dokumen tidak ikut tersembunyi walau komponennya dipasang di dalam elemen .no-print
// (mis. tombol aksi di PageHeader). Lihat globals.css "body:has(> .printable-document.print-only)".
import { createPortal } from "react-dom";
import type { ReactNode } from "react";
import { useHydrated } from "@/hooks/use-hydrated";

export function PrintPortal({ children }: { children: ReactNode }) {
  const hydrated = useHydrated();
  return hydrated ? createPortal(children, document.body) : null;
}
