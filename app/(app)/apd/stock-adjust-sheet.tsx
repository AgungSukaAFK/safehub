"use client";

// Sesuaikan stok: user mengisi stok FISIK per gudang, selisihnya dihitung dan dicatat sebagai transaksi (adjustStockAction).
// Stok sistem diambil dari props (bukan state) supaya ikut segar setelah router.refresh().
import { useState, type ReactElement } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Field } from "@/components/form-bits";
import { SearchableSelect } from "@/components/form/searchable-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { FormState } from "@/lib/form-state";
import { formatNumber } from "@/lib/format";
import { useOnline } from "@/lib/offline/use-online";
import { toast } from "@/lib/toast";
import { adjustStockAction } from "./actions";

export type AdjustWarehouse = { id: string; name: string };

export function StockAdjustSheet({
  trigger,
  item,
  warehouses,
  stock,
  defaultWarehouse,
}: {
  trigger: ReactElement;
  item: { id: string; code: string; name: string; uom: string };
  /** gudang aktif dalam akses user */
  warehouses: AdjustWarehouse[];
  /** kunci `${gudang}|${barang}` (getStockByWarehouse) */
  stock: Record<string, number>;
  defaultWarehouse?: string | null;
}) {
  const router = useRouter();
  const online = useOnline();
  const stocked = warehouses.filter((w) => stock[`${w.id}|${item.id}`] !== undefined);
  const initialWh = warehouses.some((w) => w.id === defaultWarehouse) ? defaultWarehouse! : stocked.length === 1 ? stocked[0].id : warehouses.length === 1 ? warehouses[0].id : "";
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [state, setState] = useState<FormState | null>(null);
  const [wh, setWh] = useState(initialWh);
  const [physical, setPhysical] = useState("");
  const [reason, setReason] = useState("");
  const err = (k: string) => state?.fieldErrors?.[k]?.[0];

  const system = wh ? (stock[`${wh}|${item.id}`] ?? 0) : null;
  const valid = /^\d{1,6}$/.test(physical.trim());
  const diff = valid && system !== null ? Number(physical) - system : null;

  const submit = async () => {
    setPending(true);
    const res = await adjustStockAction({ warehouse_id: wh, item_id: item.id, physical, seen: system ?? 0, reason });
    setPending(false);
    setState(res);
    router.refresh(); // juga saat gagal: stok sistem di form harus angka terbaru
    if (res.status !== "ok") {
      toast.error(res.message);
      return;
    }
    toast.success(res.message);
    setOpen(false);
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) return;
        setState(null);
        setWh(initialWh);
        setPhysical("");
        setReason("");
      }}
    >
      <SheetTrigger render={trigger} />
      <SheetContent className="w-full gap-0 sm:max-w-md">
        <SheetHeader className="border-b">
          <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Sesuaikan stok</p>
          <SheetTitle>{item.code} · {item.name}</SheetTitle>
          <SheetDescription>Isi jumlah fisik di gudang. Selisihnya dicatat sebagai transaksi bertanggal hari ini; transaksi lama tidak berubah.</SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <Field label="Gudang" htmlFor="adj-wh" required error={err("warehouse_id")}>
            <SearchableSelect id="adj-wh" value={wh || null} onValueChange={(x) => setWh(x ?? "")} options={warehouses.map((w) => ({ value: w.id, label: w.name }))} placeholder="Pilih gudang" />
          </Field>
          <Field label={`Stok fisik (${item.uom})`} htmlFor="adj-qty" required error={err("physical")}>
            <Input id="adj-qty" inputMode="numeric" autoComplete="off" value={physical} onChange={(e) => setPhysical(e.target.value)} className="text-base md:text-sm" />
          </Field>
          <dl aria-live="polite" className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/40 p-3 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Stok sistem</dt>
              <dd className="font-semibold tabular-nums">{system === null ? "-" : formatNumber(system)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Selisih dicatat</dt>
              <dd className="font-semibold tabular-nums">{diff === null ? "-" : diff === 0 ? "Tidak ada" : `${diff > 0 ? "+" : "−"}${formatNumber(Math.abs(diff))}`}</dd>
            </div>
          </dl>
          <Field label="Alasan" htmlFor="adj-reason" required hint="Minimal 10 karakter. Tercatat di riwayat." error={err("reason")}>
            <Textarea id="adj-reason" rows={3} maxLength={400} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="mis. hasil stock opname, 3 pasang rusak di gudang" className="text-base md:text-sm" />
          </Field>
        </div>
        <SheetFooter className="flex-row justify-end border-t">
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>Batal</Button>
          <Button type="button" onClick={submit} disabled={pending || !online || diff === null || diff === 0 || reason.trim().length < 10}>
            {pending && <Loader2 className="animate-spin" />} Sesuaikan
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
