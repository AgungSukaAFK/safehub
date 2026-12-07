-- =====================================================================================
-- Uji 32: impor Monitoring APD lewat template Excel (import_commit target apd_*). Setelah 16-20.
-- =====================================================================================
\set ON_ERROR_STOP on
set client_min_messages = notice;

select id as wh from __APP__.apd_warehouses where name = 'Gudang HO' \gset
select id as e_rudi, name as rudi_name from __APP__.employees where code = 'GMI-0017' \gset
select id as t_shoes from __APP__.apd_types where code = 'safety_shoes' \gset
-- stok per gudang + kode (apd_stock_qty tertutup untuk authenticated)
create or replace function zz_test.stk(p_wh uuid, p_code text) returns integer language sql security definer set search_path = '' as $$
  select __APP__.apd_stock_qty(p_wh, (select id from __APP__.apd_items where code = p_code));
$$;
grant execute on function zz_test.stk(uuid, text) to authenticated;
\set rows_item '[{"n":2,"d":{"kode":"TS-01-01","nama":"Kacamata Uji Clear","jenis":"Safety Glass","ukuran":"Clear","satuan":"Pcs","minimum":"2","merek":"","status":""}},{"n":3,"d":{"kode":"SS-99-41","nama":"Sepatu Uji Uk 41","jenis":"","ukuran":"41","satuan":"Pasang","minimum":"","merek":"Krusher","status":"Nonaktif"}}]'

-- ---------------------------------------------------------------- hak
select zz_test.login('karyawan@demo.lourdes.test');
set role authenticated;
select zz_test.expect_error('I1a karyawan tidak bisa mengimpor data APD',
  format($q$select __APP__.import_commit('apd_items', 'insert', 'x.xlsx', null, null, %L::jsonb)$q$, :'rows_item'), '42501');
reset role;

-- ---------------------------------------------------------------- master barang
select zz_test.login('scm@demo.lourdes.test');
set role authenticated;
select __APP__.import_commit('apd_items', 'insert', 'barang.xlsx', null, null, :'rows_item'::jsonb) as r \gset
select zz_test.check('I2a barang baru masuk (jenis dari nama & dari prefix kode)',
  (:'r'::jsonb ->> 'ok')::int = 2
  and exists (select 1 from __APP__.apd_items i join __APP__.apd_types t on t.id = i.type_id where i.code = 'TS-01-01' and t.code = 'safety_glass' and i.min_stock = 2 and i.is_active)
  and exists (select 1 from __APP__.apd_items i join __APP__.apd_types t on t.id = i.type_id where i.code = 'SS-99-41' and t.code = 'safety_shoes' and not i.is_active), :'r');
select __APP__.import_commit('apd_items', 'insert', 'barang.xlsx', null, null, :'rows_item'::jsonb) as r \gset
select zz_test.check('I2b mode Tambah baru menolak kode yang sudah ada', (:'r'::jsonb ->> 'failed')::int = 2 and :'r' like '%sudah ada%', :'r');
select __APP__.import_commit('apd_items', 'upsert', 'barang.xlsx', null, null,
  '[{"n":2,"d":{"kode":"TS-01-01","nama":"Kacamata Uji Clear","merek":"Uvex","jenis":"","ukuran":"","satuan":"","minimum":"","status":""}}]'::jsonb) as r \gset
select zz_test.check('I2c Perbarui: sel kosong mempertahankan nilai lama',
  exists (select 1 from __APP__.apd_items where code = 'TS-01-01' and brand = 'Uvex' and size = 'Clear' and min_stock = 2 and is_active), :'r');

-- ---------------------------------------------------------------- IN / OUT / RETUR
\set rows_in '[{"n":2,"d":{"tanggal":"2026-10-05","ref":"MR-UJI-1","kode":"TS-01-01","qty":"5","pic":"Istiq","catatan":"","gudang":""}}]'
select __APP__.import_commit('apd_in', 'insert', 'in.xlsx', null, null, jsonb_set(:'rows_in'::jsonb, '{0,d,gudang_default}', to_jsonb(:'wh'::text))) as r \gset
select zz_test.check('I3a IN masuk ke gudang bawaan', (:'r'::jsonb ->> 'ok')::int = 1 and zz_test.stk(:'wh', 'TS-01-01') = 5, :'r');
select __APP__.import_commit('apd_in', 'insert', 'in.xlsx', null, null, jsonb_set(:'rows_in'::jsonb, '{0,d,gudang_default}', to_jsonb(:'wh'::text))) as r \gset
select zz_test.check('I3b file yang sama diunggah lagi ditolak (impor ganda)', (:'r'::jsonb ->> 'failed')::int = 1 and :'r' like '%sudah tercatat%', :'r');
select __APP__.import_commit('apd_in', 'insert', 'in.xlsx', null, null,
  '[{"n":2,"d":{"tanggal":"2026-10-05","kode":"TS-01-01","qty":"1","gudang":"Gudang Tidak Ada"}}]'::jsonb) as r \gset
select zz_test.check('I3c gudang tidak dikenal ditolak', :'r' like '%tidak ditemukan%', :'r');

select __APP__.import_commit('apd_out', 'insert', 'out.xlsx', null, null, jsonb_build_array(
  jsonb_build_object('n', 2, 'd', jsonb_build_object('tanggal', '2026-10-06', 'ref', 'BAST-1', 'kode', 'TS-01-01', 'qty', '2', 'karyawan', 'x', 'nrp', 'GMI-0017', 'site', '', 'gudang', 'Gudang HO')),
  jsonb_build_object('n', 3, 'd', jsonb_build_object('tanggal', '2026-10-06', 'kode', 'TS-01-01', 'qty', '1', 'karyawan', 'Vendor Luar', 'site', 'MIFA', 'gudang', 'Gudang HO')),
  jsonb_build_object('n', 4, 'd', jsonb_build_object('tanggal', '2026-10-06', 'kode', 'TS-01-01', 'qty', '1', 'karyawan', 'Orang Tanpa Site', 'site', '', 'gudang', 'Gudang HO')),
  jsonb_build_object('n', 5, 'd', jsonb_build_object('tanggal', '2026-10-06', 'kode', 'TS-01-01', 'qty', '50', 'karyawan', 'x', 'nrp', 'GMI-0017', 'gudang', 'Gudang HO')))) as r \gset
select zz_test.check('I4a OUT: NRP tertaut, nama + kode site tercatat sebagai penerima; tanpa site & stok kurang ditolak',
  (:'r'::jsonb ->> 'ok')::int = 2 and (:'r'::jsonb ->> 'failed')::int = 2 and :'r' like '%isi Site tujuan%' and :'r' like '%tidak cukup%'
  and exists (select 1 from __APP__.apd_stock_moves where kind = 'out' and ref_no = 'BAST-1' and employee_id = :'e_rudi' and recipient_name = :'rudi_name')
  and exists (select 1 from __APP__.apd_stock_moves m join public.locations l on l.id = m.dest_location_id where m.recipient_name = 'Vendor Luar' and l.name = 'Site MIFA' and m.employee_id is null)
  and zz_test.stk(:'wh', 'TS-01-01') = 2, :'r');
select __APP__.import_commit('apd_return', 'insert', 'retur.xlsx', null, null, jsonb_build_array(
  jsonb_build_object('n', 2, 'd', jsonb_build_object('tanggal', '2026-10-07', 'kode', 'TS-01-01', 'qty', '1', 'nrp', 'GMI-0017', 'gudang', 'Gudang HO')))) as r \gset
select zz_test.check('I4b RETUR menambah stok', zz_test.stk(:'wh', 'TS-01-01') = 3, :'r');

-- ---------------------------------------------------------------- stock opname
select __APP__.import_commit('apd_opname', 'insert', 'so.xlsx', null, null, jsonb_build_array(
  jsonb_build_object('n', 2, 'd', jsonb_build_object('kode', 'TS-01-01', 'stok', '10', 'tanggal', '2026-10-08', 'gudang', 'Gudang HO')),
  jsonb_build_object('n', 3, 'd', jsonb_build_object('kode', 'TS-01-01', 'stok', '10', 'tanggal', '', 'gudang', 'Gudang HO')))) as r \gset
select zz_test.check('I5a opname: selisih jadi penyesuaian, stok sama = tanpa mutasi baru',
  (:'r'::jsonb ->> 'ok')::int = 2 and zz_test.stk(:'wh', 'TS-01-01') = 10
  and (select count(*) from __APP__.apd_stock_moves m join __APP__.apd_items i on i.id = m.item_id where i.code = 'TS-01-01' and m.kind = 'adjust') = 1
  and exists (select 1 from __APP__.apd_stock_moves m join __APP__.apd_items i on i.id = m.item_id where i.code = 'TS-01-01' and m.kind = 'adjust' and m.qty = 7 and m.note like 'Stock opname 08-10-2026: fisik 10, sistem 3.%'), :'r');
reset role;
update __APP__.apd_items set is_active = true where code = 'SS-99-41';
select zz_test.login('scm@demo.lourdes.test');
set role authenticated;
select __APP__.import_commit('apd_opname', 'insert', 'so.xlsx', null, null, jsonb_build_array(
  jsonb_build_object('n', 2, 'd', jsonb_build_object('kode', 'SS-99-41', 'stok', '4', 'tanggal', '2026-10-08', 'gudang_default', :'wh')))) as r \gset
select zz_test.check('I5b opname barang tanpa mutasi = stok awal',
  exists (select 1 from __APP__.apd_stock_moves m join __APP__.apd_items i on i.id = m.item_id where i.code = 'SS-99-41' and m.kind = 'opening' and m.qty = 4), :'r');
select zz_test.check('I5c riwayat impor tercatat', (select count(*) from __APP__.import_jobs where target like 'apd\_%') >= 7);
reset role;

-- ---------------------------------------------------------------- ukuran karyawan (HR boleh)
select zz_test.login('hr@demo.lourdes.test');
set role authenticated;
select __APP__.import_commit('apd_sizes', 'upsert', 'ukuran.xlsx', null, null, jsonb_build_array(
  jsonb_build_object('n', 2, 'd', jsonb_build_object('nrp', 'GMI-0017', 'nama', '', 'site', '', 'safety_shoes', '43', 'uniform_shirt', '')),
  jsonb_build_object('n', 3, 'd', jsonb_build_object('nrp', '', 'nama', 'Nama Yang Tidak Ada', 'site', 'MIFA', 'safety_shoes', '40')))) as r \gset
select zz_test.check('I6a ukuran tersimpan lewat NRP; nama tak dikenal ditolak',
  (:'r'::jsonb ->> 'ok')::int = 1 and :'r' like '%tidak ditemukan%'
  and exists (select 1 from __APP__.apd_employee_sizes where employee_id = :'e_rudi' and type_id = :'t_shoes' and size = '43'), :'r');
select zz_test.expect_error('I6b HR tidak bisa mengimpor mutasi stok',
  format($q$select __APP__.import_commit('apd_in', 'insert', 'x.xlsx', null, null, %L::jsonb)$q$, :'rows_in'), '42501');
reset role;
