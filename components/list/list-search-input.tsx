"use client";

// Kotak cari halaman list (frontend-guide §8.3, port ga-web). Placeholder PENDEK; daftar kolom yang
// dicari ada di popover ⓘ (searchableFields, harus sama dengan kolom yang benar-benar dicari loader).
// Sinkron ke ?q= dengan debounce 400 ms; Back tetap jalan.

import { useEffect, useRef } from "react";
import { CircleHelp, Loader2, Search, X } from "lucide-react";
import { useList } from "@/components/list/list-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useUrlSearchInput } from "@/hooks/use-url-search-input";

export function ListSearchInput({
  placeholder = "Cari...",
  searchableFields,
  param = "q",
  advanced = false,
  hotkey = false,
}: {
  placeholder?: string;
  searchableFields: readonly string[];
  param?: string;
  /** Loader memakai parseSearch (lib/search-query.ts): tampilkan bantuan "frasa" & -kecualikan */
  advanced?: boolean;
  /** Tekan "/" di mana saja (bukan di kolom isian) untuk langsung mengetik di kotak cari */
  hotkey?: boolean;
}) {
  const { get, setParams, isPending } = useList();
  const [value, onChange, reset] = useUrlSearchInput(get(param), (v) => setParams({ [param]: v || null }));
  const Icon = isPending ? Loader2 : Search;
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!hotkey) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input,textarea,select,[contenteditable=true],[role=dialog]")) return;
      e.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hotkey]);

  return (
    <div className="relative min-w-0 flex-1">
      <Icon
        className={`pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground ${isPending ? "animate-spin" : ""}`}
      />
      <Input
        ref={inputRef}
        type="search"
        enterKeyHint="search"
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-9 pr-16 pl-9 text-base md:text-sm [&::-webkit-search-cancel-button]:hidden"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && value) {
            reset("");
            setParams({ [param]: null });
          }
        }}
      />
      {value && (
        <button
          type="button"
          aria-label="Hapus pencarian"
          onClick={() => {
            reset("");
            setParams({ [param]: null });
          }}
          className="absolute top-1/2 right-9 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      )}
      <Popover>
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Lihat yang bisa dicari"
              className="absolute top-1/2 right-0.5 -translate-y-1/2 text-muted-foreground shadow-none"
            />
          }
        >
          <CircleHelp />
        </PopoverTrigger>
        <PopoverContent align="end" className="w-72 text-sm">
          <p className="font-medium">Bisa dicari berdasarkan</p>
          <ul className="grid list-inside list-disc grid-cols-2 gap-x-3 gap-y-1 text-muted-foreground">
            {searchableFields.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            Cukup ketik sebagian kata. Beberapa kata = semua harus ada, urutan bebas.
          </p>
          {advanced && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t pt-2 text-xs">
              <dt><code className="rounded bg-muted px-1">&quot;safety shoes&quot;</code></dt>
              <dd className="text-muted-foreground">frasa persis</dd>
              <dt><code className="rounded bg-muted px-1">-batal</code></dt>
              <dd className="text-muted-foreground">kecualikan kata</dd>
              {hotkey && (
                <>
                  <dt><kbd className="rounded border bg-muted px-1.5 font-mono">/</kbd></dt>
                  <dd className="text-muted-foreground">langsung ke kotak cari</dd>
                </>
              )}
            </dl>
          )}
          {advanced && <p className="text-xs text-muted-foreground">Pencarian berjalan di database (semua data, bukan hanya halaman ini); kata yang cocok disorot.</p>}
        </PopoverContent>
      </Popover>
    </div>
  );
}
