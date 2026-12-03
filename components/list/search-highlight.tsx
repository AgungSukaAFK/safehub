"use client";

// Sorot kata kunci aktif (?q=) di sel tabel, seperti Ctrl+F. Aturan kata = parseSearch (sama dengan filter DB),
// hanya kata yang DICARI (bukan yang dikecualikan) yang disorot. Harus di dalam <ListProvider>.
import { useMemo } from "react";
import { useList } from "@/components/list/list-context";
import { parseSearch } from "@/lib/search-query";

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function Hl({ text, param = "q" }: { text: string | number | null | undefined; param?: string }) {
  const { get } = useList();
  const q = get(param);
  const re = useMemo(() => {
    const terms = parseSearch(q).include.sort((a, b) => b.length - a.length);
    return terms.length ? new RegExp(`(${terms.map(escapeRe).join("|")})`, "gi") : null;
  }, [q]);
  if (text == null || text === "") return null;
  const s = String(text);
  if (!re) return s;
  const parts = s.split(re);
  return parts.map((p, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="rounded-sm bg-yellow-200 px-px text-inherit dark:bg-yellow-500/35">
        {p}
      </mark>
    ) : (
      p
    ),
  );
}
