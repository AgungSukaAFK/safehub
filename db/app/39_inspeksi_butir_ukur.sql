-- =====================================================================================
-- 39: Butir checklist berukuran & berkondisi (permintaan user 2026-12-10, lanjutan 12/36).
--   B1 Jenis butir (`kind`): check (Sesuai/Tidak Sesuai/N/A, perilaku lama) | quantity (angka + satuan) |
--      condition (pilih satu kondisi) | quantity_condition (keduanya; sesuai hanya bila keduanya memenuhi syarat).
--   B2 Syarat angka = minimal dan/atau maksimal (minimal salah satu), 0 ke atas, maks. 3 desimal. Satuan dari master
--      `inspection_unit` (Master Data → Satuan).
--   B3 Pilihan kondisi = jsonb [{label, ok}] (2-10 pilihan, minimal satu `ok`).
--   B4 Hasil otomatis = kolom turunan `auto_answer` (SATU rumus: inspection_item_verdict; cermin TS itemVerdict di
--      lib/inspeksi-rules.ts). Pemeriksa boleh mengubahnya, tetapi komentar wajib saat dikirim. N/A tanpa nilai.
--   B5 Jawaban menyimpan salinan syarat (snapshot), jadi ubah template/satuan tidak mengubah inspeksi yang sudah dimulai.
--   Butir dan jawaban lama = `check`. `items` berupa teks (format lama) tetap diterima.
-- =====================================================================================

-- ---------------------------------------------------------------- B2 master satuan
alter table __APP__.master_items drop constraint if exists master_items_kind_check;
alter table __APP__.master_items add constraint master_items_kind_check
  check (kind in ('incident_category', 'risk_level', 'finding_category', 'inspection_type', 'inspection_object_kind', 'inspection_unit'));

insert into __APP__.master_items (kind, code, name, description, sort_order) values
  ('inspection_unit', 'pcs',    'pcs',    'Buah / potong', 10),
  ('inspection_unit', 'unit',   'unit',   null, 20),
  ('inspection_unit', 'set',    'set',    null, 30),
  ('inspection_unit', 'pasang', 'pasang', null, 40),
  ('inspection_unit', 'botol',  'botol',  null, 50),
  ('inspection_unit', 'rol',    'rol',    null, 60),
  ('inspection_unit', 'lembar', 'lembar', null, 70),
  ('inspection_unit', 'kg',     'kg',     'Kilogram', 80),
  ('inspection_unit', 'liter',  'liter',  null, 90),
  ('inspection_unit', 'bar',    'bar',    'Tekanan', 100),
  ('inspection_unit', 'mm',     'mm',     'Milimeter', 110),
  ('inspection_unit', 'meter',  'meter',  null, 120),
  ('inspection_unit', 'persen', '%',      'Persen', 130)
on conflict do nothing;

-- ---------------------------------------------------------------- B1-B3 kolom
-- Pilihan kondisi valid: array 2-10 objek {label (1-60 karakter, unik), ok (boolean)}, minimal satu ok.
create or replace function __APP__.inspection_options_ok(p jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p) is distinct from 'array' then false
    else (select count(*) between 2 and 10
             and coalesce(bool_and(jsonb_typeof(o) = 'object' and jsonb_typeof(o -> 'ok') is not distinct from 'boolean'
                                   and length(btrim(coalesce(o ->> 'label', ''))) between 1 and 60), false)
             and count(distinct lower(btrim(o ->> 'label'))) = count(*)
             and coalesce(bool_or(o -> 'ok' = 'true'::jsonb), false)
            from jsonb_array_elements(p) o) end;
$$;

-- Hasil otomatis; null = butir biasa atau isian belum lengkap.
create or replace function __APP__.inspection_item_verdict(p_kind text, p_min numeric, p_max numeric, p_options jsonb, p_qty numeric, p_option text)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_kind not in ('quantity', 'condition', 'quantity_condition') then null
    when p_kind <> 'condition' and p_qty is null then null
    when p_kind <> 'quantity' and p_option is null then null
    when p_kind <> 'condition' and (p_qty < coalesce(p_min, p_qty) or p_qty > coalesce(p_max, p_qty)) then 'noncompliant'
    when p_kind <> 'quantity' and not coalesce(p_options @> jsonb_build_array(jsonb_build_object('label', p_option, 'ok', true)), false) then 'noncompliant'
    else 'compliant' end;
$$;

alter table __APP__.inspection_template_items
  add column kind      text not null default 'check' check (kind in ('check', 'quantity', 'condition', 'quantity_condition')),
  add column qty_min   numeric(13, 3) check (qty_min >= 0),
  add column qty_max   numeric(13, 3) check (qty_max >= 0),
  add column unit_code text,
  add column options   jsonb,
  add constraint inspection_template_items_qty_check check (
    case when kind in ('quantity', 'quantity_condition')
         then (qty_min is not null or qty_max is not null) and unit_code is not null and (qty_min is null or qty_max is null or qty_min <= qty_max)
         else qty_min is null and qty_max is null and unit_code is null end),
  add constraint inspection_template_items_options_check check (
    case when kind in ('condition', 'quantity_condition') then __APP__.inspection_options_ok(options) else options is null end);
comment on column __APP__.inspection_template_items.kind is 'check = Sesuai/Tidak Sesuai/N/A; quantity = angka + satuan; condition = pilih kondisi; quantity_condition = keduanya.';
comment on column __APP__.inspection_template_items.unit_code is 'Satuan (master inspection_unit).';
comment on column __APP__.inspection_template_items.options is 'Pilihan kondisi: [{label, ok}]; ok = memenuhi syarat.';

alter table __APP__.inspection_answers
  add column kind         text not null default 'check' check (kind in ('check', 'quantity', 'condition', 'quantity_condition')),
  add column qty_min      numeric(13, 3),
  add column qty_max      numeric(13, 3),
  add column unit_label   text,
  add column options      jsonb,
  add column qty_value    numeric(13, 3) check (qty_value >= 0),
  add column option_value text;
alter table __APP__.inspection_answers
  add column auto_answer  text generated always as (__APP__.inspection_item_verdict(kind, qty_min, qty_max, options, qty_value, option_value)) stored;
comment on column __APP__.inspection_answers.unit_label is 'Nama satuan saat inspeksi dimulai (snapshot).';
comment on column __APP__.inspection_answers.auto_answer is 'Hasil otomatis dari syarat butir (inspection_item_verdict). answer berbeda = diubah pemeriksa (komentar wajib).';

-- Teks hasil ukur untuk uraian temuan, mis. "3 pcs (syarat minimal 5 pcs), kondisi Rusak"; null = butir biasa/kosong.
create or replace function __APP__.inspection_answer_measured(a __APP__.inspection_answers)
returns text language sql immutable set search_path = '' as $$
  select nullif(concat_ws(', ',
    case when a.qty_value is not null then
      replace(trim_scale(a.qty_value)::text, '.', ',') || ' ' || a.unit_label || ' (syarat ' || concat_ws(', ',
        'minimal ' || replace(trim_scale(a.qty_min)::text, '.', ','), 'maksimal ' || replace(trim_scale(a.qty_max)::text, '.', ',')) || ' ' || a.unit_label || ')' end,
    'kondisi ' || a.option_value), '');
$$;
revoke execute on function __APP__.inspection_options_ok(jsonb), __APP__.inspection_item_verdict(text, numeric, numeric, jsonb, numeric, text),
  __APP__.inspection_answer_measured(__APP__.inspection_answers) from public, anon, authenticated;

-- Rapikan & validasi satu butir template dari client (teks = butir biasa, format lama). p_no = nomor untuk pesan error.
create or replace function __APP__.inspection_item_parse(p jsonb, p_no integer, p_template uuid)
returns __APP__.inspection_template_items language plpgsql stable security definer set search_path = '' as $$
declare
  i __APP__.inspection_template_items;
  k text;
begin
  i.line_no := p_no;
  i.text := btrim(case jsonb_typeof(p) when 'string' then p #>> '{}' else p ->> 'text' end);
  i.kind := case jsonb_typeof(p) when 'object' then coalesce(p ->> 'kind', 'check') else 'check' end;
  if length(coalesce(i.text, '')) not between 3 and 500 then
    raise exception 'Butir %: teks 3 sampai 500 karakter.', p_no using errcode = 'P0001';
  end if;
  if i.kind not in ('check', 'quantity', 'condition', 'quantity_condition') then
    raise exception 'Butir %: jenis butir tidak dikenal.', p_no using errcode = 'P0001';
  end if;
  if i.kind in ('quantity', 'quantity_condition') then
    foreach k in array array['qty_min', 'qty_max'] loop
      if coalesce(jsonb_typeof(p -> k), 'null') not in ('null', 'number')
         or (jsonb_typeof(p -> k) = 'number' and ((p ->> k)::numeric not between 0 and 1000000000 or scale(trim_scale((p ->> k)::numeric)) > 3)) then
        raise exception 'Butir %: jumlah harus angka 0 ke atas, maksimal 3 desimal.', p_no using errcode = 'P0001';
      end if;
    end loop;
    i.qty_min := (p ->> 'qty_min')::numeric;
    i.qty_max := (p ->> 'qty_max')::numeric;
    i.unit_code := p ->> 'unit_code';
    if i.qty_min is null and i.qty_max is null then
      raise exception 'Butir %: isi jumlah minimal dan/atau maksimal.', p_no using errcode = 'P0001';
    end if;
    if i.qty_min > i.qty_max then
      raise exception 'Butir %: jumlah minimal tidak boleh melebihi maksimal.', p_no using errcode = 'P0001';
    end if;
    -- satuan yang sudah dipakai template ini boleh tetap walau kini nonaktif
    if i.unit_code is null or not (__APP__.k3_master_ok('inspection_unit', i.unit_code)
         or exists (select 1 from __APP__.inspection_template_items x where x.template_id = p_template and x.unit_code = i.unit_code)) then
      raise exception 'Butir %: pilih satuan yang aktif di Master Data.', p_no using errcode = 'P0001';
    end if;
  end if;
  if i.kind in ('condition', 'quantity_condition') then
    if not __APP__.inspection_options_ok(p -> 'options') then
      raise exception 'Butir %: isi 2 sampai 10 pilihan kondisi yang berbeda, minimal satu bertanda sesuai.', p_no using errcode = 'P0001';
    end if;
    select jsonb_agg(jsonb_build_object('label', btrim(o ->> 'label'), 'ok', o -> 'ok') order by ord) into i.options
      from jsonb_array_elements(p -> 'options') with ordinality as x(o, ord);
  end if;
  return i;
end $$;
revoke execute on function __APP__.inspection_item_parse(jsonb, integer, uuid) from public, anon, authenticated;

-- p: {type_code, name, object_kinds: [kode] (wajib >= 1), finding_category, is_active?,
--     items: [text | {text, kind, qty_min?, qty_max?, unit_code?, options?: [{label, ok}]}, ...]} (p_id null = baru)
create or replace function __APP__.inspection_template_save(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id    uuid := p_id;
  v_items jsonb := coalesce(p -> 'items', '[]');
  v_kinds text[];
  v_n     integer;
  v_rows  __APP__.inspection_template_items[];
begin
  if not (public.has_app_role('__APP__', 'admin') or (__APP__.k3_writer() and __APP__.has_function('hse'))) then
    raise exception 'Hanya HSE atau admin yang bisa mengelola template inspeksi.' using errcode = '42501';
  end if;
  if not __APP__.k3_master_ok('inspection_type', p ->> 'type_code') then
    raise exception 'Jenis inspeksi wajib dipilih.' using errcode = 'P0001';
  end if;
  if not __APP__.k3_master_ok('finding_category', coalesce(p ->> 'finding_category', 'operational_safety')) then
    raise exception 'Kategori temuan otomatis tidak valid.' using errcode = 'P0001';
  end if;
  if length(btrim(coalesce(p ->> 'name', ''))) < 3 then
    raise exception 'Nama template minimal 3 karakter.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(v_items) <> 'array' then
    raise exception 'Daftar butir tidak valid.' using errcode = 'P0001';
  end if;
  -- butir tanpa teks diabaikan
  select coalesce(jsonb_agg(e order by ord), '[]') into v_items from jsonb_array_elements(v_items) with ordinality as x(e, ord)
   where length(btrim(coalesce(case jsonb_typeof(e) when 'string' then e #>> '{}' else e ->> 'text' end, ''))) > 0;
  v_n := jsonb_array_length(v_items);
  if v_n < 1 or v_n > 100 then
    raise exception 'Template harus memuat 1 sampai 100 butir.' using errcode = 'P0001';
  end if;
  -- divalidasi sebelum butir lama dihapus (satuan nonaktif yang sudah dipakai template tetap diterima)
  select array_agg(__APP__.inspection_item_parse(e, ord::integer, p_id) order by ord) into v_rows
    from jsonb_array_elements(v_items) with ordinality as x(e, ord);
  if p ? 'object_kinds' and jsonb_typeof(p -> 'object_kinds') <> 'array' then
    raise exception 'Jenis objek tidak valid.' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(distinct k order by k), '{}') into v_kinds
    from jsonb_array_elements_text(coalesce(p -> 'object_kinds', '[]')) k;
  if cardinality(v_kinds) < 1 then
    raise exception 'Pilih minimal satu jenis objek yang diperiksa template ini.' using errcode = 'P0001';
  end if;
  if cardinality(v_kinds) > 10 then
    raise exception 'Maksimal 10 jenis objek per template.' using errcode = 'P0001';
  end if;
  -- jenis yang sudah terpasang boleh tetap walau kini nonaktif; jenis baru harus aktif
  if exists (select 1 from unnest(v_kinds) k
              where not __APP__.k3_master_ok('inspection_object_kind', k)
                and not exists (select 1 from __APP__.inspection_templates t where t.id = v_id and k = any (t.object_kinds))) then
    raise exception 'Jenis objek tidak valid atau nonaktif.' using errcode = 'P0001';
  end if;

  if v_id is null then
    insert into __APP__.inspection_templates (type_code, name, object_kinds, finding_category, is_active)
    values (p ->> 'type_code', btrim(p ->> 'name'), v_kinds,
            coalesce(p ->> 'finding_category', 'operational_safety'), coalesce((p ->> 'is_active')::boolean, true))
    returning id into v_id;
  else
    perform 1 from __APP__.inspection_templates where id = v_id for update;
    if not found then raise exception 'Template tidak ditemukan.' using errcode = 'P0001'; end if;
    perform __APP__.set_log_extra(jsonb_build_object('butir', format('%s butir', v_n)));
    update __APP__.inspection_templates
       set type_code = p ->> 'type_code', name = btrim(p ->> 'name'), object_label = null,
           object_kinds = v_kinds, finding_category = coalesce(p ->> 'finding_category', 'operational_safety'),
           is_active = coalesce((p ->> 'is_active')::boolean, true), updated_at = now()
     where id = v_id;
    perform __APP__.set_log_extra(null);
    delete from __APP__.inspection_template_items where template_id = v_id;
  end if;
  insert into __APP__.inspection_template_items (template_id, line_no, text, kind, qty_min, qty_max, unit_code, options)
  select v_id, r.line_no, r.text, r.kind, r.qty_min, r.qty_max, r.unit_code, r.options from unnest(v_rows) r;
  return jsonb_build_object('id', v_id);
end $$;

-- Mulai (pemeriksa): salin butir template + syaratnya ke jawaban
create or replace function __APP__.inspection_start(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r __APP__.inspections;
begin
  select * into r from __APP__.inspections where id = p_id for update;
  if r.id is null or not __APP__.k3_inspection_visible(p_id) then
    raise exception 'Inspeksi tidak ditemukan.' using errcode = 'P0001';
  end if;
  if not __APP__.k3_writer() or r.inspector_id <> auth.uid() then
    raise exception 'Hanya pemeriksa yang ditugaskan yang bisa memulai inspeksi.' using errcode = '42501';
  end if;
  if r.status <> 'scheduled' then
    raise exception 'Inspeksi sudah dimulai atau selesai.' using errcode = 'P0001';
  end if;
  if r.template_id is null or not exists (select 1 from __APP__.inspection_template_items where template_id = r.template_id) then
    raise exception 'Template inspeksi tidak punya butir. Hubungi HSE.' using errcode = 'P0001';
  end if;
  insert into __APP__.inspection_answers (inspection_id, line_no, item_text, kind, qty_min, qty_max, unit_label, options)
  select p_id, i.line_no, i.text, i.kind, i.qty_min, i.qty_max, coalesce(u.name, i.unit_code), i.options
    from __APP__.inspection_template_items i
    left join __APP__.master_items u on u.kind = 'inspection_unit' and u.code = i.unit_code
   where i.template_id = r.template_id order by i.line_no;
  perform __APP__.set_log_context('start', null);
  update __APP__.inspections set status = 'in_progress', started_at = now() where id = p_id;
  perform __APP__.set_log_context('', '');
  return jsonb_build_object('id', p_id);
end $$;

-- Simpan jawaban (draf di server). p: [{line_no, answer, comment, photos: [path], qty_value?, option_value?}]
create or replace function __APP__.inspection_save_answers(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r __APP__.inspections; v_n integer;
begin
  select * into r from __APP__.inspections where id = p_id for update;
  if r.id is null or not __APP__.k3_inspection_visible(p_id) then
    raise exception 'Inspeksi tidak ditemukan.' using errcode = 'P0001';
  end if;
  if not __APP__.k3_writer() or r.inspector_id <> auth.uid() then
    raise exception 'Hanya pemeriksa yang bisa mengisi checklist.' using errcode = '42501';
  end if;
  if r.status <> 'in_progress' then
    raise exception 'Checklist hanya bisa diisi saat inspeksi berjalan.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 100 then
    raise exception 'Jawaban tidak valid.' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p) e
              where coalesce(e ->> 'answer', '') not in ('', 'compliant', 'noncompliant', 'na')) then
    raise exception 'Jawaban tidak dikenal.' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p) e, jsonb_array_elements_text(coalesce(e -> 'photos', '[]')) f
              where left(f, length('inspeksi/' || p_id || '/')) <> 'inspeksi/' || p_id || '/') then
    raise exception 'Foto harus berada di folder inspeksi ini.' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p) e
              where coalesce(jsonb_typeof(e -> 'qty_value'), 'null') not in ('null', 'number')
                 or (jsonb_typeof(e -> 'qty_value') = 'number' and ((e ->> 'qty_value')::numeric not between 0 and 1000000000
                                                                   or scale(trim_scale((e ->> 'qty_value')::numeric)) > 3))) then
    raise exception 'Jumlah harus angka 0 ke atas, maksimal 3 desimal.' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p) e
               join __APP__.inspection_answers a on a.inspection_id = p_id and a.line_no = (e ->> 'line_no')::integer
              where a.kind in ('condition', 'quantity_condition') and nullif(e ->> 'option_value', '') is not null
                and not a.options @> jsonb_build_array(jsonb_build_object('label', e ->> 'option_value'))) then
    raise exception 'Pilihan kondisi tidak dikenal.' using errcode = 'P0001';
  end if;
  -- butir berukuran/berkondisi tanpa jawaban eksplisit = hasil otomatis
  update __APP__.inspection_answers a
     set answer = coalesce(nullif(e ->> 'answer', ''), __APP__.inspection_item_verdict(a.kind, a.qty_min, a.qty_max, a.options,
                    (e ->> 'qty_value')::numeric, nullif(e ->> 'option_value', ''))),
         qty_value = case when a.kind in ('quantity', 'quantity_condition') then (e ->> 'qty_value')::numeric end,
         option_value = case when a.kind in ('condition', 'quantity_condition') then nullif(e ->> 'option_value', '') end,
         comment = nullif(left(btrim(coalesce(e ->> 'comment', '')), 1000), ''),
         photos = coalesce((select array_agg(f) from jsonb_array_elements_text(coalesce(e -> 'photos', '[]')) f), '{}')
    from jsonb_array_elements(p) e
   where a.inspection_id = p_id and a.line_no = (e ->> 'line_no')::integer;
  get diagnostics v_n = row_count;
  return jsonb_build_object('saved', v_n);
end $$;

-- Kirim. p_findings: [{line_no, description, risk_level, pic_id, due_date}] untuk butir tidak sesuai
create or replace function __APP__.inspection_submit(p_id uuid, p_findings jsonb default '[]')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r        __APP__.inspections;
  t        __APP__.inspection_templates;
  f        record;
  a        __APP__.inspection_answers;
  v_new    record;
  v_notif  uuid[] := '{}';
  v_more   uuid[];
  v_codes  text[] := '{}';
  v_sum    jsonb;
  v_bad    integer;
  v_measured text;
begin
  select * into r from __APP__.inspections where id = p_id for update;
  if r.id is null or not __APP__.k3_inspection_visible(p_id) then
    raise exception 'Inspeksi tidak ditemukan.' using errcode = 'P0001';
  end if;
  if not __APP__.k3_writer() or r.inspector_id <> auth.uid() then
    raise exception 'Hanya pemeriksa yang bisa mengirim inspeksi.' using errcode = '42501';
  end if;
  if r.status <> 'in_progress' then
    raise exception 'Inspeksi tidak sedang berjalan.' using errcode = 'P0001';
  end if;
  if exists (select 1 from __APP__.inspection_answers where inspection_id = p_id and answer is null) then
    raise exception 'Masih ada butir yang belum dijawab.' using errcode = 'P0001';
  end if;
  select min(line_no) into v_bad from __APP__.inspection_answers
   where inspection_id = p_id and kind <> 'check' and answer <> 'na' and auto_answer is null;
  if v_bad is not null then
    raise exception 'Butir %: isi jumlah/kondisi yang ditemukan, atau pilih N/A.', v_bad using errcode = 'P0001';
  end if;
  select min(line_no) into v_bad from __APP__.inspection_answers
   where inspection_id = p_id and answer <> 'na' and answer <> auto_answer and comment is null;
  if v_bad is not null then
    raise exception 'Butir %: komentar wajib karena hasil otomatis diubah.', v_bad using errcode = 'P0001';
  end if;
  if jsonb_typeof(coalesce(p_findings, '[]')) <> 'array' or jsonb_array_length(coalesce(p_findings, '[]')) > 100 then
    raise exception 'Daftar temuan tidak valid.' using errcode = 'P0001';
  end if;
  if jsonb_array_length(coalesce(p_findings, '[]')) > 0
     and not __APP__.has_any_function(array['hse', 'pengawas', 'pjo']) then
    raise exception 'Hanya HSE, Pengawas, atau PJO yang bisa membuat temuan dari inspeksi.' using errcode = '42501';
  end if;
  select * into t from __APP__.inspection_templates where id = r.template_id;

  perform __APP__.set_log_context('submit', null);
  for f in select (e ->> 'line_no')::integer as line_no, nullif(btrim(e ->> 'description'), '') as descr,
                  e ->> 'risk_level' as risk, nullif(e ->> 'pic_id', '')::uuid as pic, nullif(e ->> 'due_date', '')::date as due
             from jsonb_array_elements(coalesce(p_findings, '[]')) e loop
    select * into a from __APP__.inspection_answers where inspection_id = p_id and line_no = f.line_no;
    if a.id is null or a.answer <> 'noncompliant' then
      raise exception 'Temuan hanya untuk butir yang dijawab Tidak Sesuai (butir %).', f.line_no using errcode = 'P0001';
    end if;
    if not __APP__.k3_master_ok('risk_level', f.risk) then
      raise exception 'Prioritas temuan butir % wajib dipilih.', f.line_no using errcode = 'P0001';
    end if;
    if f.pic is null or not __APP__.k3_user_ok(f.pic) then
      raise exception 'PIC temuan butir % wajib dipilih.', f.line_no using errcode = 'P0001';
    end if;
    if f.due is null or f.due < __APP__.today_wib() then
      raise exception 'Due date temuan butir % wajib diisi dan tidak boleh sebelum hari ini.', f.line_no using errcode = 'P0001';
    end if;
    v_measured := __APP__.inspection_answer_measured(a);
    select * into v_new from __APP__.k3_finding_insert(auth.uid(), r.company_code, r.location_id, r.area_id, r.object_text,
      now(), 'Ketidaksesuaian ' || r.title || ': ' || left(a.item_text, 120),
      coalesce(f.descr, 'Ketidaksesuaian pada ' || coalesce(r.object_text, r.title) || ': ' || a.item_text || coalesce('. Ditemukan ' || v_measured, '')),
      'inspection', r.code, coalesce(t.finding_category, 'operational_safety'), f.risk, f.pic, f.due);
    update __APP__.inspection_answers set finding_id = v_new.id where id = a.id;
    v_codes := v_codes || v_new.code;
    select array_agg(n) into v_more from __APP__.notify(array[f.pic], 'finding.assigned',
      'Temuan ' || v_new.code || ' ditugaskan kepada Anda', left(coalesce(f.descr, a.item_text), 200),
      '/temuan/' || v_new.id, 'pica', 'findings', v_new.id::text) n;
    v_notif := v_notif || coalesce(v_more, '{}');
  end loop;

  select jsonb_build_object(
           'compliant', count(*) filter (where answer = 'compliant'),
           'noncompliant', count(*) filter (where answer = 'noncompliant'),
           'na', count(*) filter (where answer = 'na'),
           'findings', count(*) filter (where finding_id is not null))
    into v_sum from __APP__.inspection_answers where inspection_id = p_id;
  -- k3_finding_insert mengosongkan konteks log: setel ulang tepat sebelum update induk
  perform __APP__.set_log_context('submit', null);
  perform __APP__.set_log_extra(jsonb_build_object('hasil', v_sum));
  update __APP__.inspections set status = 'submitted', submitted_at = now(), summary = v_sum where id = p_id;
  perform __APP__.set_log_extra(null);
  perform __APP__.set_log_context('', '');

  select array_agg(n) into v_more from __APP__.notify(
    array(select u from unnest(__APP__.users_with_function(array['hse'], r.company_code, r.location_id)) u
           where u is distinct from r.inspector_id),
    'inspection.submitted', 'Verifikasi inspeksi ' || r.code, r.title || ' · ' || (v_sum ->> 'noncompliant') || ' tidak sesuai',
    '/inspeksi/' || p_id, 'inspeksi', 'inspections', p_id::text) n;
  v_notif := v_notif || coalesce(v_more, '{}');
  return jsonb_build_object('id', p_id, 'summary', v_sum, 'finding_codes', to_jsonb(v_codes), 'notification_ids', v_notif);
end $$;
