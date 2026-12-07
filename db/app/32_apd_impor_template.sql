-- =====================================================================================
-- 32: Impor Monitoring APD lewat template Excel (kit Impor Data, lib/import/targets.ts). Revisi user 2026-12-07.
-- Target (kolom template mengikuti sheet Excel "Monitoring APD"):
--   apd_items  = Master Barang APD (Item code, Item name, Brand + jenis/ukuran/UOM/minimum/status)
--   apd_in     = sheet IN    (Date, No PR/MR, Item code, Qty in, PIC, Remark, Gudang)
--   apd_out    = sheet OUT   (Date, No BAST, Item code, Qty, PIC pengiriman, Site, Karyawan, NRP, Remark, Gudang)
--   apd_return = sheet RETUR (Date, No ref, Item code, Qty, PIC, Karyawan, NRP, Remark, Gudang)
--   apd_opname = stock opname per gudang (Item code, Stok fisik, Tanggal): selisih → penyesuaian; belum ada mutasi → stok awal
--   apd_sizes  = ukuran per karyawan (NRP / Nama + Site, satu kolom per jenis berukuran; mirip sheet Populasi Manpower)
-- Semua baris ditulis lewat RPC yang sudah ada (apd_item_save, apd_move_save, apd_size_set) sehingga aturan stok, gudang aktif,
-- dan scope tetap berlaku per baris. Gudang kosong = d.gudang_default (dipilih di wizard). Hak: apd_manager(); ukuran juga HR.
-- =====================================================================================

alter table __APP__.import_jobs drop constraint import_jobs_target_check;
alter table __APP__.import_jobs add constraint import_jobs_target_check check (target in (
  'employees', 'certificates', 'mcu', 'site_permits', 'mnt_units', 'mnt_downtime', 'mnt_ps', 'mnt_backlog', 'mnt_lib', 'mnt_scrap', 'tsp_realizations',
  'apd_items', 'apd_in', 'apd_out', 'apd_return', 'apd_opname', 'apd_sizes'));

-- Site dari teks: nama persis (tanpa beda huruf besar), atau SATU lokasi yang namanya memuat teks itu sebagai kata (mis. "MIFA" → "Site MIFA").
create or replace function __APP__.apd_import_site(p text)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v uuid; n integer; t text := btrim(coalesce(p, ''));
begin
  if t = '' then return null; end if;
  select id into v from public.locations where lower(name) = lower(t);
  if v is not null then return v; end if;
  select count(*), min(id::text)::uuid into n, v from public.locations
   where is_active and lower(name) ~ ('(^|[^a-z0-9])' || regexp_replace(lower(t), '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g') || '($|[^a-z0-9])');
  if n = 1 then return v; end if;
  raise exception 'Site "%" %.', t, case when n > 1 then 'cocok dengan lebih dari satu lokasi; tulis nama lengkap seperti di Safe Hub' else 'tidak ditemukan' end using errcode = 'P0001';
end $$;
revoke execute on function __APP__.apd_import_site(text) from public, anon, authenticated;

-- Karyawan: NRP (bila diisi) atau nama ternormalisasi (+ site bila diisi), tepat satu karyawan aktif di company itu. null = tidak ketemu.
create or replace function __APP__.apd_import_employee(p_company text, p_nrp text, p_name text, p_site uuid)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v uuid; n integer;
begin
  if nullif(btrim(coalesce(p_nrp, '')), '') is not null then
    select id into v from __APP__.employees where company_code = p_company and code = btrim(p_nrp);
    if v is null then raise exception 'NRP % tidak ditemukan.', btrim(p_nrp) using errcode = 'P0001'; end if;
    return v;
  end if;
  if nullif(btrim(coalesce(p_name, '')), '') is null then return null; end if;
  select count(*), min(id::text)::uuid into n, v from __APP__.employees
   where company_code = p_company and status = 'active' and __APP__.apd_norm_name(name) = __APP__.apd_norm_name(p_name)
     and (p_site is null or location_id = p_site);
  return case when n = 1 then v end;
end $$;
revoke execute on function __APP__.apd_import_employee(text, text, text, uuid) from public, anon, authenticated;

-- Jenis APD dari teks (nama / kode), atau ditebak dari prefix kode barang (sama dengan lib/apd-excel.ts).
create or replace function __APP__.apd_import_type(p text, p_code text)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v uuid; t text := btrim(coalesce(p, '')); c text := upper(btrim(coalesce(p_code, '')));
begin
  if t <> '' then
    select id into v from __APP__.apd_types where is_active and (lower(name) = lower(t) or code = lower(t));
    if v is null then raise exception 'Jenis APD "%" tidak ada di Matrix APD.', t using errcode = 'P0001'; end if;
    return v;
  end if;
  select id into v from __APP__.apd_types where is_active and code = case
    when c like 'SS-%' then 'safety_shoes' when c like 'KM-%' then 'uniform_shirt' when c like 'KS-%' then 'uniform_tshirt'
    when c like 'SG-%' then 'safety_glass' when c like 'RMP-%' then 'safety_vest' when c like 'GSRT-%' then 'glove_hanger'
    when c like 'SRT-%' then 'safety_glove' when c like 'MSK-%' then 'mask_carbon' when c like 'PDL-%' then 'padlock'
    when c = 'EPL-02' then 'earmuff' when c like 'EPL-%' then 'earplug' when c like 'HLM-%' then 'safety_helmet' end;
  if v is null then raise exception 'Isi Jenis APD (tidak bisa ditebak dari kode %).', c using errcode = 'P0001'; end if;
  return v;
end $$;
revoke execute on function __APP__.apd_import_type(text, text) from public, anon, authenticated;

-- Satu baris impor APD. d = kunci kolom template (lib/import/targets.ts) + gudang_default (uuid dari wizard).
create or replace function __APP__.import_row_apd(p_target text, p_mode text, d jsonb, p_company text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_code text := upper(btrim(coalesce(d ->> 'kode', '')));
  it __APP__.apd_items; w __APP__.apd_warehouses; v_wh uuid; v_type uuid; v_site uuid; v_emp uuid; v_kind text;
  v_on date; v_qty integer; v_cur integer; v_diff integer; v_note text; v_status text; v_id uuid; t record; v_sizes integer := 0;
begin
  -- ---------------------------------------------------------- master barang
  if p_target = 'apd_items' then
    if v_code = '' then raise exception 'Item code wajib diisi.' using errcode = 'P0001'; end if;
    select * into it from __APP__.apd_items where code = v_code;
    if it.id is not null and p_mode = 'insert' then raise exception 'Kode % sudah ada (mode Tambah baru).', v_code using errcode = 'P0001'; end if;
    v_type := case when it.id is not null and nullif(btrim(coalesce(d ->> 'jenis', '')), '') is null then it.type_id
                   else __APP__.apd_import_type(d ->> 'jenis', v_code) end;
    v_status := case when lower(btrim(coalesce(d ->> 'status', ''))) in ('inactive', 'nonaktif', 'non-aktif', 'tidak aktif') then 'inactive'
                     when lower(btrim(coalesce(d ->> 'status', ''))) in ('active', 'aktif', 'ya') then 'active' end;
    -- upsert: sel kosong = nilai lama dipertahankan
    v_id := (__APP__.apd_item_save(it.id, jsonb_build_object(
      'code', v_code, 'name', coalesce(nullif(btrim(d ->> 'nama'), ''), it.name), 'type_id', v_type,
      'brand', coalesce(nullif(btrim(d ->> 'merek'), ''), it.brand), 'size', coalesce(nullif(btrim(d ->> 'ukuran'), ''), it.size),
      'uom', coalesce(nullif(btrim(d ->> 'satuan'), ''), it.uom, 'Pcs'), 'min_stock', coalesce(nullif(d ->> 'minimum', ''), it.min_stock::text),
      'is_active', case when it.id is null then null else v_status = 'active' end)) ->> 'id')::uuid;
    if it.id is null and v_status = 'inactive' then
      update __APP__.apd_items set is_active = false where id = v_id;
    end if;
    return;
  end if;

  -- ---------------------------------------------------------- ukuran karyawan
  if p_target = 'apd_sizes' then
    v_site := __APP__.apd_import_site(d ->> 'site');
    v_emp := __APP__.apd_import_employee(p_company, d ->> 'nrp', d ->> 'nama', v_site);
    if v_emp is null then
      raise exception 'Karyawan "%" tidak ditemukan (atau lebih dari satu). Isi NRP, atau Site yang benar.', coalesce(nullif(d ->> 'nama', ''), '-') using errcode = 'P0001';
    end if;
    for t in select id, code from __APP__.apd_types where size_kind <> 'none' loop
      if nullif(btrim(coalesce(d ->> t.code, '')), '') is not null then
        perform __APP__.apd_size_set(v_emp, t.id, d ->> t.code);
        v_sizes := v_sizes + 1;
      end if;
    end loop;
    if v_sizes = 0 then raise exception 'Tidak ada ukuran yang diisi.' using errcode = 'P0001'; end if;
    return;
  end if;

  -- ---------------------------------------------------------- mutasi stok (IN / OUT / RETUR / opname)
  if p_target not in ('apd_in', 'apd_out', 'apd_return', 'apd_opname') then raise exception 'Target impor tidak dikenal.' using errcode = 'P0001'; end if;
  if nullif(btrim(coalesce(d ->> 'gudang', '')), '') is not null then
    select id into v_wh from __APP__.apd_warehouses where company_code = p_company and lower(name) = lower(btrim(d ->> 'gudang'));
    if v_wh is null then raise exception 'Gudang "%" tidak ditemukan.', btrim(d ->> 'gudang') using errcode = 'P0001'; end if;
  else
    v_wh := nullif(d ->> 'gudang_default', '')::uuid;
    if v_wh is null then raise exception 'Isi kolom Gudang atau pilih gudang di langkah 1.' using errcode = 'P0001'; end if;
  end if;
  w := __APP__.apd_warehouse_ok(v_wh);
  select * into it from __APP__.apd_items where code = v_code;
  if it.id is null then raise exception 'Item code % tidak ada di Master Barang APD.', coalesce(nullif(v_code, ''), '(kosong)') using errcode = 'P0001'; end if;
  v_on := coalesce(nullif(d ->> 'tanggal', '')::date, __APP__.today_wib());
  v_note := nullif(btrim(coalesce(d ->> 'catatan', '')), '');

  if p_target = 'apd_opname' then
    v_qty := (d ->> 'stok')::integer;
    if v_qty is null or v_qty < 0 then raise exception 'Stok fisik harus 0 atau lebih.' using errcode = 'P0001'; end if;
    perform pg_advisory_xact_lock(hashtext('apd_stock:' || w.id || ':' || it.id));
    if not exists (select 1 from __APP__.apd_stock_moves where warehouse_id = w.id and item_id = it.id and voided_at is null) then
      if v_qty > 0 then
        perform __APP__.apd_move_save(jsonb_build_object('warehouse_id', w.id, 'kind', 'opening', 'item_id', it.id, 'qty', v_qty, 'moved_on', v_on,
          'note', coalesce(v_note, 'Stok awal dari impor stock opname')));
      end if;
      return;
    end if;
    v_cur := __APP__.apd_stock_qty(w.id, it.id);
    v_diff := v_qty - v_cur;
    if v_diff <> 0 then
      perform __APP__.apd_move_save(jsonb_build_object('warehouse_id', w.id, 'kind', 'adjust', 'item_id', it.id, 'qty', v_diff, 'moved_on', v_on,
        'note', left(format('Stock opname %s: fisik %s, sistem %s.%s', to_char(v_on, 'DD-MM-YYYY'), v_qty, v_cur, coalesce(' ' || v_note, '')), 500)));
    end if;
    return;
  end if;

  v_kind := case p_target when 'apd_in' then 'in' when 'apd_out' then 'out' else 'return' end;
  v_qty := nullif(d ->> 'qty', '')::integer;
  if v_kind in ('out', 'return') then
    v_site := __APP__.apd_import_site(d ->> 'site');
    v_emp := __APP__.apd_import_employee(w.company_code, d ->> 'nrp', d ->> 'karyawan', v_site);
    if v_kind = 'out' and v_emp is null and v_site is null then
      raise exception 'Karyawan "%" tidak ditemukan; isi Site tujuan agar tetap tercatat sebagai nama penerima.', coalesce(nullif(d ->> 'karyawan', ''), '-') using errcode = 'P0001';
    end if;
  end if;
  -- cegah impor ganda file yang sama: transaksi identik yang masih berlaku ditolak
  if exists (select 1 from __APP__.apd_stock_moves m
              where m.warehouse_id = w.id and m.item_id = it.id and m.kind = v_kind and m.moved_on = v_on and m.qty = v_qty and m.voided_at is null
                and coalesce(m.ref_no, '') = coalesce(nullif(btrim(d ->> 'ref'), ''), '')
                and coalesce(lower(m.recipient_name), '') = coalesce(lower(nullif(btrim(coalesce((select name from __APP__.employees where id = v_emp), d ->> 'karyawan')), '')), '')) then
    raise exception 'Transaksi yang sama sudah tercatat (impor ganda?). Batalkan yang lama di tab In / Out bila memang perlu dicatat ulang.' using errcode = 'P0001';
  end if;
  perform __APP__.apd_move_save(jsonb_build_object(
    'warehouse_id', w.id, 'kind', v_kind, 'item_id', it.id, 'qty', v_qty, 'moved_on', v_on, 'ref_no', nullif(btrim(d ->> 'ref'), ''),
    'pic', nullif(btrim(d ->> 'pic'), ''), 'dest_location_id', v_site, 'employee_id', v_emp,
    'recipient_name', case when v_emp is null then nullif(btrim(d ->> 'karyawan'), '') end, 'note', v_note, 'silent', true));
end $$;
revoke execute on function __APP__.import_row_apd(text, text, jsonb, text) from public, anon, authenticated;

-- import_commit (23) diperluas: target apd_* (hak apd_manager; ukuran juga HR lewat people_manager). Company = profil user.
create or replace function __APP__.import_commit(p_target text, p_mode text, p_filename text, p_location uuid, p_company text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_company text; el jsonb; v_ok integer := 0; v_fail integer := 0; v_errors jsonb := '[]'; v_total integer; v_job uuid;
  v_mnt boolean := p_target like 'mnt\_%';
  v_tsp boolean := p_target = 'tsp_realizations';
  v_apd boolean := p_target like 'apd\_%';
begin
  if p_target not in ('employees', 'certificates', 'mcu', 'site_permits', 'mnt_units', 'mnt_downtime', 'mnt_ps', 'mnt_backlog', 'mnt_lib', 'mnt_scrap', 'tsp_realizations',
                      'apd_items', 'apd_in', 'apd_out', 'apd_return', 'apd_opname', 'apd_sizes') then
    raise exception 'Target impor tidak dikenal.' using errcode = 'P0001';
  end if;
  if v_mnt and not __APP__.mnt_manager() then raise exception 'Hanya Service/Maintenance, HSE, atau admin yang bisa mengimpor data maintenance.' using errcode = '42501'; end if;
  if v_tsp and not __APP__.tsp_recorder() then
    raise exception 'Hanya HSE, Pengawas, atau PJO yang bisa mengimpor realisasi TSP.' using errcode = '42501';
  end if;
  if v_apd and not (__APP__.apd_manager() or (p_target = 'apd_sizes' and __APP__.people_manager())) then
    raise exception 'Hanya HSE, SCM/Gudang, atau admin yang bisa mengimpor data APD.' using errcode = '42501';
  end if;
  if not v_mnt and not v_tsp and not v_apd and not __APP__.people_manager() then raise exception 'Hanya HR, HSE, atau admin yang bisa mengimpor data.' using errcode = '42501'; end if;
  if p_mode not in ('insert', 'upsert') then raise exception 'Mode impor tidak valid.' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 1000 then raise exception 'Impor memuat 1 sampai 1000 baris.' using errcode = 'P0001'; end if;
  if p_target = 'employees' and (p_location is null or not exists (select 1 from public.locations where id = p_location)) then raise exception 'Pilih site tujuan.' using errcode = 'P0001'; end if;
  v_company := __APP__.people_company(jsonb_build_object('company_code', p_company));
  v_total := jsonb_array_length(p_rows);
  for el in select * from jsonb_array_elements(p_rows) loop
    begin
      if v_apd then
        perform __APP__.import_row_apd(p_target, p_mode, coalesce(el -> 'd', '{}'::jsonb), v_company);
      elsif p_target in ('mnt_lib', 'mnt_scrap') then
        perform __APP__.import_row_mnt_ext(p_target, p_mode, coalesce(el -> 'd', '{}'::jsonb), v_company);
      elsif v_mnt then
        perform __APP__.import_row_mnt(p_target, p_mode, coalesce(el -> 'd', '{}'::jsonb), v_company);
      elsif v_tsp then
        perform __APP__.import_row_tsp(p_mode, coalesce(el -> 'd', '{}'::jsonb), v_company);
      else
        perform __APP__.import_row(p_target, p_mode, coalesce(el -> 'd', '{}'::jsonb), p_location, v_company);
      end if;
      v_ok := v_ok + 1;
    exception when others then
      v_fail := v_fail + 1;
      if jsonb_array_length(v_errors) < 100 then
        v_errors := v_errors || jsonb_build_object('row', el -> 'n', 'message', sqlerrm);
      end if;
    end;
  end loop;
  insert into __APP__.import_jobs (target, mode, filename, location_id, total, ok_count, failed_count, errors)
  values (p_target, p_mode, left(p_filename, 200), p_location, v_total, v_ok, v_fail, v_errors) returning id into v_job;
  if v_mnt and v_ok > 0 then
    insert into __APP__.mnt_sync_state (company_code, target, row_count, filename) values (v_company, p_target, v_ok, left(p_filename, 200))
    on conflict (company_code, target) do update set synced_at = now(), row_count = excluded.row_count, filename = excluded.filename;
  end if;
  return jsonb_build_object('job_id', v_job, 'total', v_total, 'ok', v_ok, 'failed', v_fail, 'errors', v_errors);
end $$;
revoke execute on function __APP__.import_commit(text, text, text, uuid, text, jsonb) from public, anon;
