-- =====================================================================================
-- 37: Objek inspeksi: foto unit, Riwayat Unit, stiker QR (permintaan user 2026-12-08). Keputusan user:
--   R1 Foto unit: beberapa foto per unit, diunggah/dihapus admin + HSE/HSE Senior. Disimpan di Storage
--      `<host>-lampiran/objek/<objek>/foto/` (tanpa tabel; daftar = storage.list), baca = unit terlihat.
--   R2 Riwayat Unit (istilah umum, bukan "servis"): catatan Perbaikan / Maintenance / Isi ulang / Penggantian / Lainnya
--      per unit (tanggal, keterangan, pelaksana/vendor, tanggal kedaluwarsa baru opsional, foto bukti di
--      `objek/<objek>/riwayat/<catatan>/`). Tanpa biaya. Tulis HANYA lewat RPC (admin + HSE/HSE Senior); kedaluwarsa
--      baru pada catatan TERBARU ikut memperbarui inspection_objects.expires_on (tercatat di log unit).
--   R3 Stiker QR (client, PNG) berisi tautan halaman unit: tidak butuh perubahan DB.
-- =====================================================================================

-- Pengelola foto & riwayat unit: admin app, atau HSE/HSE Senior yang boleh menulis (bukan auditor)
create or replace function __APP__.object_manager()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_app_role('__APP__', 'admin')
      or (__APP__.k3_writer() and __APP__.has_any_function(array['hse', 'hse_senior']));
$$;
revoke execute on function __APP__.object_manager() from public, anon;

-- ---------------------------------------------------------------- R2 riwayat unit
create table __APP__.inspection_object_events (
  id              uuid primary key default gen_random_uuid(),
  object_id       uuid not null references __APP__.inspection_objects(id),
  kind            text not null check (kind in ('repair', 'maintenance', 'refill', 'replace', 'other')),
  done_on         date not null,
  description     text not null check (length(btrim(description)) between 5 and 2000),
  performer       text check (length(performer) <= 120),            -- pelaksana / vendor
  new_expires_on  date,                                              -- kedaluwarsa baru setelah isi ulang/penggantian
  created_by      uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
comment on table __APP__.inspection_object_events is 'Riwayat Unit: perbaikan, maintenance, isi ulang, penggantian, lainnya per objek inspeksi. Tulis lewat RPC inspection_object_event_*.';
create index inspection_object_events_object_idx on __APP__.inspection_object_events (object_id, done_on desc, created_at desc);

create table __APP__.inspection_object_events_logs (
  id         bigint generated always as identity primary key,
  record_id  uuid not null,
  at         timestamptz not null default now(),
  actor_id   uuid references public.profiles(id) on delete set null,
  action     text not null check (action ~ '^[a-z][a-z0-9_]{1,40}$'),
  changes    jsonb,
  note       text check (length(note) <= 2000)
);
create index inspection_object_events_logs_record_idx on __APP__.inspection_object_events_logs (record_id, at desc);
comment on table __APP__.inspection_object_events_logs is 'Log perubahan Riwayat Unit (trigger log_changes).';

create trigger inspection_object_events_set_updated_at before update on __APP__.inspection_object_events
  for each row execute function public.set_updated_at();
create trigger inspection_object_events_log after insert or update or delete on __APP__.inspection_object_events
  for each row execute function __APP__.log_changes('important', '', 'Riwayat unit');

alter table __APP__.inspection_object_events enable row level security;
alter table __APP__.inspection_object_events_logs enable row level security;
revoke insert, update, delete on __APP__.inspection_object_events, __APP__.inspection_object_events_logs from authenticated;
-- baca = unit terlihat (RLS inspection_objects berlaku di subquery)
create policy "inspection_object_events: read with object" on __APP__.inspection_object_events for select to authenticated
  using (exists (select 1 from __APP__.inspection_objects o where o.id = object_id));
create policy "inspection_object_events_logs: read with record" on __APP__.inspection_object_events_logs for select to authenticated
  using (exists (select 1 from __APP__.inspection_object_events e where e.id = record_id)
         or (select public.has_app_role('__APP__', 'admin')));

-- Kedaluwarsa unit mengikuti catatan TERBARU yang mengisi new_expires_on (dipanggil setelah simpan/hapus).
create or replace function __APP__.inspection_object_sync_expiry(p_object uuid, p_label text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_exp date;
begin
  select e.new_expires_on into v_exp from __APP__.inspection_object_events e
   where e.object_id = p_object and e.new_expires_on is not null
   order by e.done_on desc, e.created_at desc limit 1;
  if v_exp is null then return; end if;                  -- tanpa catatan kedaluwarsa: nilai di Master Data tetap
  if exists (select 1 from __APP__.inspection_objects where id = p_object and expires_on is distinct from v_exp) then
    perform __APP__.set_log_context('update', 'Kedaluwarsa diperbarui dari Riwayat Unit (' || p_label || ')');
    update __APP__.inspection_objects set expires_on = v_exp where id = p_object;
    perform __APP__.set_log_context('', '');
  end if;
end $$;
revoke execute on function __APP__.inspection_object_sync_expiry(uuid, text) from public, anon, authenticated;

-- p: {object_id, kind, done_on (YYYY-MM-DD), description, performer?, new_expires_on?} (p_id null = baru; object_id tetap)
create or replace function __APP__.inspection_object_event_save(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  o        __APP__.inspection_objects;
  ev       __APP__.inspection_object_events;
  v_id     uuid := p_id;
  v_kind   text := p ->> 'kind';
  v_done   date;
  v_exp    date;
  v_today  date := (now() at time zone 'Asia/Jakarta')::date;
  v_label  text;
begin
  if not __APP__.object_manager() then
    raise exception 'Hanya HSE, HSE Senior, atau admin yang bisa mencatat riwayat unit.' using errcode = '42501';
  end if;
  if v_id is not null then
    select * into ev from __APP__.inspection_object_events where id = v_id for update;
    if ev.id is null then raise exception 'Catatan tidak ditemukan.' using errcode = 'P0001'; end if;
  end if;
  select * into o from __APP__.inspection_objects where id = coalesce(ev.object_id, nullif(p ->> 'object_id', '')::uuid);
  if o.id is null or not __APP__.k3_in_scope(o.company_code, o.location_id) then
    raise exception 'Unit tidak ditemukan atau di luar akses Anda.' using errcode = '42501';
  end if;
  if v_kind is null or v_kind not in ('repair', 'maintenance', 'refill', 'replace', 'other') then
    raise exception 'Pilih jenis catatan.' using errcode = 'P0001';
  end if;
  begin
    v_done := nullif(p ->> 'done_on', '')::date;
    v_exp := nullif(p ->> 'new_expires_on', '')::date;
  exception when others then
    raise exception 'Tanggal tidak valid.' using errcode = 'P0001';
  end;
  if v_done is null or v_done > v_today or v_done < date '2000-01-01' then
    raise exception 'Tanggal pelaksanaan wajib diisi dan tidak boleh di masa depan.' using errcode = 'P0001';
  end if;
  if v_exp is not null and v_exp <= v_done then
    raise exception 'Kedaluwarsa baru harus setelah tanggal pelaksanaan.' using errcode = 'P0001';
  end if;
  if length(btrim(coalesce(p ->> 'description', ''))) < 5 then
    raise exception 'Keterangan minimal 5 karakter.' using errcode = 'P0001';
  end if;
  v_label := case v_kind when 'repair' then 'Perbaikan' when 'maintenance' then 'Maintenance' when 'refill' then 'Isi ulang'
                         when 'replace' then 'Penggantian' else 'Lainnya' end;

  if v_id is null then
    insert into __APP__.inspection_object_events (object_id, kind, done_on, description, performer, new_expires_on)
    values (o.id, v_kind, v_done, left(btrim(p ->> 'description'), 2000), nullif(left(btrim(coalesce(p ->> 'performer', '')), 120), ''), v_exp)
    returning id into v_id;
  else
    update __APP__.inspection_object_events
       set kind = v_kind, done_on = v_done, description = left(btrim(p ->> 'description'), 2000),
           performer = nullif(left(btrim(coalesce(p ->> 'performer', '')), 120), ''), new_expires_on = v_exp
     where id = v_id;
  end if;
  perform __APP__.inspection_object_sync_expiry(o.id, v_label);
  return jsonb_build_object('id', v_id, 'object_id', o.id);
end $$;

-- Hapus catatan (salah catat). Alasan masuk log; file bukti dihapus client lebih dulu. Kedaluwarsa unit kembali mengikuti
-- catatan berkedaluwarsa terbaru yang tersisa; bila tidak ada yang tersisa, nilai unit saat ini dibiarkan.
create or replace function __APP__.inspection_object_event_delete(p_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ev __APP__.inspection_object_events;
  o  __APP__.inspection_objects;
begin
  if not __APP__.object_manager() then
    raise exception 'Hanya HSE, HSE Senior, atau admin yang bisa menghapus riwayat unit.' using errcode = '42501';
  end if;
  select * into ev from __APP__.inspection_object_events where id = p_id for update;
  if ev.id is null then raise exception 'Catatan tidak ditemukan.' using errcode = 'P0001'; end if;
  select * into o from __APP__.inspection_objects where id = ev.object_id;
  if not __APP__.k3_in_scope(o.company_code, o.location_id) then
    raise exception 'Unit di luar akses Anda.' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'Alasan hapus minimal 5 karakter.' using errcode = 'P0001';
  end if;
  perform __APP__.set_log_context('delete', left(btrim(p_reason), 500));
  delete from __APP__.inspection_object_events where id = p_id;
  perform __APP__.set_log_context('', '');
  perform __APP__.inspection_object_sync_expiry(o.id, 'catatan dihapus');
  return jsonb_build_object('id', p_id, 'object_id', o.id);
end $$;
revoke execute on function __APP__.inspection_object_event_save(uuid, jsonb), __APP__.inspection_object_event_delete(uuid, text) from public, anon;

-- =====================================================================================
-- STORAGE: policy lampiran (salinan versi 24) + objek/<objek>/foto|riwayat/ (R1, R2); delete (07) + pengelola objek
-- =====================================================================================
drop policy if exists "__HOST__-lampiran: read" on storage.objects;
drop policy if exists "__HOST__-lampiran: delete" on storage.objects;
drop policy if exists "__HOST__-lampiran: insert" on storage.objects;

create policy "__HOST__-lampiran: read" on storage.objects for select to authenticated
  using (bucket_id = '__HOST__-lampiran' and (select public.has_app_role('__APP__', 'viewer')) and (
    case (storage.foldername(name))[1]
      when 'support'  then exists (select 1 from __APP__.support_threads t
                                    where t.id::text = (storage.foldername(name))[2])
                           or (storage.foldername(name))[2] = 'new-' || (select auth.uid())::text
                           or ((storage.foldername(name))[2] like 'new-%' and (select public.has_app_role('__APP__', 'admin')))
      when 'feedback' then (storage.foldername(name))[2] = (select auth.uid())::text
                           or (select public.has_app_role('__APP__', 'admin'))
      when 'kejadian' then exists (select 1 from __APP__.incidents i where i.id::text = (storage.foldername(name))[2])
      when 'temuan'   then exists (select 1 from __APP__.findings f where f.id::text = (storage.foldername(name))[2])
      when 'pica'     then exists (select 1 from __APP__.pica_actions a where a.id::text = (storage.foldername(name))[2])
      when 'inspeksi' then exists (select 1 from __APP__.inspections i where i.id::text = (storage.foldername(name))[2])
      when 'observasi' then exists (select 1 from __APP__.observations o where o.id::text = (storage.foldername(name))[2])
      when 'tsp'      then exists (select 1 from __APP__.tsp_programs p where p.id::text = (storage.foldername(name))[2])
      when 'aktivitas' then exists (select 1 from __APP__.safety_activities a where a.id::text = (storage.foldername(name))[2])
      when 'sertifikat' then exists (select 1 from __APP__.certificates c where c.id::text = (storage.foldername(name))[2])
      when 'mcu'      then (select __APP__.medical_viewer()) and exists (select 1 from __APP__.mcu_records m where m.id::text = (storage.foldername(name))[2])
      when 'pelatihan' then exists (select 1 from __APP__.trainings t where t.id::text = (storage.foldername(name))[2])
      when 'izin'     then exists (select 1 from __APP__.contractor_permits p where p.id::text = (storage.foldername(name))[2])
      when 'kdok'     then exists (select 1 from __APP__.contractor_documents d where d.id::text = (storage.foldername(name))[2])
      when 'pjo'      then exists (select 1 from __APP__.pjo_pja_appointments a where a.id::text = (storage.foldername(name))[2])
      when 'dokumen'  then exists (select 1 from __APP__.document_revisions r where r.id::text = (storage.foldername(name))[2])
      when 'ko'       then exists (select 1 from __APP__.ko_register k where k.id::text = (storage.foldername(name))[2])
      when 'apd'      then exists (select 1 from __APP__.apd_requests r where r.id::text = (storage.foldername(name))[2])
      when 'objek'    then exists (select 1 from __APP__.inspection_objects o where o.id::text = (storage.foldername(name))[2])
      else true
    end));

create policy "__HOST__-lampiran: insert" on storage.objects for insert to authenticated
  with check (bucket_id = '__HOST__-lampiran' and (
    case (storage.foldername(name))[1]
      when 'support'  then exists (select 1 from __APP__.support_threads t
                                    where t.id::text = (storage.foldername(name))[2])
                           or (storage.foldername(name))[2] = 'new-' || (select auth.uid())::text
      when 'feedback' then (storage.foldername(name))[2] = (select auth.uid())::text
                           and (select public.has_app_role('__APP__', 'viewer'))
      when 'kejadian' then (select __APP__.k3_writer()) and exists (
                             select 1 from __APP__.incidents i
                              where i.id::text = (storage.foldername(name))[2] and i.status <> 'closed'
                                and (i.created_by = (select auth.uid()) or (select __APP__.has_function('hse'))
                                     or exists (select 1 from __APP__.incident_team t
                                                 where t.incident_id = i.id and t.user_id = (select auth.uid()))))
      when 'temuan'   then (select __APP__.k3_writer()) and exists (
                             select 1 from __APP__.findings f
                              where f.id::text = (storage.foldername(name))[2] and f.status <> 'closed'
                                and (f.created_by = (select auth.uid()) or f.pic_id = (select auth.uid())
                                     or (select __APP__.has_function('hse'))))
      when 'pica'     then exists (
                             select 1 from __APP__.pica_actions a
                              where a.id::text = (storage.foldername(name))[2]
                                and a.pic_id = (select auth.uid())
                                and a.status in ('open', 'in_progress')
                                and (storage.foldername(name))[3] = 'r' || a.round)
      when 'inspeksi' then (select __APP__.k3_writer()) and exists (
                             select 1 from __APP__.inspections i
                              where i.id::text = (storage.foldername(name))[2] and i.status = 'in_progress'
                                and i.inspector_id = (select auth.uid()))
      when 'observasi' then (select __APP__.k3_writer()) and exists (
                             select 1 from __APP__.observations o
                              where o.id::text = (storage.foldername(name))[2] and o.created_by = (select auth.uid()))
      when 'tsp'      then (select __APP__.tsp_recorder()) and (storage.foldername(name))[3] ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
                           and exists (select 1 from __APP__.tsp_programs p where p.id::text = (storage.foldername(name))[2])
      when 'aktivitas' then (select __APP__.tsp_recorder()) and exists (
                             select 1 from __APP__.safety_activities a
                              where a.id::text = (storage.foldername(name))[2]
                                and (a.created_by = (select auth.uid()) or (select __APP__.has_function('hse'))))
      when 'sertifikat' then (select __APP__.people_manager()) and exists (select 1 from __APP__.certificates c where c.id::text = (storage.foldername(name))[2])
      when 'mcu'      then (select __APP__.people_manager()) and (select __APP__.medical_viewer()) and exists (select 1 from __APP__.mcu_records m where m.id::text = (storage.foldername(name))[2])
      when 'pelatihan' then (select __APP__.people_manager()) and exists (select 1 from __APP__.trainings t where t.id::text = (storage.foldername(name))[2])
      when 'izin'     then (select __APP__.contractor_manager()) and exists (select 1 from __APP__.contractor_permits p where p.id::text = (storage.foldername(name))[2])
      when 'kdok'     then (select __APP__.contractor_manager()) and exists (select 1 from __APP__.contractor_documents d where d.id::text = (storage.foldername(name))[2])
      when 'pjo'      then (select __APP__.contractor_manager()) and exists (select 1 from __APP__.pjo_pja_appointments a where a.id::text = (storage.foldername(name))[2])
      -- file revisi: HSE/admin pada revisi yang masih bisa diubah (draf / ditolak)
      when 'dokumen'  then (select __APP__.document_manager()) and exists (select 1 from __APP__.document_revisions r where r.id::text = (storage.foldername(name))[2] and r.status in ('draft', 'rejected'))
      when 'ko'       then (select __APP__.document_manager()) and exists (select 1 from __APP__.ko_register k where k.id::text = (storage.foldername(name))[2])
      -- foto bukti pengajuan APD: pembuat / pengelola APD selama draf atau ditolak
      when 'apd'      then exists (select 1 from __APP__.apd_requests r where r.id::text = (storage.foldername(name))[2]
                                     and r.status in ('draft', 'rejected')
                                     and (r.created_by = (select auth.uid()) or (select __APP__.apd_manager())))
      -- foto unit objek/<objek>/foto/ dan bukti riwayat objek/<objek>/riwayat/<catatan>/: admin + HSE/HSE Senior (37)
      when 'objek'    then (select __APP__.object_manager()) and exists (
                             select 1 from __APP__.inspection_objects o where o.id::text = (storage.foldername(name))[2])
                           and ((storage.foldername(name))[3] = 'foto'
                                or ((storage.foldername(name))[3] = 'riwayat' and exists (
                                      select 1 from __APP__.inspection_object_events ev
                                       where ev.id::text = (storage.foldername(name))[4]
                                         and ev.object_id::text = (storage.foldername(name))[2])))
      else (select public.has_app_role('__APP__', 'editor'))
    end));

-- hapus: admin / pengunggah (07) + pengelola objek untuk foto unit & bukti riwayat (37)
create policy "__HOST__-lampiran: delete" on storage.objects for delete to authenticated
  using (bucket_id = '__HOST__-lampiran' and (
    (select public.has_app_role('__APP__', 'admin')) or owner_id = (select auth.uid())::text
    or ((storage.foldername(name))[1] = 'objek' and (select __APP__.object_manager())
        and exists (select 1 from __APP__.inspection_objects o where o.id::text = (storage.foldername(name))[2]))));

-- ---------------------------------------------------------------- Audit Trail: + inspection_object_events (salinan versi 35)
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
    union all
    (select 'inspection_object_events'::text as entity, l.id, l.record_id, l.at, l.actor_id, l.action, l.note, l.changes
       from __APP__.inspection_object_events_logs l
      where (p_entities is null or 'inspection_object_events' = any (p_entities)) and l.at >= p_from and l.at < p_to
        and (p_actor is null or l.actor_id = p_actor) and (p_action is null or l.action = p_action)
        and (p_before is null or l.at < p_before)
      order by l.at desc, l.id desc limit least(greatest(p_limit, 1), 200) + 1)
  ) u
  order by u.at desc, u.id desc
  limit least(greatest(p_limit, 1), 200) + 1;
end $$;
revoke execute on function __APP__.audit_trail(text[], uuid, text, timestamptz, timestamptz, timestamptz, integer) from public, anon;
