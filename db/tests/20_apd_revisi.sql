-- =====================================================================================
-- Uji 30: revisi Monitoring APD (rencana kirim, alasan + foto wajib selain karyawan baru, NRP opsional). Setelah 16-19.
-- =====================================================================================
\set ON_ERROR_STOP on
set client_min_messages = notice;

select id as site from public.locations where name = 'Site MIFA' \gset
select id as e_rudi from __APP__.employees where code = 'GMI-0017' \gset
select id as t_glass from __APP__.apd_types where code = 'safety_glass' \gset
select id as t_helmet from __APP__.apd_types where code = 'safety_helmet' \gset

select zz_test.login('karyawan@demo.lourdes.test');
set role authenticated;
select zz_test.expect_error('R1a rencana kirim sebelum hari ini ditolak',
  format($q$select __APP__.apd_request_save(null, jsonb_build_object('employee_id', %L, 'reason', 'periodic', 'planned_on', (current_date - 2)::text,
    'lines', jsonb_build_array(jsonb_build_object('type_id', %L, 'qty', 1))))$q$, :'e_rudi', :'t_glass'), 'P0001', '%rencana kirim%');
select (__APP__.apd_request_save(null, jsonb_build_object('employee_id', :'e_rudi', 'reason', 'periodic', 'planned_on', (current_date + 5)::text,
  'lines', jsonb_build_array(jsonb_build_object('type_id', :'t_glass', 'qty', 1)))) ->> 'id') as req_per \gset
select zz_test.check('R1b rencana kirim tersimpan', (select planned_on = current_date + 5 from __APP__.apd_requests where id = :'req_per'));
select zz_test.expect_error('R1c berkala tanpa alasan ditolak saat diajukan',
  format($q$select __APP__.approval_start('apd_request', %L)$q$, :'req_per'), 'P0001', '%minimal 10 karakter%');
select __APP__.apd_request_save(:'req_per', jsonb_build_object('employee_id', :'e_rudi', 'reason', 'periodic', 'planned_on', (current_date + 5)::text,
  'explanation', 'Kacamata sudah buram dan tergores.', 'lines', jsonb_build_array(jsonb_build_object('type_id', :'t_glass', 'qty', 1))));
select zz_test.expect_error('R1d berkala tanpa foto ditolak saat diajukan',
  format($q$select __APP__.approval_start('apd_request', %L)$q$, :'req_per'), 'P0001', '%foto bukti%');
select (__APP__.apd_request_save(null, jsonb_build_object('employee_id', :'e_rudi', 'reason', 'new_hire', 'planned_on', current_date::text,
  'lines', jsonb_build_array(jsonb_build_object('type_id', :'t_helmet', 'size', 'Kuning', 'qty', 1)))) ->> 'id') as req_new \gset
select __APP__.approval_start('apd_request', :'req_new');
select zz_test.check('R1e karyawan baru boleh diajukan tanpa alasan & foto',
  (select status = 'pending_approval' and evidence_count = 0 from __APP__.apd_requests where id = :'req_new'));
reset role;
insert into storage.objects (bucket_id, name, owner_id) values ('__HOST__-lampiran', 'apd/' || :'req_per' || '/kacamata.jpg', (select id::text from public.profiles where email = 'karyawan@demo.lourdes.test'));
select zz_test.login('karyawan@demo.lourdes.test');
set role authenticated;
select __APP__.approval_start('apd_request', :'req_per');
select zz_test.check('R1f berkala dengan alasan + foto bisa diajukan',
  (select status = 'pending_approval' and evidence_count = 1 from __APP__.apd_requests where id = :'req_per'));
reset role;

-- ---------------------------------------------------------------- NRP opsional, Section dipertahankan
select zz_test.login('hr@demo.lourdes.test');
set role authenticated;
select (__APP__.employee_save(null, jsonb_build_object('location_id', :'site', 'company_code', 'GMI', 'name', 'Tanpa NRP Uji', 'job_title', 'Helper',
  'department', 'Workshop', 'employment', 'PKWT')) ->> 'id') as e_nonrp \gset
select zz_test.check('R2a karyawan tanpa NRP bisa dibuat', (select code is null and department = 'Workshop' from __APP__.employees where id = :'e_nonrp'));
select __APP__.employee_save(:'e_nonrp', jsonb_build_object('location_id', :'site', 'company_code', 'GMI', 'code', 'GMI-9901', 'name', 'Tanpa NRP Uji',
  'job_title', 'Helper', 'employment', 'PKWT'));
select zz_test.check('R2b NRP diisi kemudian; Section tidak terhapus bila tidak dikirim',
  (select code = 'GMI-9901' and department = 'Workshop' from __APP__.employees where id = :'e_nonrp'));
select zz_test.expect_error('R2c NRP ganda ditolak',
  format($q$select __APP__.employee_save(null, jsonb_build_object('location_id', %L, 'company_code', 'GMI', 'code', 'GMI-9901', 'name', 'Orang Lain',
    'job_title', 'Helper', 'employment', 'PKWT'))$q$, :'site'), 'P0001', '%sudah dipakai%');
reset role;
