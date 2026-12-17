-- =====================================================================================
-- 40: IMPOR WORKBOOK "MONITORING APD" BERULANG (permintaan user 2026-12-17). Menggantikan apd_import_legacy (sekali saja) di app.
--   apd_import_workbook(p_company, p_sites, p, p_warehouse, p_opts): master barang, stok awal (SO), IN, OUT, MTR MR.
--   p      = ApdImportPayload (lib/apd-excel.ts); tiap baris membawa n = nomor baris Excel.
--   p_opts = { mode, sections[], delete_scope, reason, filename, dry_run }
--     mode: insert  = hanya baris yang belum ada | update = hanya baris yang sudah ada | upsert = keduanya
--           replace = hapus data sebelumnya untuk bagian terpilih, lalu impor
--     sections: items | opening | in | out | requests
--     delete_scope (replace): import = hanya hasil impor Excel | all = juga transaksi dari aplikasi di gudang terpilih (admin).
--       Pengajuan yang dibuat di aplikasi TIDAK PERNAH dihapus. Salinan baris terhapus masuk <tabel>_logs (action delete).
--     dry_run = true: seluruh proses dijalankan lalu dibatalkan (pratinjau = hasil impor sebenarnya).
--   Excel tidak punya ID transaksi. Pencocokan bertingkat: isi sama persis → sama kecuali nomor dokumen → import_key (identitas saat
--   terakhir diimpor, jadi baris yang dikoreksi di aplikasi tetap dikenali) → tanggal + barang + site + penerima.
--   Transaksi yang dicatat di aplikasi dan sama isinya = dianggap sudah ada (tidak dobel) dan tidak diubah.
--   Transaksi impor yang dibatalkan di aplikasi tidak dihidupkan lagi (kecuali mode replace).
-- =====================================================================================

alter table __APP__.apd_stock_moves add column if not exists import_key text check (length(import_key) <= 300);
comment on column __APP__.apd_stock_moves.import_key is 'Identitas baris Excel (barang|tanggal|site|penerima) saat terakhir diimpor; dipakai apd_import_workbook untuk mengenali baris yang sama.';
comment on table __APP__.apd_issue_history_logs is 'Riwayat perubahan riwayat awal APD karyawan (hanya perubahan lewat RPC).';

alter table __APP__.import_jobs drop constraint import_jobs_target_check;
alter table __APP__.import_jobs add constraint import_jobs_target_check check (target in (
  'employees', 'certificates', 'mcu', 'site_permits', 'mnt_units', 'mnt_downtime', 'mnt_ps', 'mnt_backlog', 'mnt_lib', 'mnt_scrap', 'tsp_realizations',
  'apd_items', 'apd_in', 'apd_out', 'apd_return', 'apd_opname', 'apd_sizes', 'apd_workbook'));
alter table __APP__.import_jobs drop constraint import_jobs_mode_check;
alter table __APP__.import_jobs add constraint import_jobs_mode_check check (mode in ('insert', 'update', 'upsert', 'replace'));

-- "label lama → baru" bila berbeda; null bila sama
create or replace function __APP__.apd_diff(p_label text, p_old text, p_new text)
returns text language sql immutable set search_path = '' as $$
  select case when p_old is distinct from p_new then p_label || ' ' || coalesce(nullif(p_old, ''), '-') || ' → ' || coalesce(nullif(p_new, ''), '-') end;
$$;
revoke execute on function __APP__.apd_diff(text, text, text) from public, anon, authenticated;

create or replace function __APP__.apd_import_workbook(p_company text, p_sites jsonb, p jsonb, p_warehouse uuid, p_opts jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c_nodate constant text := 'tanggal tidak tercatat di Excel';
  w __APP__.apd_warehouses;
  v_mode text := p_opts ->> 'mode'; v_scope text := coalesce(p_opts ->> 'delete_scope', 'import');
  v_reason text := nullif(btrim(coalesce(p_opts ->> 'reason', '')), ''); v_file text := left(coalesce(p_opts ->> 'filename', 'Excel'), 200);
  v_sec text[]; v_kinds text[]; v_del_kinds text[]; v_dry boolean := coalesce((p_opts ->> 'dry_run')::boolean, false);
  v_note text; v_bad text; v_links jsonb; v_before jsonb; v_rows jsonb := '[]'; v_cnt jsonb := '{}'; v_stock jsonb; v_job uuid;
  v_moves jsonb := '[]'; v_total integer := 0; v_ok integer := 0; v_kept integer := 0; v_n integer;
  x jsonb; y jsonb; i integer; pass integer; v_match uuid[]; v_how integer[]; v_used uuid[]; v_id uuid; v_item uuid; v_dest uuid; v_name text; v_key text;
  v_act text; v_txt text; v_lbl text; v_s text; v_emp uuid; v_qty integer; v_leg integer; v_out integer; v_rcv integer; v_line_txt text[];
  it __APP__.apd_items; m __APP__.apd_stock_moves; r __APP__.apd_requests; l __APP__.apd_request_lines;
begin
  -- ---------------------------------------------------------- hak & parameter
  if not __APP__.apd_manager() then
    raise exception 'Hanya HSE, SCM/Gudang, atau admin yang bisa mengimpor data APD.' using errcode = '42501';
  end if;
  if p_company is null or not exists (select 1 from public.companies where code = p_company and not is_group)
     or not ('*' = any (__APP__.my_company_scope()) or p_company = any (__APP__.my_company_scope())) then
    raise exception 'Perusahaan tidak valid atau di luar akses Anda.' using errcode = 'P0001';
  end if;
  w := __APP__.apd_warehouse_ok(p_warehouse);
  if w.company_code <> p_company then raise exception 'Gudang bukan milik perusahaan %.', p_company using errcode = 'P0001'; end if;
  if coalesce(v_mode, '') not in ('insert', 'update', 'upsert', 'replace') then raise exception 'Cara impor tidak valid.' using errcode = 'P0001'; end if;
  if v_scope not in ('import', 'all') then raise exception 'Cakupan hapus tidak valid.' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_opts -> 'sections') is distinct from 'array' then raise exception 'Pilih data yang diimpor.' using errcode = 'P0001'; end if;
  select coalesce(array_agg(distinct s), '{}') into v_sec from jsonb_array_elements_text(p_opts -> 'sections') s;
  if cardinality(v_sec) = 0 or not v_sec <@ array['items', 'opening', 'in', 'out', 'requests'] then raise exception 'Pilih data yang diimpor.' using errcode = 'P0001'; end if;
  foreach v_s in array array['items', 'opening', 'ins', 'outs', 'requests'] loop
    if jsonb_typeof(p -> v_s) is distinct from 'array' then raise exception 'Data impor tidak lengkap.' using errcode = 'P0001'; end if;
    if jsonb_array_length(p -> v_s) > 5000 then raise exception 'Maksimal 5000 baris per sheet.' using errcode = 'P0001'; end if;
  end loop;
  if v_mode = 'replace' then
    if v_scope = 'all' and not public.has_app_role('__APP__', 'admin') then
      raise exception 'Hanya admin yang bisa menghapus transaksi yang dicatat di aplikasi.' using errcode = '42501';
    end if;
    if not v_dry and length(coalesce(v_reason, '')) < 10 then raise exception 'Alasan mengganti data minimal 10 karakter.' using errcode = 'P0001'; end if;
  end if;
  v_kinds := array(select k from unnest(array['opening', 'in', 'out']) k where k = any (v_sec));
  v_del_kinds := v_kinds || case when v_scope = 'all' and 'opening' = any (v_sec) then array['adjust'] else '{}'::text[] end
                         || case when v_scope = 'all' and 'out' = any (v_sec) then array['return'] else '{}'::text[] end;
  v_note := left('Impor Excel ' || v_file || coalesce(': ' || v_reason, ''), 1000);

  select string_agg(distinct u.s, ', ') into v_bad from (
    select o ->> 'site' as s from jsonb_array_elements(p -> 'outs') o where 'out' = any (v_sec)
    union all select o ->> 'site' from jsonb_array_elements(p -> 'requests') o where 'requests' = any (v_sec)) u
   where not exists (select 1 from public.locations lo where lo.id::text = coalesce(p_sites ->> u.s, ''));
  if v_bad is not null then raise exception 'Pilih lokasi untuk site: %.', v_bad using errcode = 'P0001'; end if;

  perform pg_advisory_xact_lock(hashtext('apd_import_legacy'));

  -- blok ini dibatalkan seluruhnya (sub-transaksi) saat dry_run; isi variabel tetap
  begin
    select coalesce(jsonb_object_agg(q.item_id, q.qty), '{}') into v_before from (
      select mv.item_id, sum(case when mv.kind = 'out' then -mv.qty else mv.qty end) as qty
        from __APP__.apd_stock_moves mv where mv.warehouse_id = w.id and mv.voided_at is null group by mv.item_id) q;
    -- tautan nama → karyawan yang sudah dibuat (termasuk manual) dipertahankan untuk baris yang ditulis ulang
    select coalesce(jsonb_object_agg(q.k, q.e), '{}') into v_links from (
      select z.loc || '|' || __APP__.apd_norm_name(z.nm) as k, min(z.emp::text) as e from (
        select mv.dest_location_id as loc, mv.recipient_name as nm, mv.employee_id as emp from __APP__.apd_stock_moves mv
         where mv.company_code = p_company and mv.source = 'import' and mv.kind = 'out' and mv.employee_id is not null
        union all
        select rq.location_id, rq.recipient_name, rq.employee_id from __APP__.apd_requests rq
         where rq.company_code = p_company and rq.source = 'import' and rq.employee_id is not null) z
       where z.loc is not null group by 1 having count(distinct z.emp) = 1) q;

    -- ---------------------------------------------------------- hapus data sebelumnya (replace)
    if v_mode = 'replace' then
      insert into __APP__.apd_stock_moves_logs (record_id, actor_id, action, changes, note)
      select mv.id, auth.uid(), 'delete', to_jsonb(mv), v_note from __APP__.apd_stock_moves mv
       where mv.company_code = p_company and mv.kind = any (v_del_kinds) and (mv.source = 'import' or (v_scope = 'all' and mv.warehouse_id = w.id));
      alter table __APP__.apd_stock_moves disable trigger apd_stock_moves_log;
      alter table __APP__.apd_requests disable trigger apd_requests_log;
      delete from __APP__.notifications nt using __APP__.apd_stock_moves mv
       where nt.entity = 'apd_stock_moves' and nt.record_id = mv.id::text
         and mv.company_code = p_company and mv.kind = any (v_del_kinds) and (mv.source = 'import' or (v_scope = 'all' and mv.warehouse_id = w.id));
      foreach v_s in array v_kinds loop
        delete from __APP__.apd_stock_moves mv
         where mv.company_code = p_company and (mv.source = 'import' or (v_scope = 'all' and mv.warehouse_id = w.id))
           and (mv.kind = v_s or (v_scope = 'all' and ((v_s = 'opening' and mv.kind = 'adjust') or (v_s = 'out' and mv.kind = 'return'))));
        get diagnostics v_n = row_count;
        v_cnt := jsonb_set(v_cnt, array[v_s || '.deleted'], to_jsonb(v_n));
      end loop;
      if 'requests' = any (v_sec) then
        -- pengajuan lama yang sudah punya penerimaan / pengiriman dari aplikasi dipertahankan (nanti dicocokkan & diperbarui)
        select count(*) into v_kept from __APP__.apd_requests rq where rq.company_code = p_company and rq.source = 'import'
           and exists (select 1 from __APP__.apd_request_lines ln join __APP__.apd_stock_moves mv on mv.request_line_id = ln.id where ln.request_id = rq.id);
        insert into __APP__.apd_requests_logs (record_id, actor_id, action, changes, note)
        select rq.id, auth.uid(), 'delete', (to_jsonb(rq) - 'search_text') || jsonb_build_object('baris',
                 (select coalesce(jsonb_agg(to_jsonb(ln) order by ln.line_no), '[]') from __APP__.apd_request_lines ln where ln.request_id = rq.id)), v_note
          from __APP__.apd_requests rq where rq.company_code = p_company and rq.source = 'import'
           and not exists (select 1 from __APP__.apd_request_lines ln join __APP__.apd_stock_moves mv on mv.request_line_id = ln.id where ln.request_id = rq.id);
        delete from __APP__.notifications nt using __APP__.apd_requests rq
         where nt.entity = 'apd_requests' and nt.record_id = rq.id::text and rq.company_code = p_company and rq.source = 'import'
           and not exists (select 1 from __APP__.apd_request_lines ln join __APP__.apd_stock_moves mv on mv.request_line_id = ln.id where ln.request_id = rq.id);
        delete from __APP__.apd_requests rq where rq.company_code = p_company and rq.source = 'import'
           and not exists (select 1 from __APP__.apd_request_lines ln join __APP__.apd_stock_moves mv on mv.request_line_id = ln.id where ln.request_id = rq.id);
        get diagnostics v_n = row_count;
        v_cnt := jsonb_set(v_cnt, '{requests.deleted}', to_jsonb(v_n));
      end if;
      alter table __APP__.apd_stock_moves enable trigger apd_stock_moves_log;
      alter table __APP__.apd_requests enable trigger apd_requests_log;
    end if;

    -- ---------------------------------------------------------- master barang (kolom Excel: nama & merek; jenis/ukuran/UOM hanya saat dibuat)
    if 'items' = any (v_sec) then
      for x in select * from jsonb_array_elements(p -> 'items') loop
        select * into it from __APP__.apd_items where code = x ->> 'code';
        v_txt := null;
        if it.id is null then
          if v_mode = 'update' then v_act := 'skipped';
          else
            select id into v_id from __APP__.apd_types where code = x ->> 'type';
            if v_id is null then raise exception 'Jenis APD tidak dikenal: %.', x ->> 'type' using errcode = 'P0001'; end if;
            perform __APP__.set_log_context('update', v_note);      -- 'update' = masuk riwayat, tanpa satu CCTV per baris
            insert into __APP__.apd_items (code, name, type_id, brand, size, uom)
            values (x ->> 'code', left(x ->> 'name', 120), v_id, left(x ->> 'brand', 60), left(x ->> 'size', 20), coalesce(x ->> 'uom', 'Pcs'));
            v_act := 'new';
          end if;
        else
          v_txt := nullif(concat_ws('; ', __APP__.apd_diff('nama', it.name, left(x ->> 'name', 120)),
                                          __APP__.apd_diff('merek', it.brand, coalesce(left(x ->> 'brand', 60), it.brand)),
                                          case when v_mode = 'replace' and not it.is_active then 'diaktifkan' end), '');
          v_act := case when v_txt is null then 'same' when v_mode = 'insert' then 'exists' else 'updated' end;
          if v_act = 'updated' then
            perform __APP__.set_log_context('update', v_note);
            update __APP__.apd_items set name = left(x ->> 'name', 120), brand = coalesce(left(x ->> 'brand', 60), brand),
                   is_active = is_active or v_mode = 'replace' where id = it.id;
          end if;
        end if;
        v_cnt := jsonb_set(v_cnt, array['items.' || v_act], to_jsonb(coalesce((v_cnt ->> ('items.' || v_act))::integer, 0) + 1));
        if v_act <> 'same' then
          v_rows := v_rows || jsonb_build_object('s', 'items', 'n', x -> 'n', 'a', v_act, 't', (x ->> 'code') || ' · ' || (x ->> 'name'), 'd', v_txt);
        end if;
      end loop;
      for it in select * from __APP__.apd_items where is_active and code not in (select o ->> 'code' from jsonb_array_elements(p -> 'items') o) order by code loop
        if v_mode = 'replace' then
          perform __APP__.set_log_context('update', v_note);
          update __APP__.apd_items set is_active = false where id = it.id;
        end if;
        v_act := case v_mode when 'replace' then 'deactivated' else 'missing' end;
        v_cnt := jsonb_set(v_cnt, array['items.' || v_act], to_jsonb(coalesce((v_cnt ->> ('items.' || v_act))::integer, 0) + 1));
        v_rows := v_rows || jsonb_build_object('s', 'items', 'n', null, 'a', v_act, 't', it.code || ' · ' || it.name, 'd', null);
      end loop;
    end if;
    if v_mode <> 'update' then
      select string_agg(distinct u.c, ', ') into v_bad from (
        select o ->> 'code' as c from jsonb_array_elements(p -> 'opening') o where 'opening' = any (v_sec)
        union all select o ->> 'code' from jsonb_array_elements(p -> 'ins') o where 'in' = any (v_sec)
        union all select o ->> 'code' from jsonb_array_elements(p -> 'outs') o where 'out' = any (v_sec)
        union all select ln ->> 'code' from jsonb_array_elements(p -> 'requests') o, jsonb_array_elements(o -> 'lines') ln where 'requests' = any (v_sec)) u
       where not exists (select 1 from __APP__.apd_items ai where ai.code = u.c);
      if v_bad is not null then raise exception 'Kode barang belum ada di aplikasi: %. Centang juga Master barang.', v_bad using errcode = 'P0001'; end if;
    end if;

    -- ---------------------------------------------------------- mutasi: samakan bentuk → cocokkan (pass di luar, baris di dalam) → tulis
    select coalesce(jsonb_agg(u.v order by u.g, u.ord), '[]') into v_moves from (
      select 1 as g, ord, o || jsonb_build_object('kind', 'opening', 'date', p ->> 'opening_date', 'ref', 'SO Excel', 'note', 'Stok awal (kolom SO sheet Update Stock)') as v
        from jsonb_array_elements(p -> 'opening') with ordinality t(o, ord) where 'opening' = any (v_sec)
      union all select 2, ord, o || '{"kind":"in"}' from jsonb_array_elements(p -> 'ins') with ordinality t(o, ord) where 'in' = any (v_sec)
      union all select 3, ord, o || jsonb_build_object('kind', 'out', 'ref', o -> 'bast') from jsonb_array_elements(p -> 'outs') with ordinality t(o, ord) where 'out' = any (v_sec)) u;
    v_n := jsonb_array_length(v_moves);
    v_match := array_fill(null::uuid, array[greatest(v_n, 1)]); v_how := array_fill(null::integer, array[greatest(v_n, 1)]); v_used := '{}';
    for pass in 1..8 loop
      for i in 1..v_n loop
        if v_match[i] is not null then continue; end if;
        x := v_moves -> (i - 1);
        select id into v_item from __APP__.apd_items where code = x ->> 'code';
        if v_item is null then continue; end if;
        v_dest := case when x ->> 'kind' = 'out' then (p_sites ->> (x ->> 'site'))::uuid end;
        v_name := __APP__.apd_norm_name(left(x ->> 'name', 120)); v_qty := (x ->> 'qty')::integer;
        v_key := left(concat_ws('|', x ->> 'code', x ->> 'date', coalesce(x ->> 'site', ''), v_name), 300);
        select mv.id into v_id from __APP__.apd_stock_moves mv left join __APP__.employees e on e.id = mv.employee_id
         where mv.company_code = p_company and mv.item_id = v_item and mv.kind = x ->> 'kind' and not mv.id = any (v_used)
           and (mv.source = 'import' or (mv.warehouse_id = w.id and pass in (1, 2, 7)))
           and (mv.voided_at is null) = (pass < 8)
           and case when pass = 3 then mv.import_key = v_key
                    when mv.kind = 'opening' then pass in (1, 2, 7) or pass = 8
                    else (mv.kind <> 'out' or (mv.dest_location_id = v_dest and v_name in (__APP__.apd_norm_name(mv.recipient_name), __APP__.apd_norm_name(e.name))))
                     and case pass
                           when 1 then mv.moved_on = (x ->> 'date')::date and mv.qty = v_qty and coalesce(mv.ref_no, '') = coalesce(left(x ->> 'ref', 60), '')
                           when 2 then mv.moved_on = (x ->> 'date')::date and mv.qty = v_qty
                           when 4 then mv.moved_on = (x ->> 'date')::date and mv.ref_no = left(x ->> 'ref', 60)
                           when 5 then mv.moved_on = (x ->> 'date')::date
                           when 6 then mv.qty = v_qty and mv.note like '%' || c_nodate || '%'          -- tanggal dulu kosong, kini terisi / diturunkan ulang
                           when 8 then (mv.moved_on = (x ->> 'date')::date and mv.qty = v_qty) or mv.import_key = v_key
                           else false end end
         order by (mv.source = 'import') desc, mv.created_at, mv.id limit 1;
        if v_id is not null then v_match[i] := v_id; v_how[i] := pass; v_used := v_used || v_id; end if;
      end loop;
    end loop;

    for i in 1..v_n loop
      x := v_moves -> (i - 1); v_s := x ->> 'kind'; v_txt := null; v_total := v_total + 1;
      v_lbl := concat_ws(' · ', to_char((x ->> 'date')::date, 'DD-MM-YYYY'), x ->> 'code', (x ->> 'qty') || ' unit', x ->> 'site', x ->> 'name');
      if v_match[i] is null then
        v_act := case v_mode when 'update' then 'skipped' else 'new' end;                       -- ditulis di bawah (log per baris dimatikan)
      else
        select * into m from __APP__.apd_stock_moves where id = v_match[i];
        if v_how[i] = 8 then v_act := 'voided';
        elsif m.source = 'app' then
          v_act := 'app'; v_txt := __APP__.apd_diff('jumlah', m.qty::text, x ->> 'qty');
        else
          v_dest := case when v_s = 'out' then (p_sites ->> (x ->> 'site'))::uuid end;
          -- sel Excel kosong tidak menghapus isian yang sudah ada
          v_txt := nullif(concat_ws('; ',
            __APP__.apd_diff('tanggal', to_char(m.moved_on, 'DD-MM-YYYY'), case when v_s = 'opening' then to_char(m.moved_on, 'DD-MM-YYYY') else to_char((x ->> 'date')::date, 'DD-MM-YYYY') end),
            __APP__.apd_diff('jumlah', m.qty::text, x ->> 'qty'),
            case when v_s <> 'opening' then __APP__.apd_diff(case v_s when 'in' then 'No PR/MR' else 'No BAST' end, m.ref_no, coalesce(left(x ->> 'ref', 60), m.ref_no)) end,
            case when v_s <> 'opening' then __APP__.apd_diff('PIC', m.pic, coalesce(left(x ->> 'pic', 120), m.pic)) end,
            case when v_s <> 'opening' then __APP__.apd_diff('catatan', m.note, case when m.note = c_nodate then left(x ->> 'note', 500) else coalesce(left(x ->> 'note', 500), m.note) end) end,
            case when v_s = 'out' and m.dest_location_id is distinct from v_dest then 'site tujuan → ' || (x ->> 'site') end,
            case when v_s = 'out' and __APP__.apd_norm_name(x ->> 'name') not in (__APP__.apd_norm_name(m.recipient_name), coalesce((select __APP__.apd_norm_name(e.name) from __APP__.employees e where e.id = m.employee_id), ''))
                 then __APP__.apd_diff('penerima', m.recipient_name, x ->> 'name') end), '');
          v_act := case when v_txt is null then 'same' when v_mode = 'insert' then 'exists' else 'updated' end;
          if v_act = 'updated' then
            perform __APP__.set_log_context('update', v_note);
            update __APP__.apd_stock_moves set qty = (x ->> 'qty')::integer,
                   moved_on = case when v_s = 'opening' then moved_on else (x ->> 'date')::date end,
                   ref_no = case when v_s = 'opening' then ref_no else coalesce(left(x ->> 'ref', 60), ref_no) end,
                   pic = coalesce(left(x ->> 'pic', 120), pic),
                   note = case when v_s = 'opening' then note when note = c_nodate then left(x ->> 'note', 500) else coalesce(left(x ->> 'note', 500), note) end,
                   dest_location_id = case when v_s = 'out' then v_dest else dest_location_id end,
                   recipient_name = case when v_s = 'out' and v_txt like '%penerima %' then left(x ->> 'name', 120) else recipient_name end,
                   employee_id = case when v_s = 'out' and (v_txt like '%penerima %' or v_txt like '%site tujuan →%') then null else employee_id end
             where id = m.id;
          end if;
        end if;
      end if;
      if v_act not in ('skipped', 'voided') then v_ok := v_ok + 1; end if;
      v_cnt := jsonb_set(v_cnt, array[v_s || '.' || v_act], to_jsonb(coalesce((v_cnt ->> (v_s || '.' || v_act))::integer, 0) + 1));
      if v_act <> 'same' and (v_act <> 'app' or v_txt is not null) then
        v_rows := v_rows || jsonb_build_object('s', v_s, 'n', x -> 'n', 'a', v_act, 't', v_lbl, 'd', v_txt);
      end if;
    end loop;

    -- baris hasil impor yang sudah tidak ada di Excel (hanya dilaporkan)
    for m in select mv.* from __APP__.apd_stock_moves mv
              where mv.company_code = p_company and mv.source = 'import' and mv.voided_at is null and mv.kind = any (v_kinds) and not mv.id = any (v_used)
              order by mv.kind, mv.moved_on loop
      v_cnt := jsonb_set(v_cnt, array[m.kind || '.missing'], to_jsonb(coalesce((v_cnt ->> (m.kind || '.missing'))::integer, 0) + 1));
      v_rows := v_rows || jsonb_build_object('s', m.kind, 'n', null, 'a', 'missing', 'd', null, 't',
        concat_ws(' · ', to_char(m.moved_on, 'DD-MM-YYYY'), (select code from __APP__.apd_items where id = m.item_id), m.qty || ' unit', m.recipient_name));
    end loop;

    alter table __APP__.apd_stock_moves disable trigger apd_stock_moves_log;
    for i in 1..v_n loop
      x := v_moves -> (i - 1); v_s := x ->> 'kind';
      v_name := __APP__.apd_norm_name(left(x ->> 'name', 120));
      v_key := left(concat_ws('|', x ->> 'code', x ->> 'date', coalesce(x ->> 'site', ''), v_name), 300);
      if v_match[i] is not null then
        update __APP__.apd_stock_moves set import_key = v_key where id = v_match[i] and source = 'import' and import_key is distinct from v_key;
      elsif v_mode <> 'update' then
        v_dest := case when v_s = 'out' then (p_sites ->> (x ->> 'site'))::uuid end;
        insert into __APP__.apd_stock_moves (company_code, warehouse_id, location_id, kind, item_id, qty, moved_on, ref_no, pic, dest_location_id, recipient_name, employee_id, note, source, import_key)
        select p_company, w.id, w.location_id, v_s, ai.id, (x ->> 'qty')::integer, (x ->> 'date')::date, left(x ->> 'ref', 60), left(x ->> 'pic', 120), v_dest,
               case when v_s = 'out' then left(x ->> 'name', 120) end, case when v_s = 'out' then (v_links ->> (v_dest || '|' || v_name))::uuid end,
               left(x ->> 'note', 500), 'import', v_key
          from __APP__.apd_items ai where ai.code = x ->> 'code';
      end if;
    end loop;
    alter table __APP__.apd_stock_moves enable trigger apd_stock_moves_log;

    -- ---------------------------------------------------------- MTR MR → pengajuan data lama (kunci: site + nama + nomor MR)
    if 'requests' = any (v_sec) then
      v_n := jsonb_array_length(p -> 'requests');
      v_match := array_fill(null::uuid, array[greatest(v_n, 1)]); v_how := array_fill(null::integer, array[greatest(v_n, 1)]); v_used := '{}';
      for pass in 1..4 loop
        for i in 1..v_n loop
          if v_match[i] is not null then continue; end if;
          x := p -> 'requests' -> (i - 1);
          v_name := __APP__.apd_norm_name(left(x ->> 'name', 120)); v_dest := (p_sites ->> (x ->> 'site'))::uuid;
          select rq.id into v_id from __APP__.apd_requests rq left join __APP__.employees e on e.id = rq.employee_id
           where rq.company_code = p_company and rq.location_id = v_dest and not rq.id = any (v_used)
             and v_name in (__APP__.apd_norm_name(rq.recipient_name), __APP__.apd_norm_name(e.name))
             and (rq.source = 'import' or (pass = 1 and rq.status = 'approved'))
             and (rq.status = 'cancelled') = (pass = 4)
             and case pass when 1 then rq.mr_no = left(x ->> 'mr', 60)
                           when 2 then rq.mr_no is null and x ->> 'mr' is null
                           when 3 then (rq.mr_no is null or x ->> 'mr' is null)                 -- nomor MR baru dilengkapi di salah satu sisi
                                and exists (select 1 from __APP__.apd_request_lines ln join __APP__.apd_items ai on ai.id = ln.item_id
                                             where ln.request_id = rq.id and ai.code in (select o ->> 'code' from jsonb_array_elements(x -> 'lines') o))
                           else rq.mr_no is not distinct from left(x ->> 'mr', 60) end
           order by (rq.source = 'import') desc, rq.created_at, rq.id limit 1;
          if v_id is not null then v_match[i] := v_id; v_how[i] := pass; v_used := v_used || v_id; end if;
        end loop;
      end loop;

      for i in 1..v_n loop
        x := p -> 'requests' -> (i - 1); v_txt := null; v_total := v_total + 1;
        v_dest := (p_sites ->> (x ->> 'site'))::uuid; v_name := __APP__.apd_norm_name(left(x ->> 'name', 120));
        v_lbl := concat_ws(' · ', x ->> 'site', x ->> 'name', x ->> 'mr', jsonb_array_length(x -> 'lines') || ' barang');
        if v_match[i] is null and v_mode = 'update' then v_act := 'skipped';
        elsif v_match[i] is null then
          v_act := 'new';
          v_emp := (v_links ->> (v_dest || '|' || v_name))::uuid;
          alter table __APP__.apd_requests disable trigger apd_requests_log;
          insert into __APP__.apd_requests (company_code, location_id, code, recipient_name, employee_id, job_title, reason, mr_no, requested_on, status, source, explanation)
          values (p_company, v_dest, __APP__.next_doc_number('APD', p_company, 'year'), left(x ->> 'name', 120), v_emp,
                  (select left(e.job_title, 80) from __APP__.employees e where e.id = v_emp), 'periodic', left(x ->> 'mr', 60), nullif(x ->> 'date', '')::date, 'approved', 'import',
                  left('Data lama sheet MTR MR (baris ' || (select string_agg(q, ', ') from jsonb_array_elements_text(x -> 'rows') q) || ')', 2000))
          returning id into v_id;
          insert into __APP__.apd_request_lines (request_id, line_no, type_id, item_id, size, qty, legacy_supplied, note)
          select v_id, q.ord, ai.type_id, ai.id, ai.size, (q.v ->> 'qty')::integer, (q.v ->> 'supplied')::integer, left(q.v ->> 'note', 500)
            from jsonb_array_elements(x -> 'lines') with ordinality as q(v, ord) join __APP__.apd_items ai on ai.code = q.v ->> 'code';
          alter table __APP__.apd_requests enable trigger apd_requests_log;
        else
          select * into r from __APP__.apd_requests where id = v_match[i];
          if v_how[i] = 4 then v_act := 'voided';
          elsif r.source = 'app' then v_act := 'app';
          else
            v_line_txt := '{}';
            for y in select * from jsonb_array_elements(x -> 'lines') loop
              select id into v_item from __APP__.apd_items where code = y ->> 'code';
              if v_item is null then continue; end if;
              select * into l from __APP__.apd_request_lines where request_id = r.id and item_id = v_item order by line_no limit 1;
              if l.id is null then
                v_line_txt := v_line_txt || format('%s ditambahkan (%s)', y ->> 'code', y ->> 'qty');
                if v_mode <> 'insert' then
                  insert into __APP__.apd_request_lines (request_id, line_no, type_id, item_id, size, qty, legacy_supplied, note)
                  select r.id, (select coalesce(max(ln.line_no), 0) + 1 from __APP__.apd_request_lines ln where ln.request_id = r.id), ai.type_id, ai.id, ai.size,
                         (y ->> 'qty')::integer, (y ->> 'supplied')::integer, left(y ->> 'note', 500) from __APP__.apd_items ai where ai.id = v_item;
                end if;
                continue;
              end if;
              -- QTY SUPPLY Excel = total terkirim; bagian yang sudah tercatat sebagai OUT tertaut tidak dihitung dua kali
              select coalesce(sum(mv.qty) filter (where mv.kind = 'out'), 0), coalesce(sum(mv.qty) filter (where mv.kind = 'in'), 0) into v_out, v_rcv
                from __APP__.apd_stock_moves mv where mv.request_line_id = l.id and mv.voided_at is null;
              v_leg := greatest((y ->> 'supplied')::integer - v_out, 0);
              v_qty := greatest((y ->> 'qty')::integer, v_out + v_leg, v_rcv);
              if (l.qty, l.legacy_supplied, l.note) is distinct from (v_qty, v_leg, coalesce(left(y ->> 'note', 500), l.note)) then
                v_line_txt := v_line_txt || ((y ->> 'code') || ': ' || concat_ws(', ', __APP__.apd_diff('jumlah', l.qty::text, v_qty::text),
                  __APP__.apd_diff('terkirim', (l.legacy_supplied + v_out)::text, (v_leg + v_out)::text), __APP__.apd_diff('catatan', l.note, coalesce(left(y ->> 'note', 500), l.note))));
                if v_mode <> 'insert' then
                  update __APP__.apd_request_lines set qty = v_qty, legacy_supplied = v_leg, note = coalesce(left(y ->> 'note', 500), note) where id = l.id;
                end if;
              end if;
            end loop;
            v_txt := nullif(concat_ws('; ', __APP__.apd_diff('No MR', r.mr_no, coalesce(left(x ->> 'mr', 60), r.mr_no)),
              __APP__.apd_diff('tanggal MR', to_char(r.requested_on, 'DD-MM-YYYY'), to_char(coalesce(nullif(x ->> 'date', '')::date, r.requested_on), 'DD-MM-YYYY')),
              nullif(array_to_string(v_line_txt, '; '), '')), '');
            v_act := case when v_txt is null then 'same' when v_mode = 'insert' then 'exists' else 'updated' end;
            if v_act = 'updated' then
              perform __APP__.set_log_context('update', v_note);
              if cardinality(v_line_txt) > 0 then
                perform __APP__.set_log_extra(jsonb_build_object('baris', jsonb_build_object('old', null, 'new', array_to_string(v_line_txt, '; '))));
              end if;
              update __APP__.apd_requests set mr_no = coalesce(left(x ->> 'mr', 60), mr_no), requested_on = coalesce(nullif(x ->> 'date', '')::date, requested_on) where id = r.id;
              perform __APP__.set_log_extra(null);
            end if;
          end if;
          v_lbl := r.code || ' · ' || v_lbl;
        end if;
        if v_act not in ('skipped', 'voided') then v_ok := v_ok + 1; end if;
        v_cnt := jsonb_set(v_cnt, array['requests.' || v_act], to_jsonb(coalesce((v_cnt ->> ('requests.' || v_act))::integer, 0) + 1));
        if v_act not in ('same', 'app') then
          v_rows := v_rows || jsonb_build_object('s', 'requests', 'n', x -> 'rows' -> 0, 'a', v_act, 't', v_lbl, 'd', v_txt);
        end if;
      end loop;
      for r in select rq.* from __APP__.apd_requests rq
                where rq.company_code = p_company and rq.source = 'import' and rq.status <> 'cancelled' and not rq.id = any (v_used)
                  and not exists (select 1 from jsonb_array_elements(p -> 'requests') o
                                   where (p_sites ->> (o ->> 'site'))::uuid = rq.location_id and rq.mr_no is not distinct from left(o ->> 'mr', 60)
                                     and __APP__.apd_norm_name(left(o ->> 'name', 120)) = __APP__.apd_norm_name(rq.recipient_name))
                order by rq.code loop
        v_cnt := jsonb_set(v_cnt, '{requests.missing}', to_jsonb(coalesce((v_cnt ->> 'requests.missing')::integer, 0) + 1));
        v_rows := v_rows || jsonb_build_object('s', 'requests', 'n', null, 'a', 'missing', 't', concat_ws(' · ', r.code, r.recipient_name, r.mr_no), 'd', null);
      end loop;
    end if;
    perform __APP__.set_log_context('', '');

    -- tautkan sisa nama → karyawan (nama + site cocok tepat satu); bagian dari impor, jadi tanpa log per baris
    alter table __APP__.apd_stock_moves disable trigger apd_stock_moves_log;
    alter table __APP__.apd_requests disable trigger apd_requests_log;
    perform __APP__.apd_autolink(p_company);
    alter table __APP__.apd_stock_moves enable trigger apd_stock_moves_log;
    alter table __APP__.apd_requests enable trigger apd_requests_log;

    -- ---------------------------------------------------------- stok gudang: sebelum → sesudah vs Excel (SO + IN − OUT, selalu dari seluruh isi file)
    with ex as (
      select u.c, sum(u.q) as qty from (
        select o ->> 'code' as c, (o ->> 'qty')::integer as q from jsonb_array_elements(p -> 'opening') o
        union all select o ->> 'code', (o ->> 'qty')::integer from jsonb_array_elements(p -> 'ins') o
        union all select o ->> 'code', -(o ->> 'qty')::integer from jsonb_array_elements(p -> 'outs') o) u group by u.c),
    af as (
      select mv.item_id, sum(case when mv.kind = 'out' then -mv.qty else mv.qty end) as qty
        from __APP__.apd_stock_moves mv where mv.warehouse_id = w.id and mv.voided_at is null group by mv.item_id),
    s as (
      select ai.code, ai.name, coalesce((v_before ->> ai.id::text)::integer, 0) as before, coalesce(af.qty, 0)::integer as after, coalesce(ex.qty, 0)::integer as excel
        from __APP__.apd_items ai left join af on af.item_id = ai.id left join ex on ex.c = ai.code)
    select coalesce(jsonb_agg(to_jsonb(s) order by s.code), '[]') into v_stock from s where s.before <> 0 or s.after <> 0 or s.excel <> 0;

    if v_dry then raise exception 'pratinjau' using errcode = 'ZDRY1'; end if;
  exception when sqlstate 'ZDRY1' then null;
  end;

  if not v_dry then
    if 'items' = any (v_sec) then v_total := v_total + jsonb_array_length(p -> 'items'); v_ok := v_ok + jsonb_array_length(p -> 'items') - coalesce((v_cnt ->> 'items.skipped')::integer, 0); end if;
    insert into __APP__.import_jobs (target, mode, filename, total, ok_count, failed_count) values ('apd_workbook', v_mode, v_file, v_total, v_ok, v_total - v_ok) returning id into v_job;
  end if;
  return jsonb_build_object('counts', v_cnt, 'rows', v_rows, 'stock', v_stock, 'kept_requests', v_kept, 'job_id', v_job);
end $$;
revoke execute on function __APP__.apd_import_workbook(text, jsonb, jsonb, uuid, jsonb) from public, anon;
