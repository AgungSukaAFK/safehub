-- =====================================================================================
-- Uji 37: Riwayat Unit objek inspeksi (RPC, kedaluwarsa ikut catatan terbaru, hak, log, audit) + policy storage objek.
-- =====================================================================================
\set ON_ERROR_STOP on
set client_min_messages = notice;

select id as obj from __APP__.inspection_objects where code = 'APAR-0002' \gset
select id as obj_other from __APP__.inspection_objects where code = 'P3K-0001' \gset

-- ================================================================ R1 hak
select zz_test.login('pengawas@demo.lourdes.test');
set role authenticated;
select zz_test.check('R1a pengawas bukan pengelola objek', not __APP__.object_manager());
select zz_test.expect_error('R1b pengawas tidak bisa mencatat riwayat',
  format($q$select __APP__.inspection_object_event_save(null, jsonb_build_object('object_id', %L, 'kind', 'repair',
    'done_on', current_date::text, 'description', 'Ganti selang'))$q$, :'obj'), '42501');
select zz_test.expect_error('R1c tabel riwayat tanpa hak tulis langsung',
  format($q$insert into __APP__.inspection_object_events (object_id, kind, done_on, description) values (%L, 'other', current_date, 'Uji langsung')$q$, :'obj'), '42501');
reset role;

-- ================================================================ R2 simpan & kedaluwarsa
select zz_test.login('hse@demo.lourdes.test');
set role authenticated;
select zz_test.check('R2a HSE pengelola objek', __APP__.object_manager());
select zz_test.expect_error('R2b tanggal masa depan ditolak',
  format($q$select __APP__.inspection_object_event_save(null, jsonb_build_object('object_id', %L, 'kind', 'repair',
    'done_on', (current_date + 5)::text, 'description', 'Ganti selang'))$q$, :'obj'), 'P0001', '%masa depan%');
select zz_test.expect_error('R2c kedaluwarsa baru sebelum tanggal pelaksanaan ditolak',
  format($q$select __APP__.inspection_object_event_save(null, jsonb_build_object('object_id', %L, 'kind', 'refill',
    'done_on', current_date::text, 'new_expires_on', (current_date - 1)::text, 'description', 'Isi ulang powder'))$q$, :'obj'), 'P0001', '%setelah%');
select zz_test.expect_error('R2d jenis tidak dikenal ditolak',
  format($q$select __APP__.inspection_object_event_save(null, jsonb_build_object('object_id', %L, 'kind', 'servis',
    'done_on', current_date::text, 'description', 'Isi ulang powder'))$q$, :'obj'), 'P0001', '%jenis catatan%');
select (__APP__.inspection_object_event_save(null, jsonb_build_object('object_id', :'obj', 'kind', 'refill',
  'done_on', (current_date - 10)::text, 'new_expires_on', (current_date + 355)::text, 'description', 'Isi ulang powder 6 kg',
  'performer', 'PT Api Aman')) ->> 'id') as ev1 \gset
select zz_test.check('R2e isi ulang tersimpan + kedaluwarsa unit ikut diperbarui',
  (select expires_on from __APP__.inspection_objects where id = :'obj') = current_date + 355);
reset role;   -- log unit = admin read
select zz_test.check('R2e2 log unit mencatat kedaluwarsa dari Riwayat Unit',
  exists (select 1 from __APP__.inspection_objects_logs where record_id = :'obj' and changes ? 'expires_on' and note like '%Riwayat Unit (Isi ulang)%'));
set role authenticated;
select (__APP__.inspection_object_event_save(null, jsonb_build_object('object_id', :'obj', 'kind', 'refill',
  'done_on', (current_date - 400)::text, 'new_expires_on', (current_date - 40)::text, 'description', 'Isi ulang lama (input susulan)')) ->> 'id') as ev_old \gset
select zz_test.check('R2f catatan susulan yang lebih lama tidak menimpa kedaluwarsa terbaru',
  (select expires_on from __APP__.inspection_objects where id = :'obj') = current_date + 355);
select __APP__.inspection_object_event_save(:'ev1', jsonb_build_object('object_id', :'obj_other', 'kind', 'replace',
  'done_on', (current_date - 10)::text, 'new_expires_on', (current_date + 700)::text, 'description', 'Tabung diganti baru'));
select zz_test.check('R2g ubah catatan: unit tetap (object_id diabaikan), jenis & kedaluwarsa ikut berubah, satu baris log',
  (select object_id = :'obj' and kind = 'replace' from __APP__.inspection_object_events where id = :'ev1')
  and (select expires_on from __APP__.inspection_objects where id = :'obj') = current_date + 700
  and (select count(*) from __APP__.inspection_object_events_logs where record_id = :'ev1') = 2);
select (__APP__.inspection_object_event_save(null, jsonb_build_object('object_id', :'obj', 'kind', 'repair',
  'done_on', current_date::text, 'description', 'Ganti pin pengaman')) ->> 'id') as ev2 \gset
select zz_test.check('R2h catatan tanpa kedaluwarsa tidak mengubah kedaluwarsa unit',
  (select expires_on from __APP__.inspection_objects where id = :'obj') = current_date + 700);

-- ================================================================ R3 hapus
select zz_test.expect_error('R3a hapus tanpa alasan ditolak',
  format($q$select __APP__.inspection_object_event_delete(%L, ' ')$q$, :'ev1'), 'P0001', '%Alasan%');
select __APP__.inspection_object_event_delete(:'ev1', 'Salah unit, dicatat ulang');
reset role;   -- log catatan terhapus = admin read
select zz_test.check('R3b dihapus: log delete beralasan, kedaluwarsa kembali ke catatan berkedaluwarsa terbaru yang tersisa',
  not exists (select 1 from __APP__.inspection_object_events where id = :'ev1')
  and exists (select 1 from __APP__.inspection_object_events_logs where record_id = :'ev1' and action = 'delete' and note = 'Salah unit, dicatat ulang')
  and (select expires_on from __APP__.inspection_objects where id = :'obj') = current_date - 40);

-- ================================================================ R4 baca, audit, storage
select zz_test.login('karyawan@demo.lourdes.test');
set role authenticated;
select zz_test.check('R4a viewer di site yang sama membaca riwayat unit',
  (select count(*) from __APP__.inspection_object_events where object_id = :'obj') = 2);
reset role;
select zz_test.login('admin@demo.lourdes.test');
set role authenticated;
select zz_test.check('R4b Audit Trail memuat riwayat unit',
  exists (select 1 from __APP__.audit_trail(array['inspection_object_events']) where record_id = :'ev2'));
reset role;
select zz_test.check('R4c policy storage lampiran mengenal folder objek (baca, unggah, hapus)',
  (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
     and policyname like '%-lampiran: %' and coalesce(qual, '') || coalesce(with_check, '') like '%objek%') = 3);
