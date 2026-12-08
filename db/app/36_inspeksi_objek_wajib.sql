-- =====================================================================================
-- 36: Objek inspeksi WAJIB (permintaan user 2026-12-08, lanjutan 35).
--   Template inspeksi wajib memilih >= 1 jenis objek; label objek teks (object_label) tidak dipakai lagi
--   (kolom dibiarkan, dikosongkan saat template disimpan). Jadwal SELALU memilih unit dari Master Data → Objek
--   Inspeksi; template lama tanpa jenis objek tidak bisa dijadwalkan sampai HSE/admin mengisinya.
--   Inspeksi lama (object_text bebas, tanpa object_id) tetap apa adanya.
-- =====================================================================================

comment on column __APP__.inspection_templates.object_kinds is 'Jenis objek (master inspection_object_kind) yang diperiksa template ini. Wajib >= 1 sejak 36: jadwal selalu memilih unit.';
comment on column __APP__.inspection_templates.object_label is 'Tidak dipakai sejak 36 (dikosongkan saat template disimpan). Label isian objek sudah diganti pilihan unit.';

-- p: {type_code, name, object_kinds: [kode] (wajib >= 1), finding_category, is_active?, items: [text, ...]} (p_id null = baru)
create or replace function __APP__.inspection_template_save(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id    uuid := p_id;
  v_items jsonb := coalesce(p -> 'items', '[]');
  v_kinds text[];
  v_n     integer;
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
  select count(*) into v_n from jsonb_array_elements_text(v_items) e where length(btrim(e)) > 0;
  if v_n < 1 or v_n > 100 then
    raise exception 'Template harus memuat 1 sampai 100 butir.' using errcode = 'P0001';
  end if;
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
  insert into __APP__.inspection_template_items (template_id, line_no, text)
  select v_id, row_number() over (order by ord)::integer, left(btrim(e), 500)
    from jsonb_array_elements_text(v_items) with ordinality as x(e, ord)
   where length(btrim(e)) > 0;
  return jsonb_build_object('id', v_id);
end $$;

-- Jadwal. p: {template_id, location_id, planned_at, inspector_id, company_code?, object_ids: [uuid] (1-100 unit, satu inspeksi per unit)}
-- Hasil: {id, code (inspeksi pertama), ids, codes, count, notification_ids}
create or replace function __APP__.inspection_schedule(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid      uuid := auth.uid();
  t          __APP__.inspection_templates;
  o          __APP__.inspection_objects;
  v_company  text;
  v_location uuid := nullif(p ->> 'location_id', '')::uuid;
  v_planned  timestamptz := nullif(p ->> 'planned_at', '')::timestamptz;
  v_insp     uuid := nullif(p ->> 'inspector_id', '')::uuid;
  v_objects  uuid[];
  v_id       uuid;
  v_code     text;
  v_ids      uuid[] := '{}';
  v_codes    text[] := '{}';
  v_notif    uuid[];
  v_when     text;
begin
  if not (__APP__.k3_writer() and __APP__.has_any_function(array['hse', 'pengawas', 'pjo'])) then
    raise exception 'Hanya HSE, Pengawas, atau PJO yang bisa menjadwalkan inspeksi.' using errcode = '42501';
  end if;
  select * into t from __APP__.inspection_templates where id = nullif(p ->> 'template_id', '')::uuid and is_active;
  if t.id is null then raise exception 'Pilih jenis inspeksi (template aktif).' using errcode = 'P0001'; end if;
  select coalesce(nullif(p ->> 'company_code', ''), pr.company) into v_company from public.profiles pr where pr.id = v_uid;
  if v_company is null or not exists (select 1 from public.companies where code = v_company and not is_group) then
    raise exception 'Pilih perusahaan.' using errcode = 'P0001';
  end if;
  if v_location is null or not __APP__.k3_in_scope(v_company, v_location) then
    raise exception 'Site tidak valid atau di luar akses Anda.' using errcode = 'P0001';
  end if;
  if v_planned is null or v_planned < now() - interval '2 days' or v_planned > now() + interval '2 years' then
    raise exception 'Tanggal rencana tidak valid (tidak boleh lebih dari 2 hari lalu).' using errcode = 'P0001';
  end if;
  if v_insp is null or not __APP__.k3_user_ok(v_insp) then
    raise exception 'Pemeriksa wajib dipilih.' using errcode = 'P0001';
  end if;

  if cardinality(t.object_kinds) = 0 then
    raise exception 'Template "%" belum punya jenis objek. HSE/admin mengaturnya di Inspeksi → Template sebelum bisa dijadwalkan.', t.name
      using errcode = 'P0001';
  end if;
  if jsonb_typeof(p -> 'object_ids') is distinct from 'array' then
    raise exception 'Pilih minimal satu unit yang akan diinspeksi.' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(distinct x::uuid), '{}') into v_objects from jsonb_array_elements_text(p -> 'object_ids') x;
  if cardinality(v_objects) < 1 then
    raise exception 'Pilih minimal satu unit yang akan diinspeksi.' using errcode = 'P0001';
  end if;
  if cardinality(v_objects) > 100 then
    raise exception 'Maksimal 100 unit sekali jadwal.' using errcode = 'P0001';
  end if;
  perform __APP__.set_log_context('schedule', null);
  for o in select * from __APP__.inspection_objects where id = any (v_objects) order by code loop
    if not o.is_active or o.kind_code <> all (t.object_kinds) or o.location_id <> v_location or o.company_code <> v_company then
      raise exception 'Unit % tidak cocok dengan template, site, atau perusahaan ini (atau sudah nonaktif).', o.code
        using errcode = 'P0001';
    end if;
    v_code := __APP__.next_doc_number('INS', v_company, 'year');
    insert into __APP__.inspections (code, company_code, location_id, area_id, template_id, type_code, title, object_id, object_text,
      planned_at, inspector_id, created_by)
    values (v_code, v_company, v_location, o.area_id, t.id, t.type_code, t.name, o.id, left(o.code || ' · ' || o.name, 120),
      v_planned, v_insp, v_uid)
    returning id into v_id;
    v_ids := v_ids || v_id;
    v_codes := v_codes || v_code;
  end loop;
  perform __APP__.set_log_context('', '');
  if cardinality(v_ids) <> cardinality(v_objects) then
    raise exception 'Sebagian unit tidak ditemukan. Muat ulang halaman lalu coba lagi.' using errcode = 'P0001';
  end if;

  -- satu notifikasi per jadwal (bukan per unit) supaya 30 APAR tidak menjadi 30 notifikasi
  v_when := to_char(v_planned at time zone 'Asia/Jakarta', 'DD-MM-YYYY HH24:MI');
  if cardinality(v_ids) = 1 then
    select array_agg(n) into v_notif from __APP__.notify(array[v_insp], 'inspection.scheduled',
      'Inspeksi dijadwalkan: ' || t.name, v_codes[1] || ' · ' || v_when,
      '/inspeksi/' || v_ids[1], 'inspeksi', 'inspections', v_ids[1]::text) n;
  else
    select array_agg(n) into v_notif from __APP__.notify(array[v_insp], 'inspection.scheduled',
      format('%s inspeksi dijadwalkan: %s', cardinality(v_ids), t.name),
      v_codes[1] || ' s.d. ' || v_codes[cardinality(v_codes)] || ' · ' || v_when,
      '/tugas', 'inspeksi', 'inspections', v_ids[1]::text) n;
  end if;
  return jsonb_build_object('id', v_ids[1], 'code', v_codes[1], 'ids', to_jsonb(v_ids), 'codes', to_jsonb(v_codes),
    'count', cardinality(v_ids), 'notification_ids', coalesce(v_notif, '{}'));
end $$;
