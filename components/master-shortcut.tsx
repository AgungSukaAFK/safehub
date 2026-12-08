"use client";

// Pintasan admin ke Master Data dari halaman yang isiannya diatur di sana (jenis inspeksi, objek, kategori,
// gudang, ...). Hanya tampil untuk admin app / admin platform (Master Data = admin). Tautan membawa `dari`
// (path halaman ini) supaya halaman Master Data menampilkan tombol "Kembali".
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Database } from "lucide-react";
import { useApp } from "@/components/providers/app-context";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MASTER_CONFIG, type MasterKind } from "@/lib/master-rules";

export const masterHref = (kind: MasterKind, from?: string | null) =>
  `/master?jenis=${kind}${from ? `&dari=${encodeURIComponent(from)}` : ""}`;

/** Admin saja. Satu jenis = tombol langsung; lebih = menu "Master Data ▾". */
export function MasterShortcut({ kinds }: { kinds: MasterKind[] }) {
  const { access } = useApp();
  const from = usePathname();
  if (!(access.role === "admin" || access.platformAdmin) || kinds.length === 0) return null;

  if (kinds.length === 1) {
    return (
      <Link href={masterHref(kinds[0], from)} className={buttonVariants({ variant: "outline" })} title="Atur di Master Data (admin)">
        <Database /> {MASTER_CONFIG[kinds[0]].label}
      </Link>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" title="Atur data acuan halaman ini (admin)" />}>
        <Database /> Master Data <ChevronDown className="size-3.5 opacity-70" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Atur data acuan halaman ini</DropdownMenuLabel>
          {kinds.map((k) => (
            <DropdownMenuItem key={k} render={<Link href={masterHref(k, from)} />}>
              <span className="grow truncate">{MASTER_CONFIG[k].label}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<Link href={`/master?dari=${encodeURIComponent(from)}`} />}>
          <Database /> Semua Master Data
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Tautan kecil di dalam form/kosong-state (mis. "Kelola unit"). Admin saja. */
export function MasterInlineLink({ kind, children }: { kind: MasterKind; children: React.ReactNode }) {
  const { access } = useApp();
  const from = usePathname();
  if (!(access.role === "admin" || access.platformAdmin)) return null;
  return (
    <Link href={masterHref(kind, from)} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
      <Database className="size-3.5" aria-hidden /> {children}
    </Link>
  );
}
