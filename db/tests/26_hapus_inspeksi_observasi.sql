-- =====================================================================================
-- Uji 38: hapus inspeksi & observasi (hak, temuan + PICA ikut terhapus, log/alasan, notifikasi, lampiran yatim).
-- =====================================================================================
\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ---------------------------------------------------------------- persiapan (superuser)
select id as ins, code as ins_code, company_code as ins_co, location_id as ins_loc, area_id as ins_area
  from __APP__.inspections where status = 'verified' order by planned_at limit 1 \gset
select id as ins2 from __APP__.inspections where status = 'scheduled' and id <> :'ins' order by planned_at limit 1 \gset
select id as pengawas from public.profiles where email = 'pengawas@demo.lourdes.test' \gset
select id as hse from public.profiles where email = 'hse@demo.lourdes.test' \gset

-- temuan turunan dari butir pertama + satu tindakan PICA + lampiran + notifikasi
select (__APP__.k3_finding_insert(:'hse', :'ins_co', :'ins_loc', :'ins_area', null, now(), 'Uji hapus: ketidaksesuaian',
  'Ketidaksesuaian untuk uji hapus', 'inspection', :'ins_code', 'operational_safety', 'medium', :'pengawas', current_date + 7)).id as fnd \gset
select code as fnd_code from __APP__.findings where id = :'fnd' \gset
update __APP__.inspection_answers set finding_id = :'fnd'
 where id = (select id from __APP__.inspection_answers where inspection_id = :'ins' order by line_no limit 1);
insert into __APP__.pica_actions (code, company_code, location_id, finding_id, title, kind, pic_id, verifier_id, due_date, created_by)
values ('PCA-UJI-0001', :'ins_co', :'ins_loc', :'fnd', 'Perbaiki untuk uji hapus', 'corrective', :'pengawas', :'hse', current_date + 7, :'hse')
returning id as act \gset
insert into storage.objects (bucket_id, name, owner_id) values
  ('__HOST__-lampiran', 'inspeksi/' || :'ins' || '/foto.jpg', :'pengawas'),
  ('__HOST__-lampiran', 'temuan/' || :'fnd' || '/foto.jpg', :'pengawas'),
  ('__HOST__-lampiran', 'pica/' || :'act' || '/r1/bukti.jpg', :'pengawas');
select __APP__.notify(array[:'pengawas'::uuid], 'finding.assigned', 'Uji', null, '/temuan/' || :'fnd', 'pica', 'findings', :'fnd');
select __APP__.notify(array[:'pengawas'::uuid], 'inspection.verified', 'Uji', null, '/inspeksi/' || :'ins', 'inspeksi', 'inspections', :'ins');
update __APP__.inspections set created_by = :'pengawas' where id = :'ins2';

-- ================================================================ H1 hak
select zz_test.login('pengawas@demo.lourdes.test');
set role authenticated;
select zz_test.expect_error('H1a pengawas (bukan pembuat, bukan HSE) tidak bisa menghapus',
  format($q$select __APP__.inspection_delete(%L, 'Salah jadwal, dobel input')$q$, :'ins'), '42501');
select zz_test.check('H1b pengawas pembuat jadwal bisa menghapus jadwalnya',
  (__APP__.inspection_delete(:'ins2', 'Jadwal dobel, dibuat ulang') ->> 'id') = :'ins2');
select zz_test.check('H1c lampiran record yang masih ada bukan yatim', not __APP__.k3_attachment_orphan('inspeksi', :'ins'));
reset role;
select zz_test.check('H1d jadwal pembuat terhapus + log delete beralasan',
  not exists (select 1 from __APP__.inspections where id = :'ins2')
  and exists (select 1 from __APP__.inspections_logs where record_id = :'ins2' and action = 'delete'
                and note = 'Jadwal dobel, dibuat ulang' and actor_id = :'pengawas'));

select zz_test.login('auditor@demo.lourdes.test');
set role authenticated;
select zz_test.expect_error('H1e auditor tidak bisa menghapus',
  format($q$select __APP__.inspection_delete(%L, 'Salah jadwal, dobel input')$q$, :'ins'), '42501');
reset role;

-- ================================================================ H2-H4 hapus inspeksi terverifikasi + temuan + PICA
select zz_test.login('hse@demo.lourdes.test');
set role authenticated;
select zz_test.expect_error('H2a alasan pendek ditolak',
  format($q$select __APP__.inspection_delete(%L, 'salah')$q$, :'ins'), 'P0001', '%minimal 10%');
select zz_test.expect_error('H2b tabel inspeksi tanpa hak hapus langsung',
  format($q$delete from __APP__.inspections where id = %L$q$, :'ins'), '42501');
select __APP__.inspection_delete(:'ins', 'Inspeksi salah unit, diulang') as res \gset
select zz_test.check('H2c hasil memuat kode temuan, jumlah tindakan, dan 3 file lampiran',
  (:'res'::jsonb -> 'finding_codes') = jsonb_build_array(:'fnd_code')
  and (:'res'::jsonb ->> 'action_count')::int = 1
  and jsonb_array_length(:'res'::jsonb -> 'files') = 3);
select zz_test.check('H5a penghapus: lampiran inspeksi/temuan/pica jadi yatim',
  __APP__.k3_attachment_orphan('inspeksi', :'ins') and __APP__.k3_attachment_orphan('temuan', :'fnd')
  and __APP__.k3_attachment_orphan('pica', :'act'));
select zz_test.check('H5b penghapus bisa membaca file yatim (syarat Storage API remove)',
  (select count(*) = 3 from storage.objects where name in ('inspeksi/' || :'ins' || '/foto.jpg',
     'temuan/' || :'fnd' || '/foto.jpg', 'pica/' || :'act' || '/r1/bukti.jpg')));
reset role;

select zz_test.check('H3a inspeksi, butir, temuan, tindakan terhapus',
  not exists (select 1 from __APP__.inspections where id = :'ins')
  and not exists (select 1 from __APP__.inspection_answers where inspection_id = :'ins')
  and not exists (select 1 from __APP__.findings where id = :'fnd')
  and not exists (select 1 from __APP__.pica_actions where id = :'act'));
select zz_test.check('H3b log delete temuan & PICA menyebut inspeksi asal + alasan',
  exists (select 1 from __APP__.findings_logs where record_id = :'fnd' and action = 'delete'
            and note = 'Ikut terhapus bersama inspeksi ' || :'ins_code' || ': Inspeksi salah unit, diulang')
  and exists (select 1 from __APP__.pica_actions_logs where record_id = :'act' and action = 'delete'));
select zz_test.check('H4 notifikasi record terhapus dibersihkan',
  not exists (select 1 from __APP__.notifications
               where (entity = 'findings' and record_id = :'fnd') or (entity = 'inspections' and record_id = :'ins')));

-- orang lain tidak boleh menyentuh file yatim; penghapus boleh
select zz_test.login('pengawas@demo.lourdes.test');
set role authenticated;
select zz_test.check('H5c bukan penghapus: file yatim tidak yatim baginya',
  not __APP__.k3_attachment_orphan('inspeksi', :'ins'));
-- pengawas = pengunggah (owner) → boleh hapus lewat aturan 07, tapi tidak bisa membaca (bukan penghapus)
select zz_test.check('H5d bukan penghapus tidak bisa membaca file yatim',
  (select count(*) = 0 from storage.objects where name like 'inspeksi/' || :'ins' || '/%'));
reset role;
select zz_test.login('hse@demo.lourdes.test');
set role authenticated;
delete from storage.objects where name in ('inspeksi/' || :'ins' || '/foto.jpg', 'temuan/' || :'fnd' || '/foto.jpg',
  'pica/' || :'act' || '/r1/bukti.jpg');
reset role;
select zz_test.check('H5e penghapus (bukan pengunggah) bisa menghapus file yatim',
  not exists (select 1 from storage.objects where name like any (array['inspeksi/' || :'ins' || '/%',
    'temuan/' || :'fnd' || '/%', 'pica/' || :'act' || '/%'])));

-- ================================================================ observasi
select o.id as obs, o.finding_id as obs_fnd, o.code as obs_code, f.code as obs_fnd_code
  from __APP__.observations o join __APP__.findings f on f.id = o.finding_id
 where o.description = 'Pekerja mengangkat beban berat tanpa alat bantu' \gset
select zz_test.check('O0 seed: observasi pengawas punya temuan tindak lanjut',
  (select created_by from __APP__.observations where id = :'obs') = :'pengawas');
select zz_test.login('karyawan@demo.lourdes.test');
set role authenticated;
select zz_test.expect_error('O1 karyawan lain tidak bisa menghapus observasi orang',
  format($q$select __APP__.observation_delete(%L, 'Bukan milik saya sendiri')$q$, :'obs'), 'P0001', '%tidak ditemukan%');
reset role;
select zz_test.login('pengawas@demo.lourdes.test');
set role authenticated;
select zz_test.check('O2 pelapor bisa menghapus observasinya + temuan ikut',
  (__APP__.observation_delete(:'obs', 'Laporan dobel dengan OBS lain') -> 'finding_codes') = jsonb_build_array(:'obs_fnd_code'));
reset role;
select zz_test.check('O3 observasi & temuan terhapus, log beralasan',
  not exists (select 1 from __APP__.observations where id = :'obs')
  and not exists (select 1 from __APP__.findings where id = :'obs_fnd')
  and exists (select 1 from __APP__.observations_logs where record_id = :'obs' and action = 'delete'
                and note = 'Laporan dobel dengan OBS lain')
  and exists (select 1 from __APP__.findings_logs where record_id = :'obs_fnd' and action = 'delete'
                and note like 'Ikut terhapus bersama observasi ' || :'obs_code' || '%'));
