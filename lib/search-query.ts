// Kata kunci pencarian lanjutan (aman client + server): dipakai loader (filter DB) DAN penyorot hasil,
// supaya yang disorot = yang benar-benar dicari.
//   kata lain        → semua kata harus ada (urutan bebas, sebagian kata cukup)
//   "frasa persis"   → urutan kata dalam tanda kutip harus sama
//   -kata / -"frasa" → kecualikan baris yang mengandungnya
import { escapeLike } from "@/lib/utils";

export type SearchQuery = { include: string[]; exclude: string[] };

export function parseSearch(q: string, max = 8): SearchQuery {
  const include = new Set<string>();
  const exclude = new Set<string>();
  for (const m of q.toLowerCase().matchAll(/(-?)"([^"]*)"?|(-?)(\S+)/g)) {
    const neg = (m[1] ?? m[3]) === "-";
    const term = (m[2] ?? m[4] ?? "").trim().replace(/\s+/g, " ");
    if (!term || term === "-") continue;
    (neg ? exclude : include).add(term);
  }
  return { include: [...include].slice(0, max), exclude: [...exclude].slice(0, max) };
}

export const hasSearch = (s: SearchQuery) => s.include.length > 0 || s.exclude.length > 0;

/** Cocokkan di memori (data yang sudah dimuat satu RPC): sama persis dengan aturan filter DB. */
export function matchesSearch(haystack: (string | number | null | undefined)[], s: SearchQuery): boolean {
  if (!hasSearch(s)) return true;
  const h = haystack.filter((x) => x != null && x !== "").join(" \u0000 ").toLowerCase();
  return s.include.every((t) => h.includes(t)) && !s.exclude.some((t) => h.includes(t));
}

/** Nilai pola ilike PostgREST yang sudah di-escape & dikutip (aman untuk koma/kurung). */
export const ilikeValue = (term: string) => `"${`%${escapeLike(term)}%`.replace(/"/g, '\\"')}"`;
