-- =====================================================================================
-- Uji 35-36: objek inspeksi (jenis objek, ID otomatis, template ↔ jenis wajib, jadwal banyak unit).
-- =====================================================================================
\set ON_ERROR_STOP on
set client_min_messages = notice;

select id as site from public.locations where name = 'Site MIFA' \gset
select id as site2 from public.locations where name = 'Site Demo Kalimantan' \gset
select id as area from __APP__.areas where location_id = :'site' and name = 'Workshop Service' \gset
select id as area_bay from __APP__.areas where location_id = :'site' and name = 'Bay 3' \gset
select id as area2 from __APP__.areas where location_id = :'site2' and name = 'Workshop' \gset
select id as u_pengawas from public.profiles where email = 'pengawas@demo.lourdes.test' \gset
select id as u_hse from public.profiles where email = 'hse@demo.lourdes.test' \gset

-- ================================================================ O1 jenis objek
select zz_test.check('O1a jenis APAR & P3K tersedia, seed objek bernomor urut per jenis',
  exists (select 1 from __APP__.master_items where kind = 'inspection_object_kind' and code = 'apar')
  and exists (select 1 from __APP__.inspection_objects where code = 'APAR-0001')
  and exists (select 1 from __APP__.inspection_objects where code = 'P3K-0002'));
select zz_test.expect_error('O1b kode jenis objek dengan garis bawah ditolak (dipakai sebagai awalan ID)',
  $q$insert into __APP__.master_items (kind, code, name) values ('inspection_object_kind', 'eye_wash', 'Eye Wash')$q$, '23514');

-- ================================================================ O2 objek
select zz_test.login('hse@demo.lourdes.test');
set role authenticated;
select zz_test.expect_error('O2a non-admin tidak bisa menambah objek',
  format($q$insert into __APP__.inspection_objects (company_code, kind_code, area_id, name) values ('GMI', 'apar', %L, 'Uji HSE')$q$, :'area'), '42501');
select zz_test.check('O2b HSE (viewer) membaca objek site-nya', (select count(*) from __APP__.inspection_objects) >= 7);
reset role;

select zz_test.login('admin@demo.lourdes.test');
set role authenticated;
insert into __APP__.master_items (kind, code, name) values ('inspection_object_kind', 'hydrant', 'Hydrant');
insert into __APP__.inspection_objects (company_code, kind_code, area_id, name, spec, code, location_id)
values ('GMI', 'hydrant', :'area', 'Hydrant pilar depan workshop', '2,5 inci', 'PALSU-9', :'site2')
returning id as obj_h, code as obj_h_code, location_id as obj_h_loc \gset
select zz_test.check('O2c jenis baru langsung bisa dipakai: ID dari sistem (HYDRANT-0001), site dari area',
  :'obj_h_code' = 'HYDRANT-0001' and :'obj_h_loc' = :'site');
insert into __APP__.inspection_objects (company_code, kind_code, area_id, name) values ('GMI', 'apar', :'area_bay', 'Uji APAR Bay 3')
returning id as obj_a, code as obj_a_code \gset
select zz_test.check('O2d ID APAR melanjutkan nomor terakhir (seed 5 APAR → APAR-0006)', :'obj_a_code' = 'APAR-0006');
select zz_test.expect_error('O2e ID tidak bisa diubah',
  format($q$update __APP__.inspection_objects set code = 'APAR-9999' where id = %L$q$, :'obj_a'), 'P0001', '%tidak bisa diubah%');
select zz_test.expect_error('O2f jenis tidak bisa diubah',
  format($q$update __APP__.inspection_objects set kind_code = 'p3k' where id = %L$q$, :'obj_a'), 'P0001', '%tidak bisa diubah%');
update __APP__.inspection_objects set area_id = :'area', expires_on = current_date + 30 where id = :'obj_a';
select zz_test.check('O2g unit dipindah area: tersimpan + log perubahan',
  exists (select 1 from __APP__.inspection_objects where id = :'obj_a' and area_id = :'area' and location_id = :'site')
  and exists (select 1 from __APP__.inspection_objects_logs where record_id = :'obj_a' and changes ? 'area_id'));
update __APP__.master_items set is_active = false where kind = 'inspection_object_kind' and code = 'hydrant';
select zz_test.expect_error('O2h jenis nonaktif tidak bisa dipakai unit baru',
  format($q$insert into __APP__.inspection_objects (company_code, kind_code, area_id, name) values ('GMI', 'hydrant', %L, 'Uji nonaktif')$q$, :'area'),
  'P0001', '%nonaktif%');
select zz_test.check('O2i Audit Trail memuat objek inspeksi',
  exists (select 1 from __APP__.audit_trail(array['inspection_objects']) where record_id = :'obj_a'));
reset role;

-- unit di site lain (untuk uji jadwal)
insert into __APP__.inspection_objects (company_code, kind_code, area_id, name) values ('GMI', 'apar', :'area2', 'Uji APAR site 2')
returning id as obj_far \gset

-- ================================================================ O4 template + jadwal
select zz_test.login('hse@demo.lourdes.test');
set role authenticated;
select zz_test.expect_error('O4a jenis objek tak dikenal ditolak',
  $q$select __APP__.inspection_template_save(null, '{"type_code":"first_aid_fire","name":"UJI Objek X","object_kinds":["xyz"],"items":["Butir uji satu"]}'::jsonb)$q$,
  'P0001', '%Jenis objek%');
select zz_test.expect_error('O4a2 template tanpa jenis objek ditolak (36)',
  $q$select __APP__.inspection_template_save(null, '{"type_code":"first_aid_fire","name":"UJI Objek Kosong","object_kinds":[],"items":["Butir uji satu"]}'::jsonb)$q$,
  'P0001', '%minimal satu jenis objek%');
select (__APP__.inspection_template_save(null, '{"type_code":"first_aid_fire","name":"UJI APAR Bulanan","object_kinds":["apar","apar"],"items":["Segel utuh","Tekanan hijau"]}'::jsonb) ->> 'id') as tpl \gset
select zz_test.check('O4b template menyimpan jenis objek (tanpa duplikat)',
  (select object_kinds from __APP__.inspection_templates where id = :'tpl') = '{apar}');
reset role;

select id as o1 from __APP__.inspection_objects where code = 'APAR-0001' \gset
select id as o_p3k from __APP__.inspection_objects where code = 'P3K-0001' \gset
select zz_test.login('pengawas@demo.lourdes.test');
set role authenticated;
select zz_test.expect_error('O4c template berjenis objek wajib memilih unit',
  format($q$select __APP__.inspection_schedule(jsonb_build_object('template_id', %L, 'location_id', %L, 'area_id', %L,
    'planned_at', (now() + interval '1 day')::text, 'inspector_id', %L, 'object_text', 'APAR ketik manual'))$q$, :'tpl', :'site', :'area', :'u_pengawas'),
  'P0001', '%minimal satu unit%');
select zz_test.expect_error('O4d unit jenis lain ditolak',
  format($q$select __APP__.inspection_schedule(jsonb_build_object('template_id', %L, 'location_id', %L,
    'planned_at', (now() + interval '1 day')::text, 'inspector_id', %L, 'object_ids', jsonb_build_array(%L)))$q$, :'tpl', :'site', :'u_pengawas', :'o_p3k'),
  'P0001', '%P3K-0001%tidak cocok%');
select zz_test.expect_error('O4e unit site lain ditolak',
  format($q$select __APP__.inspection_schedule(jsonb_build_object('template_id', %L, 'location_id', %L,
    'planned_at', (now() + interval '1 day')::text, 'inspector_id', %L, 'object_ids', jsonb_build_array(%L, %L)))$q$, :'tpl', :'site', :'u_pengawas', :'o1', :'obj_far'),
  'P0001', '%tidak cocok%');
select (__APP__.inspection_schedule(jsonb_build_object('template_id', :'tpl', 'location_id', :'site',
  'planned_at', (now() + interval '1 day')::text, 'inspector_id', :'u_hse', 'object_ids', jsonb_build_array(:'o1', :'obj_a', :'o1')))) as res \gset
select zz_test.check('O4f dua unit (duplikat diabaikan) = dua inspeksi, area & objek dari unit',
  (:'res'::jsonb ->> 'count')::integer = 2
  and (select count(*) from __APP__.inspections i join __APP__.inspection_objects o on o.id = i.object_id
        where i.id in (select jsonb_array_elements_text(:'res'::jsonb -> 'ids')::uuid)
          and i.area_id = o.area_id and i.object_text like o.code || ' · %') = 2);
reset role;
select zz_test.check('O4g satu notifikasi ringkas ke pemeriksa untuk banyak unit',
  jsonb_array_length(:'res'::jsonb -> 'notification_ids') = 1
  and exists (select 1 from __APP__.notifications where id = (:'res'::jsonb -> 'notification_ids' ->> 0)::uuid
                and user_id = :'u_hse' and title like '2 inspeksi dijadwalkan%' and href = '/tugas'));

-- template lama tanpa jenis objek (dibuat sebelum 36) tidak bisa dijadwalkan sampai jenisnya diisi
insert into __APP__.inspection_templates (type_code, name, finding_category) values ('lv', 'UJI Template Lama', 'operational_safety')
returning id as tpl_old \gset
select zz_test.login('pengawas@demo.lourdes.test');
set role authenticated;
select zz_test.expect_error('O4h template tanpa jenis objek tidak bisa dijadwalkan (36)',
  format($q$select __APP__.inspection_schedule(jsonb_build_object('template_id', %L, 'location_id', %L, 'area_id', %L,
    'planned_at', (now() + interval '1 day')::text, 'inspector_id', %L, 'object_text', 'LV-12'))$q$, :'tpl_old', :'site', :'area', :'u_pengawas'),
  'P0001', '%belum punya jenis objek%');
reset role;
select zz_test.check('O4i seed demo: semua template aktif punya jenis objek',
  not exists (select 1 from __APP__.inspection_templates where is_active and object_kinds = '{}' and name <> 'UJI Template Lama'));
