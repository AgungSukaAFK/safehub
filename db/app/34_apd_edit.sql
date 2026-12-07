-- =====================================================================================
-- 34: Edit data Monitoring APD (permintaan user 2026-12-07). Keputusan user:
--   E1 Transaksi In/Out diedit LANGSUNG (bukan batal + baru), wajib alasan >= 10 karakter, nilai lama-baru di Riwayat.
--      Jenis transaksi tidak bisa diubah (batalkan + buat baru). Stok dicek terhadap TOTAL akhir per gudang + barang
--      (bukan per tanggal): edit ditolak bila membuat stok minus, KECUALI stok memang sudah minus sebelumnya dan edit
--      tidak memperburuknya (supaya data lama yang sudah minus tetap bisa dikoreksi).
--   E2 Pengajuan DISETUJUI boleh dikoreksi terbatas oleh pengelola APD tanpa approval ulang: rencana kirim, no MR, barang
--      spesifik/ukuran, catatan, qty TURUN (tidak di bawah yang sudah dikirim/diterima). Wajib alasan.
--   E3 Ukuran karyawan disimpan sekaligus (apd_sizes_save) dan riwayat awal (apd_issue_history) bisa ditambah/diubah/dihapus
--      dengan alasan; riwayat kini punya tabel log + masuk Audit Trail.
--   Perbaikan celah: jenis barang tidak bisa diganti bila barang sudah dipakai (mutasi / pengajuan), karena jatuh tempo
--   karyawan & sisa pengajuan dihitung per jenis; mr_set_at hanya berubah bila nomor MR berubah.
-- =====================================================================================

-- ---------------------------------------------------------------- E1 edit transaksi In/Out
-- p: {reason, warehouse_id?, item_id?, qty?, moved_on?, ref_no?, pic?, note?, dest_location_id?, employee_id?, recipient_name?}
-- Kunci yang tidak dikirim = nilai lama. Baris tertaut pengajuan: penerima & site tetap dari pengajuan, barang harus jenis yang sama,
-- qty tidak melebihi sisa baris (tanpa menghitung transaksi ini sendiri).
create or replace function __APP__.apd_move_update(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m __APP__.apd_stock_moves; w __APP__.apd_warehouses; it __APP__.apd_items; e __APP__.employees;
  l __APP__.apd_request_lines; r __APP__.apd_requests;
  v_reason text := btrim(coalesce(p ->> 'reason', ''));
  v_wh uuid; v_item uuid; v_qty integer; v_on date; v_ref text; v_pic text; v_note text; v_dest uuid; v_emp uuid; v_name text;
  v_left integer; s_old_before integer; s_new_before integer; s_old_after integer; s_new_after integer;
begin
  if not __APP__.apd_manager() then raise exception 'Hanya HSE, SCM/Gudang, atau admin yang bisa mengubah transaksi APD.' using errcode = '42501'; end if;
  select * into m from __APP__.apd_stock_moves where id = p_id for update;
  if m.id is null or not ('*' = any (__APP__.my_company_scope()) or m.company_code = any (__APP__.my_company_scope()))
     or (m.location_id is not null and not __APP__.k3_in_scope(m.company_code, m.location_id)) then
    raise exception 'Transaksi tidak ditemukan.' using errcode = 'P0001';
  end if;
  if m.voided_at is not null then raise exception 'Transaksi yang sudah dibatalkan tidak bisa diubah.' using errcode = 'P0001'; end if;
  if length(v_reason) < 10 then raise exception 'Alasan perubahan minimal 10 karakter.' using errcode = 'P0001'; end if;
  if p ? 'kind' and p ->> 'kind' is distinct from m.kind then
    raise exception 'Jenis transaksi tidak bisa diubah. Batalkan transaksi ini lalu catat yang baru.' using errcode = 'P0001';
  end if;

  -- gudang: tetap boleh gudang lama walau kini nonaktif; ganti gudang = harus aktif, dalam akses, perusahaan sama
  v_wh := coalesce(nullif(p ->> 'warehouse_id', '')::uuid, m.warehouse_id);
  if v_wh = m.warehouse_id then
    select * into w from __APP__.apd_warehouses where id = v_wh;
  else
    w := __APP__.apd_warehouse_ok(v_wh);
    if w.company_code <> m.company_code then raise exception 'Gudang harus milik perusahaan yang sama dengan transaksi.' using errcode = 'P0001'; end if;
  end if;

  -- barang: barang lama boleh walau nonaktif; ganti barang = harus aktif
  v_item := coalesce(nullif(p ->> 'item_id', '')::uuid, m.item_id);
  select * into it from __APP__.apd_items where id = v_item;
  if it.id is null or (v_item <> m.item_id and not it.is_active) then raise exception 'Pilih barang APD yang aktif.' using errcode = 'P0001'; end if;

  v_qty := coalesce(nullif(p ->> 'qty', '')::integer, m.qty);
  if v_qty = 0 or abs(v_qty) > 100000 or (m.kind <> 'adjust' and v_qty < 0) then raise exception 'Jumlah harus lebih dari 0.' using errcode = 'P0001'; end if;
  v_on := coalesce(nullif(p ->> 'moved_on', '')::date, m.moved_on);
  if v_on > __APP__.today_wib() then raise exception 'Tanggal tidak boleh di masa depan.' using errcode = 'P0001'; end if;
  v_ref := case when p ? 'ref_no' then nullif(left(btrim(p ->> 'ref_no'), 60), '') else m.ref_no end;
  v_pic := case when p ? 'pic' then nullif(left(btrim(p ->> 'pic'), 120), '') else m.pic end;
  v_note := case when p ? 'note' then nullif(left(btrim(p ->> 'note'), 500), '') else m.note end;
  if m.kind = 'adjust' and length(coalesce(v_note, '')) < 10 then raise exception 'Penyesuaian stok wajib beralasan minimal 10 karakter.' using errcode = 'P0001'; end if;
  if m.kind = 'opening' and exists (select 1 from __APP__.apd_stock_moves where warehouse_id = w.id and item_id = v_item and kind = 'opening' and voided_at is null and id <> m.id) then
    raise exception 'Stok awal barang ini di gudang ini sudah ada.' using errcode = 'P0001';
  end if;

  v_dest := m.dest_location_id; v_emp := m.employee_id; v_name := m.recipient_name;
  if m.request_line_id is not null then
    select * into l from __APP__.apd_request_lines where id = m.request_line_id;
    select * into r from __APP__.apd_requests where id = l.request_id;
    if it.type_id <> l.type_id then raise exception 'Barang harus sesuai jenis APD pada pengajuan %.', r.code using errcode = 'P0001'; end if;
    perform pg_advisory_xact_lock(hashtext('apd_line:' || l.id));
    if m.kind = 'in' then
      v_left := l.qty - (__APP__.apd_line_received(l.id) - m.qty);
      if v_qty > v_left then raise exception 'Jumlah melebihi sisa MR pengajuan % (maks. %).', r.code, greatest(v_left, 0) using errcode = 'P0001'; end if;
    else
      v_left := l.qty - l.legacy_supplied - (coalesce((select sum(x.qty) from __APP__.apd_stock_moves x where x.request_line_id = l.id and x.kind = 'out' and x.voided_at is null), 0)::integer - m.qty);
      if v_qty > v_left then raise exception 'Jumlah melebihi sisa pengajuan % (maks. %).', r.code, greatest(v_left, 0) using errcode = 'P0001'; end if;
      if p ? 'dest_location_id' and nullif(p ->> 'dest_location_id', '') is not null then v_dest := (p ->> 'dest_location_id')::uuid; end if;
    end if;
  elsif m.kind in ('out', 'return') then
    if p ? 'employee_id' or p ? 'recipient_name' then
      v_emp := nullif(p ->> 'employee_id', '')::uuid;
      if v_emp is not null then
        select * into e from __APP__.employees where id = v_emp;
        if e.id is null or e.company_code <> w.company_code then raise exception 'Karyawan tidak ditemukan.' using errcode = 'P0001'; end if;
        v_name := e.name;
      else
        v_name := nullif(left(btrim(coalesce(p ->> 'recipient_name', '')), 120), '');
      end if;
    end if;
    if m.kind = 'out' then
      if p ? 'dest_location_id' then v_dest := nullif(p ->> 'dest_location_id', '')::uuid; end if;
      if v_dest is null and v_emp is not null then v_dest := (select location_id from __APP__.employees where id = v_emp); end if;
      if v_name is null or length(v_name) < 2 then raise exception 'Isi penerima (karyawan atau nama).' using errcode = 'P0001'; end if;
      if v_dest is null or not exists (select 1 from public.locations where id = v_dest) then raise exception 'Pilih site tujuan.' using errcode = 'P0001'; end if;
    else
      v_dest := null;
    end if;
  end if;

  -- stok total akhir per gudang+barang (lama & baru) tidak boleh menjadi minus / lebih minus
  perform pg_advisory_xact_lock(hashtext('apd_stock:' || m.warehouse_id || ':' || m.item_id));
  if (w.id, v_item) is distinct from (m.warehouse_id, m.item_id) then perform pg_advisory_xact_lock(hashtext('apd_stock:' || w.id || ':' || v_item)); end if;
  s_old_before := __APP__.apd_stock_qty(m.warehouse_id, m.item_id);
  s_new_before := __APP__.apd_stock_qty(w.id, v_item);

  -- nilai lama/baru yang terbaca manusia (kolom id tidak berarti di Riwayat)
  perform __APP__.set_log_extra(nullif(jsonb_strip_nulls(jsonb_build_object(
    'barang', case when v_item <> m.item_id then jsonb_build_object('old', (select code || ' · ' || name from __APP__.apd_items where id = m.item_id), 'new', it.code || ' · ' || it.name) end,
    'gudang', case when w.id <> m.warehouse_id then jsonb_build_object('old', (select name from __APP__.apd_warehouses where id = m.warehouse_id), 'new', w.name) end,
    'site_tujuan', case when v_dest is distinct from m.dest_location_id then jsonb_build_object(
      'old', (select name from public.locations where id = m.dest_location_id), 'new', (select name from public.locations where id = v_dest)) end)), '{}'::jsonb));
  perform __APP__.set_log_context('correct', v_reason);
  update __APP__.apd_stock_moves
     set warehouse_id = w.id, location_id = w.location_id, item_id = v_item, qty = v_qty, moved_on = v_on, ref_no = v_ref, pic = v_pic,
         note = v_note, dest_location_id = v_dest, employee_id = v_emp, recipient_name = v_name
   where id = m.id;
  perform __APP__.set_log_context('', '');
  perform __APP__.set_log_extra(null);

  s_old_after := __APP__.apd_stock_qty(m.warehouse_id, m.item_id);
  s_new_after := __APP__.apd_stock_qty(w.id, v_item);
  if s_old_after < 0 and s_old_after < s_old_before then
    raise exception 'Perubahan membuat stok % di % minus (menjadi %).', (select code from __APP__.apd_items where id = m.item_id),
      (select name from __APP__.apd_warehouses where id = m.warehouse_id), s_old_after using errcode = 'P0001';
  end if;
  if s_new_after < 0 and s_new_after < s_new_before then
    raise exception 'Perubahan membuat stok % di % minus (menjadi %).', it.code, w.name, s_new_after using errcode = 'P0001';
  end if;
  return jsonb_build_object('id', m.id, 'stock', s_new_after);
end $$;
revoke execute on function __APP__.apd_move_update(uuid, jsonb) from public, anon;

-- ---------------------------------------------------------------- E2 koreksi pengajuan disetujui
-- p: {reason, planned_on?, mr_no?, lines?: [{id, item_id?, size?, qty?, note?}]}. Kunci yang tidak dikirim = nilai lama.
create or replace function __APP__.apd_request_amend(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r __APP__.apd_requests; l __APP__.apd_request_lines; el jsonb;
  v_reason text := btrim(coalesce(p ->> 'reason', ''));
  v_plan date; v_mr text; v_item uuid; v_size text; v_qty integer; v_note text; v_sent integer; v_recv integer; v_min integer;
  v_diff jsonb := '[]'; v_label text;
begin
  if not __APP__.apd_manager() then raise exception 'Hanya HSE, SCM/Gudang, atau admin yang bisa mengoreksi pengajuan yang sudah disetujui.' using errcode = '42501'; end if;
  select * into r from __APP__.apd_requests where id = p_id for update;
  if r.id is null or not __APP__.apd_request_visible(p_id) then raise exception 'Pengajuan tidak ditemukan.' using errcode = 'P0001'; end if;
  if r.status <> 'approved' then raise exception 'Koreksi ini hanya untuk pengajuan yang sudah disetujui. Pengajuan Draf/Dikembalikan diubah lewat Ubah.' using errcode = 'P0001'; end if;
  if length(v_reason) < 10 then raise exception 'Alasan koreksi minimal 10 karakter.' using errcode = 'P0001'; end if;

  v_plan := case when p ? 'planned_on' then nullif(p ->> 'planned_on', '')::date else r.planned_on end;
  if v_plan is null and r.source = 'app' then raise exception 'Tanggal rencana kirim wajib diisi.' using errcode = 'P0001'; end if;
  if v_plan is distinct from r.planned_on and v_plan < __APP__.today_wib() then raise exception 'Tanggal rencana kirim tidak boleh sebelum hari ini.' using errcode = 'P0001'; end if;
  v_mr := case when p ? 'mr_no' then nullif(left(btrim(p ->> 'mr_no'), 60), '') else r.mr_no end;
  if v_mr is null and r.mr_no is not null and exists (select 1 from __APP__.apd_request_lines x where x.request_id = p_id and __APP__.apd_line_received(x.id) > 0) then
    raise exception 'MR sudah ada penerimaan; nomor MR tidak bisa dikosongkan.' using errcode = 'P0001';
  end if;

  if p ? 'lines' then
    if jsonb_typeof(p -> 'lines') <> 'array' then raise exception 'Data baris tidak valid.' using errcode = 'P0001'; end if;
    for el in select * from jsonb_array_elements(p -> 'lines') loop
      select * into l from __APP__.apd_request_lines where id = nullif(el ->> 'id', '')::uuid and request_id = p_id for update;
      if l.id is null then raise exception 'Baris pengajuan tidak ditemukan.' using errcode = 'P0001'; end if;
      perform pg_advisory_xact_lock(hashtext('apd_line:' || l.id));
      v_item := case when el ? 'item_id' then nullif(el ->> 'item_id', '')::uuid else l.item_id end;
      v_size := case when el ? 'size' then nullif(left(btrim(el ->> 'size'), 20), '') else l.size end;
      v_qty := coalesce(nullif(el ->> 'qty', '')::integer, l.qty);
      v_note := case when el ? 'note' then nullif(left(btrim(el ->> 'note'), 500), '') else l.note end;
      if v_item is not null and v_item is distinct from l.item_id and not exists (select 1 from __APP__.apd_items where id = v_item and type_id = l.type_id and is_active) then
        raise exception 'Barang baris % tidak sesuai jenis APD atau nonaktif.', l.line_no using errcode = 'P0001';
      end if;
      v_sent := l.legacy_supplied + coalesce((select sum(m.qty) from __APP__.apd_stock_moves m where m.request_line_id = l.id and m.kind = 'out' and m.voided_at is null), 0)::integer;
      v_recv := __APP__.apd_line_received(l.id);
      v_min := greatest(v_sent, v_recv, 1);
      if v_qty > l.qty then raise exception 'Jumlah baris % tidak bisa dinaikkan (% → %). Buat pengajuan baru untuk tambahan.', l.line_no, l.qty, v_qty using errcode = 'P0001'; end if;
      if v_qty < v_min then
        raise exception 'Jumlah baris % minimal % (sudah dikirim %, sudah diterima gudang %).', l.line_no, v_min, v_sent, v_recv using errcode = 'P0001';
      end if;
      if (v_item, v_size, v_qty, v_note) is distinct from (l.item_id, l.size, l.qty, l.note) then
        select t.name into v_label from __APP__.apd_types t where t.id = l.type_id;
        v_diff := v_diff || to_jsonb(concat_ws(' ', 'Baris', l.line_no, v_label,
          case when v_qty <> l.qty then format('qty %s → %s', l.qty, v_qty) end,
          case when v_item is distinct from l.item_id then format('barang %s → %s',
            coalesce((select code from __APP__.apd_items where id = l.item_id), '-'), coalesce((select code from __APP__.apd_items where id = v_item), '-')) end,
          case when v_size is distinct from l.size then format('ukuran %s → %s', coalesce(l.size, '-'), coalesce(v_size, '-')) end,
          case when v_note is distinct from l.note then 'catatan diubah' end));
        update __APP__.apd_request_lines set item_id = v_item, size = v_size, qty = v_qty, note = v_note where id = l.id;
      end if;
    end loop;
  end if;

  perform __APP__.set_log_extra(case when jsonb_array_length(v_diff) > 0 then jsonb_build_object('baris', v_diff) end);
  perform __APP__.set_log_context('correct', v_reason);
  -- satu baris log: kolom yang berubah + ringkasan baris (log_extra); update tetap jalan walau hanya baris yang berubah
  update __APP__.apd_requests
     set planned_on = v_plan, mr_no = v_mr, mr_set_at = case when v_mr is distinct from r.mr_no then (case when v_mr is null then null else now() end) else mr_set_at end
   where id = p_id;
  perform __APP__.set_log_context('', '');
  perform __APP__.set_log_extra(null);
  return jsonb_build_object('id', p_id, 'lines_changed', jsonb_array_length(v_diff));
end $$;
revoke execute on function __APP__.apd_request_amend(uuid, jsonb) from public, anon;

-- No MR: mr_set_at hanya berubah bila nomor MR memang berubah (dulu disetel ulang setiap simpan).
create or replace function __APP__.apd_request_set_mr(p_id uuid, p_mr_no text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r __APP__.apd_requests; v_mr text := nullif(left(btrim(coalesce(p_mr_no, '')), 60), '');
begin
  if not __APP__.apd_manager() then raise exception 'Hanya HSE, SCM/Gudang, atau admin yang bisa melengkapi MR.' using errcode = '42501'; end if;
  select * into r from __APP__.apd_requests where id = p_id for update;
  if r.id is null or not __APP__.apd_request_visible(p_id) then raise exception 'Pengajuan tidak ditemukan.' using errcode = 'P0001'; end if;
  if r.status <> 'approved' then raise exception 'MR hanya bisa dilengkapi pada pengajuan yang sudah disetujui.' using errcode = 'P0001'; end if;
  if v_mr is null and exists (select 1 from __APP__.apd_request_lines l where l.request_id = p_id and __APP__.apd_line_received(l.id) > 0) then
    raise exception 'MR sudah ada penerimaan; nomor MR tidak bisa dikosongkan.' using errcode = 'P0001';
  end if;
  if v_mr is not distinct from r.mr_no then return jsonb_build_object('mr_no', v_mr); end if;
  perform __APP__.set_log_context('set_mr', v_mr);
  update __APP__.apd_requests set mr_no = v_mr, mr_set_at = case when v_mr is null then null else now() end where id = p_id;
  perform __APP__.set_log_context('', '');
  return jsonb_build_object('mr_no', v_mr);
end $$;
revoke execute on function __APP__.apd_request_set_mr(uuid, text) from public, anon;

-- ---------------------------------------------------------------- celah: ganti jenis barang yang sudah dipakai
create or replace function __APP__.apd_item_save(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id; v_type uuid := nullif(p ->> 'type_id', '')::uuid; v_code text := upper(btrim(coalesce(p ->> 'code', ''))); it __APP__.apd_items;
begin
  if not __APP__.apd_manager() then raise exception 'Hanya HSE, SCM/Gudang, atau admin yang bisa mengelola barang APD.' using errcode = '42501'; end if;
  if length(btrim(coalesce(p ->> 'name', ''))) < 2 then raise exception 'Nama barang wajib diisi.' using errcode = 'P0001'; end if;
  if v_id is not null then
    select * into it from __APP__.apd_items where id = v_id for update;
    if it.id is null then raise exception 'Barang tidak ditemukan.' using errcode = 'P0001'; end if;
  end if;
  -- jenis lama boleh dipertahankan walau jenisnya kini nonaktif; jenis baru harus aktif
  if v_type is null or not exists (select 1 from __APP__.apd_types where id = v_type and (is_active or v_type = it.type_id)) then
    raise exception 'Pilih jenis APD.' using errcode = 'P0001';
  end if;
  if coalesce(nullif(p ->> 'min_stock', '')::integer, 0) not between 0 and 100000 then raise exception 'Stok minimum 0 sampai 100000.' using errcode = 'P0001'; end if;
  if v_id is null then
    if v_code !~ '^[A-Z0-9][A-Z0-9-]{1,29}$' then raise exception 'Kode barang: huruf besar, angka, tanda minus (mis. SS-01-40).' using errcode = 'P0001'; end if;
    if exists (select 1 from __APP__.apd_items where code = v_code) then raise exception 'Kode barang % sudah dipakai.', v_code using errcode = 'P0001'; end if;
    insert into __APP__.apd_items (code, name, type_id, brand, size, uom, min_stock)
    values (v_code, btrim(p ->> 'name'), v_type, nullif(btrim(p ->> 'brand'), ''), nullif(btrim(p ->> 'size'), ''),
            coalesce(nullif(btrim(p ->> 'uom'), ''), 'Pcs'), coalesce(nullif(p ->> 'min_stock', '')::integer, 0))
    returning id into v_id;
  else
    if v_type <> it.type_id and (exists (select 1 from __APP__.apd_stock_moves where item_id = v_id)
                                 or exists (select 1 from __APP__.apd_request_lines where item_id = v_id)) then
      raise exception 'Jenis APD barang % tidak bisa diganti karena sudah dipakai di transaksi atau pengajuan (jatuh tempo karyawan dihitung per jenis). Buat kode barang baru.', it.code using errcode = 'P0001';
    end if;
    update __APP__.apd_items set name = btrim(p ->> 'name'), type_id = v_type, brand = nullif(btrim(p ->> 'brand'), ''),
           size = nullif(btrim(p ->> 'size'), ''), uom = coalesce(nullif(btrim(p ->> 'uom'), ''), uom),
           min_stock = coalesce(nullif(p ->> 'min_stock', '')::integer, min_stock), is_active = coalesce((p ->> 'is_active')::boolean, is_active)
     where id = v_id;
  end if;
  return jsonb_build_object('id', v_id);
end $$;
revoke execute on function __APP__.apd_item_save(uuid, jsonb) from public, anon;

-- ---------------------------------------------------------------- E3 ukuran karyawan (sekaligus)
-- p: {<type_id>: "<ukuran>" | ""}. "" = hapus ukuran jenis itu. Hanya jenis berukuran (size_kind <> none).
create or replace function __APP__.apd_sizes_save(p_employee uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare k text; v text; n integer := 0;
begin
  if not (__APP__.apd_manager() or __APP__.people_manager()) then raise exception 'Hanya HR, HSE, SCM/Gudang, atau admin yang bisa mengubah ukuran APD.' using errcode = '42501'; end if;
  if jsonb_typeof(p) <> 'object' then raise exception 'Data ukuran tidak valid.' using errcode = 'P0001'; end if;
  for k, v in select key, value #>> '{}' from jsonb_each(p) loop
    if not exists (select 1 from __APP__.apd_types where id::text = k and size_kind <> 'none') then raise exception 'Jenis APD tidak berukuran.' using errcode = 'P0001'; end if;
    if length(btrim(coalesce(v, ''))) > 20 then raise exception 'Ukuran maksimal 20 karakter.' using errcode = 'P0001'; end if;
    perform __APP__.apd_size_set(p_employee, k::uuid, v);
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'count', n);
end $$;
revoke execute on function __APP__.apd_sizes_save(uuid, jsonb) from public, anon;

-- ---------------------------------------------------------------- E3 riwayat awal: log + tambah/ubah/hapus
create table if not exists __APP__.apd_issue_history_logs (
  id bigint generated always as identity primary key,
  record_id uuid not null,
  at timestamptz not null default now(),
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null check (action ~ '^[a-z][a-z0-9_]{1,40}$'),
  changes jsonb,
  note text check (length(note) <= 2000)
);
create index if not exists apd_issue_history_logs_record_idx on __APP__.apd_issue_history_logs (record_id, at desc);
alter table __APP__.apd_issue_history_logs enable row level security;
revoke insert, update, delete on __APP__.apd_issue_history_logs from authenticated, anon;
drop policy if exists "apd_issue_history_logs: staff read" on __APP__.apd_issue_history_logs;
create policy "apd_issue_history_logs: staff read" on __APP__.apd_issue_history_logs for select to authenticated using ((select __APP__.k3_staff()));
alter table __APP__.apd_issue_history add column if not exists updated_at timestamptz not null default now();
drop trigger if exists apd_issue_history_set_updated_at on __APP__.apd_issue_history;
create trigger apd_issue_history_set_updated_at before update on __APP__.apd_issue_history for each row execute function public.set_updated_at();
-- log hanya untuk perubahan lewat RPC (app.log_action terisi); impor Populasi massal tetap tanpa log per baris
drop trigger if exists apd_issue_history_log on __APP__.apd_issue_history;
create trigger apd_issue_history_log after insert or update or delete on __APP__.apd_issue_history
  for each row when (current_setting('app.log_action', true) is not null and current_setting('app.log_action', true) <> '')
  execute function __APP__.log_changes('important', '/apd?tab=karyawan', 'Riwayat APD');

-- p: {employee_id (baru), type_id, issued_on, qty?, size?, note?, reason}. p_id null = tambah.
create or replace function __APP__.apd_issue_history_save(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  h __APP__.apd_issue_history; e __APP__.employees; v_id uuid := p_id; v_type uuid := nullif(p ->> 'type_id', '')::uuid;
  v_on date := nullif(p ->> 'issued_on', '')::date; v_qty integer := nullif(p ->> 'qty', '')::integer; v_reason text := btrim(coalesce(p ->> 'reason', ''));
begin
  if not (__APP__.apd_manager() or __APP__.people_manager()) then raise exception 'Hanya HR, HSE, SCM/Gudang, atau admin yang bisa mengubah riwayat APD.' using errcode = '42501'; end if;
  if v_id is not null then
    select * into h from __APP__.apd_issue_history where id = v_id for update;
    if h.id is null then raise exception 'Riwayat tidak ditemukan.' using errcode = 'P0001'; end if;
  end if;
  select * into e from __APP__.employees where id = coalesce(h.employee_id, nullif(p ->> 'employee_id', '')::uuid);
  if e.id is null or not __APP__.k3_in_scope(e.company_code, e.location_id) then raise exception 'Karyawan tidak ditemukan.' using errcode = 'P0001'; end if;
  if v_type is null or not exists (select 1 from __APP__.apd_types where id = v_type and is_active) then raise exception 'Pilih jenis APD.' using errcode = 'P0001'; end if;
  if v_on is null or v_on > __APP__.today_wib() then raise exception 'Tanggal terima wajib diisi dan tidak boleh di masa depan.' using errcode = 'P0001'; end if;
  if v_qty is not null and v_qty not between 1 and 100 then raise exception 'Jumlah 1 sampai 100.' using errcode = 'P0001'; end if;
  if length(v_reason) < 10 then raise exception 'Alasan minimal 10 karakter.' using errcode = 'P0001'; end if;
  if v_id is null then
    perform __APP__.set_log_context('create', v_reason);
    insert into __APP__.apd_issue_history (employee_id, type_id, issued_on, qty, size, note)
    values (e.id, v_type, v_on, v_qty, nullif(left(btrim(coalesce(p ->> 'size', '')), 20), ''), nullif(left(btrim(coalesce(p ->> 'note', '')), 500), ''))
    returning id into v_id;
  else
    perform __APP__.set_log_context('correct', v_reason);
    update __APP__.apd_issue_history set type_id = v_type, issued_on = v_on, qty = v_qty,
           size = nullif(left(btrim(coalesce(p ->> 'size', '')), 20), ''), note = nullif(left(btrim(coalesce(p ->> 'note', '')), 500), '')
     where id = v_id;
  end if;
  perform __APP__.set_log_context('', '');
  return jsonb_build_object('id', v_id);
end $$;

create or replace function __APP__.apd_issue_history_delete(p_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare h __APP__.apd_issue_history; e __APP__.employees;
begin
  if not (__APP__.apd_manager() or __APP__.people_manager()) then raise exception 'Hanya HR, HSE, SCM/Gudang, atau admin yang bisa menghapus riwayat APD.' using errcode = '42501'; end if;
  select * into h from __APP__.apd_issue_history where id = p_id for update;
  select * into e from __APP__.employees where id = h.employee_id;
  if h.id is null or not __APP__.k3_in_scope(e.company_code, e.location_id) then raise exception 'Riwayat tidak ditemukan.' using errcode = 'P0001'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'Alasan minimal 10 karakter.' using errcode = 'P0001'; end if;
  perform __APP__.set_log_context('delete', btrim(p_reason));
  delete from __APP__.apd_issue_history where id = p_id;
  perform __APP__.set_log_context('', '');
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function __APP__.apd_issue_history_save(uuid, jsonb), __APP__.apd_issue_history_delete(uuid, text) from public, anon;

-- ---------------------------------------------------------------- Audit Trail (15) + cabang apd_issue_history
create or replace function __APP__.audit_trail(
  p_entities text[] default null, p_actor uuid default null, p_action text default null,
  p_from timestamptz default null, p_to timestamptz default null, p_before timestamptz default null,
  p_limit integer default 50)
returns table (entity text, id bigint, record_id uuid, at timestamptz, actor_id uuid, action text, note text, changes jsonb)
language plpgsql stable security invoker set search_path = '' as $$
begin
  if not (public.has_app_role('__APP__', 'admin') or 'auditor' = any (__APP__.my_functions())) then
    raise exception 'Audit Trail hanya untuk admin dan Auditor.' using errcode = '42501';
  end if;
  p_from := coalesce(p_from, '-infinity'); p_to := coalesce(p_to, 'infinity');
  return query
  select u.entity, u.id, u.record_id, u.at, u.actor_id, u.action, u.note, u.changes from (
    (select 'approval_templates'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.approval_templates_logs l
      where (p_entities is null or 'approval_templates' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'areas'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.areas_logs l
      where (p_entities is null or 'areas' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'contractors'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.contractors_logs l
      where (p_entities is null or 'contractors' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'department_heads'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.department_heads_logs l
      where (p_entities is null or 'department_heads' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'findings'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.findings_logs l
      where (p_entities is null or 'findings' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'incidents'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.incidents_logs l
      where (p_entities is null or 'incidents' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'inspection_templates'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.inspection_templates_logs l
      where (p_entities is null or 'inspection_templates' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'inspections'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.inspections_logs l
      where (p_entities is null or 'inspections' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'kpi_definitions'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.kpi_definitions_logs l
      where (p_entities is null or 'kpi_definitions' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'master_items'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.master_items_logs l
      where (p_entities is null or 'master_items' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'members'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.members_logs l
      where (p_entities is null or 'members' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'observations'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.observations_logs l
      where (p_entities is null or 'observations' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'pengajuan'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.pengajuan_logs l
      where (p_entities is null or 'pengajuan' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'pica_actions'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.pica_actions_logs l
      where (p_entities is null or 'pica_actions' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'reminder_rules'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.reminder_rules_logs l
      where (p_entities is null or 'reminder_rules' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'safety_activities'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.safety_activities_logs l
      where (p_entities is null or 'safety_activities' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'tsp_evaluations'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.tsp_evaluations_logs l
      where (p_entities is null or 'tsp_evaluations' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'tsp_programs'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.tsp_programs_logs l
      where (p_entities is null or 'tsp_programs' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'tsp_realizations'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.tsp_realizations_logs l
      where (p_entities is null or 'tsp_realizations' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'work_hours'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.work_hours_logs l
      where (p_entities is null or 'work_hours' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'reports'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.reports_logs l
      where (p_entities is null or 'reports' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'employees'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.employees_logs l
      where (p_entities is null or 'employees' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'position_requirements'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.position_requirements_logs l
      where (p_entities is null or 'position_requirements' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'competencies'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.competencies_logs l
      where (p_entities is null or 'competencies' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'certificates'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.certificates_logs l
      where (p_entities is null or 'certificates' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'mcu_records'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.mcu_records_logs l
      where (p_entities is null or 'mcu_records' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'site_permits'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.site_permits_logs l
      where (p_entities is null or 'site_permits' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'trainings'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.trainings_logs l
      where (p_entities is null or 'trainings' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'contractor_permits'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.contractor_permits_logs l
      where (p_entities is null or 'contractor_permits' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'contractor_contracts'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.contractor_contracts_logs l
      where (p_entities is null or 'contractor_contracts' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'csms_assessments'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.csms_assessments_logs l
      where (p_entities is null or 'csms_assessments' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'contractor_documents'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.contractor_documents_logs l
      where (p_entities is null or 'contractor_documents' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'pjo_pja_appointments'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.pjo_pja_appointments_logs l
      where (p_entities is null or 'pjo_pja_appointments' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'controlled_documents'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.controlled_documents_logs l
      where (p_entities is null or 'controlled_documents' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'document_revisions'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.document_revisions_logs l
      where (p_entities is null or 'document_revisions' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'regulations'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.regulations_logs l
      where (p_entities is null or 'regulations' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'regulation_evaluations'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.regulation_evaluations_logs l
      where (p_entities is null or 'regulation_evaluations' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'ko_register'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.ko_register_logs l
      where (p_entities is null or 'ko_register' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'apd_types'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.apd_types_logs l
      where (p_entities is null or 'apd_types' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'apd_items'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.apd_items_logs l
      where (p_entities is null or 'apd_items' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'apd_requests'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.apd_requests_logs l
      where (p_entities is null or 'apd_requests' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'apd_stock_moves'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.apd_stock_moves_logs l
      where (p_entities is null or 'apd_stock_moves' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
    union all
    (select 'apd_issue_history'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.apd_issue_history_logs l
      where (p_entities is null or 'apd_issue_history' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
  ) u
  order by u.at desc, u.id desc
  limit least(greatest(p_limit, 1), 200) + 1;
end $$;
revoke execute on function __APP__.audit_trail(text[], uuid, text, timestamptz, timestamptz, timestamptz, integer) from public, anon;
