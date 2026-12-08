-- =====================================================================================
-- 35: Objek Inspeksi (permintaan user 2026-12-08). Keputusan user:
--   O1 Jenis objek = master berkode (master_items kind 'inspection_object_kind': APAR, Kotak P3K, ...). Jenis baru
--      ditambah admin di Master Data; kode jenis (huruf kecil/angka, maks. 12) = awalan ID unit dalam huruf besar.
--   O2 Objek = satu baris per unit fisik (inspection_objects) dengan ID OTOMATIS per jenis per perusahaan
--      (APAR-0001, P3K-0012); ID, jenis, dan perusahaan tidak bisa diubah. Unit dipindah = ganti area (site ikut area).
--      Data unit: lokasi detail (wajib), merek/tipe/kapasitas, tanggal kedaluwarsa, nomor label fisik lama.
--   O3 QR menyusul: ID unik + halaman /inspeksi/objek/[id] (riwayat inspeksi unit) sudah tersedia sebagai tujuan QR.
--   O4 Template terkait ke >= 0 jenis objek (object_kinds). Bila terisi, jadwal WAJIB memilih unit dari daftar (tidak
--      ada isian bebas) dan boleh banyak unit sekaligus: satu inspeksi per unit (nomor & hasil sendiri), area inspeksi
--      = area unit. Template tanpa jenis objek tetap seperti semula (area + objek teks opsional, mis. unit LV).
--   Kelola objek = admin (seperti master lain): tulis langsung ke tabel, RLS admin + trigger guard/log.
-- =====================================================================================

-- ---------------------------------------------------------------- O1 jenis objek (master berkode)
alter table __APP__.master_items drop constraint if exists master_items_kind_check;
alter table __APP__.master_items add constraint master_items_kind_check
  check (kind in ('incident_category', 'risk_level', 'finding_category', 'inspection_type', 'inspection_object_kind'));
alter table __APP__.master_items add constraint master_items_object_kind_code_check
  check (kind <> 'inspection_object_kind' or code ~ '^[a-z][a-z0-9]{1,11}$');

insert into __APP__.master_items (kind, code, name, description, sort_order) values
  ('inspection_object_kind', 'apar', 'APAR', 'Alat pemadam api ringan', 10),
  ('inspection_object_kind', 'p3k', 'Kotak P3K', 'Kotak pertolongan pertama pada kecelakaan', 20)
on conflict (kind, code) do nothing;

-- ---------------------------------------------------------------- O2 objek inspeksi (unit)
create table __APP__.inspection_objects (
  id            uuid primary key default gen_random_uuid(),
  code          text not null,                                   -- APAR-0001 (otomatis, trigger)
  company_code  text not null references public.companies(code),
  kind_code     text not null,                                   -- master inspection_object_kind
  location_id   uuid not null references public.locations(id),   -- turunan area (trigger)
  area_id       uuid not null references __APP__.areas(id),
  name          text not null check (length(btrim(name)) between 2 and 200),   -- lokasi detail / nama unit
  spec          text check (length(spec) <= 200),                -- merek / tipe / kapasitas
  expires_on    date,                                            -- kedaluwarsa (isi ulang APAR, isi P3K, ...)
  legacy_label  text check (length(legacy_label) <= 60),         -- nomor label fisik sebelum ada ID sistem
  is_active     boolean not null default true,
  created_by    uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (company_code, code)
);
comment on table __APP__.inspection_objects is 'Unit yang diinspeksi (APAR, kotak P3K, ...). ID otomatis per jenis per perusahaan; dipilih saat menjadwalkan inspeksi. Tidak dihapus (nonaktifkan).';
create index inspection_objects_site_idx on __APP__.inspection_objects (location_id, kind_code, is_active);
create index inspection_objects_area_idx on __APP__.inspection_objects (area_id);

create table __APP__.inspection_objects_logs (
  id         bigint generated always as identity primary key,
  record_id  uuid not null,
  at         timestamptz not null default now(),
  actor_id   uuid references public.profiles(id) on delete set null,
  action     text not null check (action ~ '^[a-z][a-z0-9_]{1,40}$'),
  changes    jsonb,
  note       text check (length(note) <= 2000)
);
create index inspection_objects_logs_record_idx on __APP__.inspection_objects_logs (record_id, at desc);
comment on table __APP__.inspection_objects_logs is 'Riwayat perubahan objek inspeksi (trigger log_changes).';

-- Insert: jenis aktif, site dari area, ID berikutnya per (perusahaan, jenis). Update: ID/jenis/perusahaan tetap.
create or replace function __APP__.inspection_objects_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_prefix text;
  v_next   integer;
begin
  select a.location_id into new.location_id from __APP__.areas a where a.id = new.area_id;
  if new.location_id is null then
    raise exception 'Area tidak ditemukan.' using errcode = 'P0001';
  end if;
  new.name := btrim(new.name);
  new.spec := nullif(btrim(coalesce(new.spec, '')), '');
  new.legacy_label := nullif(btrim(coalesce(new.legacy_label, '')), '');

  if tg_op = 'INSERT' then
    if not __APP__.k3_master_ok('inspection_object_kind', new.kind_code) then
      raise exception 'Jenis objek tidak valid atau nonaktif.' using errcode = 'P0001';
    end if;
    if not exists (select 1 from __APP__.areas where id = new.area_id and is_active) then
      raise exception 'Area nonaktif tidak bisa dipilih.' using errcode = 'P0001';
    end if;
    v_prefix := upper(new.kind_code);
    perform pg_advisory_xact_lock(hashtext('inspection_objects:' || new.company_code || ':' || new.kind_code));
    select coalesce(max(substring(o.code from '-(\d+)$')::integer), 0) + 1 into v_next
      from __APP__.inspection_objects o
     where o.company_code = new.company_code and o.kind_code = new.kind_code;
    new.code := v_prefix || '-' || lpad(v_next::text, 4, '0');
  else
    if new.code is distinct from old.code or new.kind_code is distinct from old.kind_code
       or new.company_code is distinct from old.company_code then
      raise exception 'ID, jenis, dan perusahaan objek tidak bisa diubah. Nonaktifkan unit ini lalu tambahkan unit baru.'
        using errcode = 'P0001';
    end if;
    if new.area_id is distinct from old.area_id and not exists (select 1 from __APP__.areas where id = new.area_id and is_active) then
      raise exception 'Area nonaktif tidak bisa dipilih.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
revoke execute on function __APP__.inspection_objects_guard() from public, anon, authenticated;

create trigger inspection_objects_guard before insert or update on __APP__.inspection_objects
  for each row execute function __APP__.inspection_objects_guard();
create trigger inspection_objects_set_updated_at before update on __APP__.inspection_objects
  for each row execute function public.set_updated_at();
create trigger inspection_objects_log after insert or update or delete on __APP__.inspection_objects
  for each row execute function __APP__.log_changes('config', '', 'Objek inspeksi');

alter table __APP__.inspection_objects enable row level security;
alter table __APP__.inspection_objects_logs enable row level security;
revoke insert, update, delete on __APP__.inspection_objects_logs from authenticated;
revoke delete on __APP__.inspection_objects from authenticated;
create policy "inspection_objects: viewer read" on __APP__.inspection_objects for select to authenticated
  using ((select public.has_app_role('__APP__', 'viewer'))
         and ('*' = any ((select __APP__.my_company_scope())::text[])
              or company_code = any ((select __APP__.my_company_scope())::text[]))
         and ('*' = any ((select __APP__.my_location_scope())::text[])
              or location_id::text = any ((select __APP__.my_location_scope())::text[])));
create policy "inspection_objects: admin insert" on __APP__.inspection_objects for insert to authenticated
  with check ((select public.has_app_role('__APP__', 'admin'))
              and ('*' = any ((select __APP__.my_company_scope())::text[])
                   or company_code = any ((select __APP__.my_company_scope())::text[])));
create policy "inspection_objects: admin update" on __APP__.inspection_objects for update to authenticated
  using ((select public.has_app_role('__APP__', 'admin'))
         and ('*' = any ((select __APP__.my_company_scope())::text[])
              or company_code = any ((select __APP__.my_company_scope())::text[])))
  with check ('*' = any ((select __APP__.my_company_scope())::text[])
              or company_code = any ((select __APP__.my_company_scope())::text[]));
create policy "inspection_objects_logs: admin read" on __APP__.inspection_objects_logs for select to authenticated
  using ((select public.has_app_role('__APP__', 'admin')));

-- ---------------------------------------------------------------- O4 template ↔ jenis objek, inspeksi ↔ unit
alter table __APP__.inspection_templates add column object_kinds text[] not null default '{}'
  check (cardinality(object_kinds) <= 10);
comment on column __APP__.inspection_templates.object_kinds is 'Jenis objek (master inspection_object_kind) yang diperiksa template ini. Terisi = jadwal wajib memilih unit.';

alter table __APP__.inspections add column object_id uuid references __APP__.inspection_objects(id);
comment on column __APP__.inspections.object_id is 'Unit yang diperiksa (bila template memakai jenis objek). object_text = snapshot "ID · lokasi".';
create index inspections_object_idx on __APP__.inspections (object_id, planned_at desc) where object_id is not null;

-- p: {type_code, name, object_label?, object_kinds?: [kode], finding_category, is_active?, items: [text, ...]} (p_id null = baru)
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
    insert into __APP__.inspection_templates (type_code, name, object_label, object_kinds, finding_category, is_active)
    values (p ->> 'type_code', btrim(p ->> 'name'), nullif(btrim(p ->> 'object_label'), ''), v_kinds,
            coalesce(p ->> 'finding_category', 'operational_safety'), coalesce((p ->> 'is_active')::boolean, true))
    returning id into v_id;
  else
    perform 1 from __APP__.inspection_templates where id = v_id for update;
    if not found then raise exception 'Template tidak ditemukan.' using errcode = 'P0001'; end if;
    perform __APP__.set_log_extra(jsonb_build_object('butir', format('%s butir', v_n)));
    update __APP__.inspection_templates
       set type_code = p ->> 'type_code', name = btrim(p ->> 'name'), object_label = nullif(btrim(p ->> 'object_label'), ''),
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

-- Jadwal. p: {template_id, location_id, planned_at, inspector_id, company_code?,
--             object_ids?: [uuid]   (template berjenis objek: wajib, 1-100 unit, satu inspeksi per unit)
--             area_id?, object_text? (template tanpa jenis objek: seperti semula)}
-- Hasil: {id, code (inspeksi pertama), ids, codes, count, notification_ids}
create or replace function __APP__.inspection_schedule(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid      uuid := auth.uid();
  t          __APP__.inspection_templates;
  o          __APP__.inspection_objects;
  v_company  text;
  v_location uuid := nullif(p ->> 'location_id', '')::uuid;
  v_area     uuid := nullif(p ->> 'area_id', '')::uuid;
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

  if cardinality(t.object_kinds) > 0 then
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
  else
    if v_area is null or not exists (select 1 from __APP__.areas where id = v_area and location_id = v_location and is_active) then
      raise exception 'Lokasi wajib dipilih dari area site ini.' using errcode = 'P0001';
    end if;
    v_code := __APP__.next_doc_number('INS', v_company, 'year');
    perform __APP__.set_log_context('schedule', null);
    insert into __APP__.inspections (code, company_code, location_id, area_id, template_id, type_code, title, object_text,
      planned_at, inspector_id, created_by)
    values (v_code, v_company, v_location, v_area, t.id, t.type_code, t.name, nullif(left(btrim(coalesce(p ->> 'object_text', '')), 120), ''),
      v_planned, v_insp, v_uid)
    returning id into v_id;
    perform __APP__.set_log_context('', '');
    v_ids := array[v_id];
    v_codes := array[v_code];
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

-- ---------------------------------------------------------------- Audit Trail: + inspection_objects (salinan versi 34)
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
    union all
    (select 'inspection_objects'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.inspection_objects_logs l
      where (p_entities is null or 'inspection_objects' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
  ) u
  order by u.at desc, u.id desc
  limit least(greatest(p_limit, 1), 200) + 1;
end $$;
revoke execute on function __APP__.audit_trail(text[], uuid, text, timestamptz, timestamptz, timestamptz, integer) from public, anon;
