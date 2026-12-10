-- =====================================================================================
-- 38: Hapus inspeksi & observasi (permintaan user 2026-12-09). Keputusan user:
--   H1 Yang boleh menghapus: admin app, HSE/HSE Senior (bukan auditor), dan pembuat record (pembuat jadwal inspeksi /
--      pelapor observasi). Record harus terlihat oleh penghapus (scope company + site).
--   H2 Semua status inspeksi boleh dihapus (terjadwal s.d. terverifikasi/dibatalkan).
--   H3 Temuan turunan IKUT TERHAPUS beserta tindakan PICA-nya (bukti, putaran). Inspeksi: temuan yang tertaut di
--      inspection_answers.finding_id; observasi: observations.finding_id. Temuan yang dibuat manual dengan sumber teks
--      "inspeksi" tidak disentuh.
--   H4 Hapus permanen + alasan wajib (>= 10 karakter). Salinan terakhir setiap baris + alasan tetap di <entitas>_logs
--      (log tanpa FK, K4) dan Audit Trail. Notifikasi & catatan pengingat record yang terhapus ikut dibersihkan.
--   H5 File lampiran (inspeksi/, observasi/, temuan/, pica/) dihapus Server Action lewat Storage API dengan sesi user
--      SETELAH RPC (DB tidak menghapus storage.objects langsung: file fisik akan yatim). RPC mengembalikan daftar path.
--      Policy storage: file yang record induknya sudah tidak ada boleh dibaca/dihapus oleh admin atau oleh orang yang
--      menghapus record itu (baris log 'delete' miliknya), lewat k3_attachment_orphan().
-- =====================================================================================

comment on table __APP__.apd_issue_history_logs is 'Riwayat perubahan riwayat awal APD lewat RPC apd_issue_history_save/delete (34). Tanpa FK (K4).';

-- ---------------------------------------------------------------- hak hapus (H1)
create or replace function __APP__.k3_can_delete_record(p_created_by uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_app_role('__APP__', 'admin')
      or (__APP__.k3_writer() and (__APP__.has_any_function(array['hse', 'hse_senior']) or p_created_by = auth.uid()));
$$;
revoke execute on function __APP__.k3_can_delete_record(uuid) from public, anon;

-- ---------------------------------------------------------------- lampiran yatim (H5)
-- true bila record induk folder lampiran sudah tidak ada DAN pemanggil = admin app atau penghapus record itu.
-- Definer: keberadaan record dicek tanpa RLS (record yang sekadar tidak terlihat BUKAN yatim).
create or replace function __APP__.k3_attachment_orphan(p_folder text, p_id text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid; v_exists boolean; v_log text;
begin
  if p_id is null or p_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
  v_id := p_id::uuid;
  case p_folder
    when 'inspeksi'  then v_exists := exists (select 1 from __APP__.inspections where id = v_id);   v_log := 'inspections_logs';
    when 'observasi' then v_exists := exists (select 1 from __APP__.observations where id = v_id);  v_log := 'observations_logs';
    when 'temuan'    then v_exists := exists (select 1 from __APP__.findings where id = v_id);      v_log := 'findings_logs';
    when 'pica'      then v_exists := exists (select 1 from __APP__.pica_actions where id = v_id);  v_log := 'pica_actions_logs';
    else return false;
  end case;
  if v_exists then return false; end if;
  if public.has_app_role('__APP__', 'admin') then return true; end if;
  execute format('select exists (select 1 from __APP__.%I where record_id = $1 and action = ''delete'' and actor_id = $2)', v_log)
    into v_exists using v_id, auth.uid();
  return v_exists;
end $$;
revoke execute on function __APP__.k3_attachment_orphan(text, text) from public, anon;

-- ---------------------------------------------------------------- inti: hapus temuan + PICA (INTERNAL)
-- Konteks log disetel pemanggil-tidak-peduli: fungsi ini menyetel catatannya sendiri lalu mengosongkannya.
-- Hasil: {finding_codes, action_count, files} (files = path lampiran temuan & PICA).
create or replace function __APP__.k3_delete_findings(p_ids uuid[], p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actions uuid[];
  v_codes   text[];
  v_files   text[];
begin
  p_ids := coalesce(p_ids, '{}');
  if cardinality(p_ids) = 0 then
    return jsonb_build_object('finding_codes', '[]'::jsonb, 'action_count', 0, 'files', '[]'::jsonb);
  end if;
  select coalesce(array_agg(id), '{}') into v_actions from __APP__.pica_actions where finding_id = any (p_ids);
  select coalesce(array_agg(code order by code), '{}') into v_codes from __APP__.findings where id = any (p_ids);
  select coalesce(array_agg(o.name order by o.name), '{}') into v_files from storage.objects o
   where o.bucket_id = '__HOST__-lampiran'
     and o.name like any (array(select 'temuan/' || x || '/%' from unnest(p_ids) x
                                union all select 'pica/' || x || '/%' from unnest(v_actions) x));

  perform __APP__.set_log_context('delete', left(p_note, 2000));
  delete from __APP__.pica_actions where id = any (v_actions);          -- pica_evidence ikut (cascade)
  delete from __APP__.findings where id = any (p_ids);
  perform __APP__.set_log_context('', '');

  delete from __APP__.notifications
   where (entity = 'findings' and record_id = any (array(select x::text from unnest(p_ids) x)))
      or (entity = 'pica_actions' and record_id = any (array(select x::text from unnest(v_actions) x)));
  delete from __APP__.reminder_sent where ref_id = any (p_ids || v_actions);
  return jsonb_build_object('finding_codes', to_jsonb(v_codes), 'action_count', cardinality(v_actions), 'files', to_jsonb(v_files));
end $$;
revoke execute on function __APP__.k3_delete_findings(uuid[], text) from public, anon, authenticated;

-- ---------------------------------------------------------------- RPC hapus inspeksi
create or replace function __APP__.inspection_delete(p_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r         __APP__.inspections;
  v_reason  text := btrim(coalesce(p_reason, ''));
  v_finding uuid[];
  v_files   text[];
  v_res     jsonb;
begin
  select * into r from __APP__.inspections where id = p_id for update;
  if r.id is null or not __APP__.k3_inspection_visible(p_id) then
    raise exception 'Inspeksi tidak ditemukan.' using errcode = 'P0001';
  end if;
  if not __APP__.k3_can_delete_record(r.created_by) then
    raise exception 'Hanya admin, HSE, atau pembuat jadwal yang bisa menghapus inspeksi.' using errcode = '42501';
  end if;
  if length(v_reason) < 10 then
    raise exception 'Alasan hapus minimal 10 karakter.' using errcode = 'P0001';
  end if;
  v_reason := left(v_reason, 1000);

  select coalesce(array_agg(distinct finding_id), '{}') into v_finding
    from __APP__.inspection_answers where inspection_id = p_id and finding_id is not null;
  select coalesce(array_agg(o.name order by o.name), '{}') into v_files from storage.objects o
   where o.bucket_id = '__HOST__-lampiran' and o.name like 'inspeksi/' || p_id || '/%';

  perform __APP__.set_log_context('delete', v_reason);
  delete from __APP__.inspections where id = p_id;                     -- inspection_answers ikut (cascade)
  perform __APP__.set_log_context('', '');
  delete from __APP__.notifications where entity = 'inspections' and record_id = p_id::text;
  delete from __APP__.reminder_sent where ref_id = p_id;

  v_res := __APP__.k3_delete_findings(v_finding, 'Ikut terhapus bersama inspeksi ' || r.code || ': ' || v_reason);
  return jsonb_build_object('id', p_id, 'code', r.code,
    'finding_codes', v_res -> 'finding_codes', 'action_count', v_res -> 'action_count',
    'files', to_jsonb(v_files) || (v_res -> 'files'));
end $$;
revoke execute on function __APP__.inspection_delete(uuid, text) from public, anon;

-- ---------------------------------------------------------------- RPC hapus observasi
create or replace function __APP__.observation_delete(p_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r        __APP__.observations;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_files  text[];
  v_res    jsonb;
begin
  select * into r from __APP__.observations where id = p_id for update;
  if r.id is null or not __APP__.k3_observation_visible(p_id) then
    raise exception 'Observasi tidak ditemukan.' using errcode = 'P0001';
  end if;
  if not __APP__.k3_can_delete_record(r.created_by) then
    raise exception 'Hanya admin, HSE, atau pelapor yang bisa menghapus observasi.' using errcode = '42501';
  end if;
  if length(v_reason) < 10 then
    raise exception 'Alasan hapus minimal 10 karakter.' using errcode = 'P0001';
  end if;
  v_reason := left(v_reason, 1000);

  select coalesce(array_agg(o.name order by o.name), '{}') into v_files from storage.objects o
   where o.bucket_id = '__HOST__-lampiran' and o.name like 'observasi/' || p_id || '/%';

  perform __APP__.set_log_context('delete', v_reason);
  delete from __APP__.observations where id = p_id;
  perform __APP__.set_log_context('', '');
  delete from __APP__.notifications where entity = 'observations' and record_id = p_id::text;

  v_res := __APP__.k3_delete_findings(case when r.finding_id is null then '{}'::uuid[] else array[r.finding_id] end,
    'Ikut terhapus bersama observasi ' || r.code || ': ' || v_reason);
  return jsonb_build_object('id', p_id, 'code', r.code,
    'finding_codes', v_res -> 'finding_codes', 'action_count', v_res -> 'action_count',
    'files', to_jsonb(v_files) || (v_res -> 'files'));
end $$;
revoke execute on function __APP__.observation_delete(uuid, text) from public, anon;

-- =====================================================================================
-- STORAGE: read (salinan versi 37 + lampiran yatim untuk inspeksi/observasi/temuan/pica) dan delete (37 + yatim)
-- =====================================================================================
drop policy if exists "__HOST__-lampiran: read" on storage.objects;
drop policy if exists "__HOST__-lampiran: delete" on storage.objects;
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
                           or __APP__.k3_attachment_orphan('temuan', (storage.foldername(name))[2])
      when 'pica'     then exists (select 1 from __APP__.pica_actions a where a.id::text = (storage.foldername(name))[2])
                           or __APP__.k3_attachment_orphan('pica', (storage.foldername(name))[2])
      when 'inspeksi' then exists (select 1 from __APP__.inspections i where i.id::text = (storage.foldername(name))[2])
                           or __APP__.k3_attachment_orphan('inspeksi', (storage.foldername(name))[2])
      when 'observasi' then exists (select 1 from __APP__.observations o where o.id::text = (storage.foldername(name))[2])
                           or __APP__.k3_attachment_orphan('observasi', (storage.foldername(name))[2])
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
-- hapus: admin / pengunggah (07) + pengelola objek (37) + lampiran yatim milik penghapus record (38).
-- Storage API menghapus dengan RETURNING, jadi baris juga harus lolos policy read (yatim ditambahkan di atas).
create policy "__HOST__-lampiran: delete" on storage.objects for delete to authenticated
  using (bucket_id = '__HOST__-lampiran' and (
    (select public.has_app_role('__APP__', 'admin')) or owner_id = (select auth.uid())::text
    or ((storage.foldername(name))[1] = 'objek' and (select __APP__.object_manager())
        and exists (select 1 from __APP__.inspection_objects o where o.id::text = (storage.foldername(name))[2]))
    or ((storage.foldername(name))[1] in ('inspeksi', 'observasi', 'temuan', 'pica')
        and __APP__.k3_attachment_orphan((storage.foldername(name))[1], (storage.foldername(name))[2]))));
