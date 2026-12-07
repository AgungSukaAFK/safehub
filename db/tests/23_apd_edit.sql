-- =====================================================================================
-- Uji 34: edit Monitoring APD (transaksi In/Out, koreksi pengajuan disetujui, ukuran, riwayat awal, celah jenis barang).
-- =====================================================================================
\set ON_ERROR_STOP on
set client_min_messages = notice;

select id as wh from __APP__.apd_warehouses where name = 'Gudang HO' \gset
select id as site, name as site_name from public.locations where id is distinct from (select location_id from __APP__.employees where code = 'GMI-0017') order by name limit 1 \gset
select id as e_rudi from __APP__.employees where code = 'GMI-0017' \gset
select id as t_glass from __APP__.apd_types where code = 'safety_glass' \gset
select id as t_shoes from __APP__.apd_types where code = 'safety_shoes' \gset
create or replace function zz_test.stk(p_wh uuid, p_code text) returns integer language sql security definer set search_path = '' as $$
  select __APP__.apd_stock_qty(p_wh, (select id from __APP__.apd_items where code = p_code));
$$;
grant execute on function zz_test.stk(uuid, text) to authenticated;

-- data uji: dua kode kacamata, IN 5 lalu OUT 3 ke Rudi
select zz_test.login('scm@demo.lourdes.test');
set role authenticated;
select (__APP__.apd_item_save(null, jsonb_build_object('code', 'ED-01-01', 'name', 'Kacamata Edit A', 'type_id', :'t_glass')) ->> 'id') as it_a \gset
select (__APP__.apd_item_save(null, jsonb_build_object('code', 'ED-01-02', 'name', 'Kacamata Edit B', 'type_id', :'t_glass')) ->> 'id') as it_b \gset
select (__APP__.apd_move_save(jsonb_build_object('warehouse_id', :'wh', 'kind', 'in', 'item_id', :'it_a', 'qty', 5, 'moved_on', current_date - 3, 'ref_no', 'MR-E1')) ->> 'id') as mv_in \gset
select (__APP__.apd_move_save(jsonb_build_object('warehouse_id', :'wh', 'kind', 'out', 'item_id', :'it_a', 'qty', 3, 'moved_on', current_date - 2, 'employee_id', :'e_rudi', 'silent', true)) ->> 'id') as mv_out \gset
reset role;

-- ---------------------------------------------------------------- E1 edit transaksi
select zz_test.login('karyawan@demo.lourdes.test');
set role authenticated;
select zz_test.expect_error('E1a karyawan tidak bisa mengubah transaksi',
  format($q$select __APP__.apd_move_update(%L, '{"qty":4,"reason":"koreksi jumlah salah ketik"}'::jsonb)$q$, :'mv_in'), '42501');
reset role;
select zz_test.login('scm@demo.lourdes.test');
set role authenticated;
select zz_test.expect_error('E1b alasan kurang dari 10 karakter ditolak',
  format($q$select __APP__.apd_move_update(%L, '{"qty":4,"reason":"salah"}'::jsonb)$q$, :'mv_in'), 'P0001', '%minimal 10%');
select zz_test.expect_error('E1c jenis transaksi tidak bisa diubah',
  format($q$select __APP__.apd_move_update(%L, '{"kind":"out","reason":"koreksi jenis transaksi"}'::jsonb)$q$, :'mv_in'), 'P0001', '%tidak bisa diubah%');
select zz_test.expect_error('E1d IN diturunkan sampai stok minus ditolak (IN 2 - OUT 3)',
  format($q$select __APP__.apd_move_update(%L, '{"qty":2,"reason":"koreksi jumlah diterima"}'::jsonb)$q$, :'mv_in'), 'P0001', '%minus%');
select zz_test.expect_error('E1e tanggal masa depan ditolak',
  format($q$select __APP__.apd_move_update(%L, jsonb_build_object('moved_on', current_date + 1, 'reason', 'koreksi tanggal terima'))$q$, :'mv_in'), 'P0001', '%masa depan%');
select __APP__.apd_move_update(:'mv_in', '{"qty":4,"ref_no":"MR-E1-REV","reason":"koreksi jumlah diterima"}'::jsonb);
select zz_test.check('E1f IN dikoreksi: stok 4-3=1, nilai baru tersimpan',
  zz_test.stk(:'wh', 'ED-01-01') = 1 and exists (select 1 from __APP__.apd_stock_moves where id = :'mv_in' and qty = 4 and ref_no = 'MR-E1-REV'));
select __APP__.apd_move_update(:'mv_out', jsonb_build_object('qty', 1, 'employee_id', '', 'recipient_name', 'Tim Vendor Uji', 'dest_location_id', :'site', 'reason', 'salah penerima dan jumlah'));
select zz_test.check('E1g OUT dikoreksi: penerima nama bebas + site, stok 3',
  zz_test.stk(:'wh', 'ED-01-01') = 3 and exists (select 1 from __APP__.apd_stock_moves where id = :'mv_out' and qty = 1 and employee_id is null and recipient_name = 'Tim Vendor Uji' and dest_location_id = :'site'));
select __APP__.apd_move_update(:'mv_out', jsonb_build_object('employee_id', :'e_rudi', 'dest_location_id', '', 'reason', 'ternyata untuk karyawan Rudi'));
select zz_test.check('E1h OUT ditautkan lagi ke karyawan: nama & site dari karyawan',
  exists (select 1 from __APP__.apd_stock_moves m join __APP__.employees e on e.id = m.employee_id where m.id = :'mv_out' and m.recipient_name = e.name and m.dest_location_id = e.location_id));
select zz_test.expect_error('E1i ganti barang ke barang tanpa stok ditolak (stok B jadi minus)',
  format($q$select __APP__.apd_move_update(%L, jsonb_build_object('item_id', %L, 'reason', 'barang yang dikirim ternyata B'))$q$, :'mv_out', :'it_b'), 'P0001', '%ED-01-02%minus%');
select zz_test.check('E1j log koreksi tercatat dengan alasan + nilai lama/baru',
  exists (select 1 from __APP__.apd_stock_moves_logs where record_id = :'mv_in' and action = 'correct' and note = 'koreksi jumlah diterima'
          and changes -> 'qty' ->> 'old' = '5' and changes -> 'qty' ->> 'new' = '4')
  and exists (select 1 from __APP__.apd_stock_moves_logs where record_id = :'mv_out' and action = 'correct' and changes -> 'site_tujuan' ->> 'new' = :'site_name'));
reset role;
-- stok yang sudah minus (data lama) tetap boleh dikoreksi selama tidak memperburuk
insert into __APP__.apd_stock_moves (company_code, warehouse_id, location_id, kind, item_id, qty, moved_on, dest_location_id, recipient_name, source)
select company_code, id, location_id, 'out', :'it_b', 4, current_date - 1, :'site', 'Data lama minus', 'import' from __APP__.apd_warehouses where id = :'wh'
returning id as mv_neg \gset
select zz_test.login('scm@demo.lourdes.test');
set role authenticated;
select __APP__.apd_move_update(:'mv_neg', '{"qty":2,"reason":"koreksi data lama yang minus"}'::jsonb);
select zz_test.check('E1k stok minus lama boleh dikoreksi ke arah benar (-4 → -2)', zz_test.stk(:'wh', 'ED-01-02') = -2);
select zz_test.expect_error('E1l koreksi yang memperburuk stok minus ditolak',
  format($q$select __APP__.apd_move_update(%L, '{"qty":3,"reason":"koreksi data lama yang minus"}'::jsonb)$q$, :'mv_neg'), 'P0001', '%minus%');
reset role;

-- ---------------------------------------------------------------- E2 koreksi pengajuan disetujui (baris 4 unit, sudah dikirim 2, diterima 1)
insert into __APP__.apd_requests (company_code, location_id, code, employee_id, recipient_name, reason, status, source, mr_no, approved_on, planned_on)
select e.company_code, e.location_id, 'APD-UJI-EDIT', e.id, e.name, 'periodic', 'approved', 'app', 'MR-EDIT-1', current_date - 5, current_date + 3
  from __APP__.employees e where e.id = :'e_rudi' returning id as req \gset
insert into __APP__.apd_request_lines (request_id, line_no, type_id, item_id, qty) values (:'req', 1, :'t_glass', :'it_a', 4) returning id as line \gset
select zz_test.login('scm@demo.lourdes.test');
set role authenticated;
select __APP__.apd_move_save(jsonb_build_object('warehouse_id', :'wh', 'kind', 'in', 'item_id', :'it_a', 'qty', 1, 'moved_on', current_date, 'request_line_id', :'line'));
select (__APP__.apd_move_save(jsonb_build_object('warehouse_id', :'wh', 'kind', 'out', 'item_id', :'it_a', 'qty', 2, 'moved_on', current_date, 'request_line_id', :'line', 'silent', true)) ->> 'id') as mv_line \gset
select zz_test.expect_error('E2a OUT tertaut tidak boleh melebihi sisa baris (4 - 0 lain = 4)',
  format($q$select __APP__.apd_move_update(%L, '{"qty":5,"reason":"koreksi jumlah kirim"}'::jsonb)$q$, :'mv_line'), 'P0001', '%maks. 4%');
select zz_test.expect_error('E2b OUT tertaut: barang beda jenis ditolak',
  format($q$select __APP__.apd_move_update(%L, jsonb_build_object('item_id', (select id from __APP__.apd_items where type_id = %L and is_active limit 1), 'reason', 'koreksi barang kirim'))$q$, :'mv_line', :'t_shoes'), 'P0001', '%jenis APD%');
select zz_test.expect_error('E2c qty baris tidak bisa dinaikkan',
  format($q$select __APP__.apd_request_amend(%L, jsonb_build_object('reason', 'tambah jumlah kacamata', 'lines', jsonb_build_array(jsonb_build_object('id', %L, 'qty', 5))))$q$, :'req', :'line'), 'P0001', '%tidak bisa dinaikkan%');
select zz_test.expect_error('E2d qty baris di bawah yang sudah dikirim ditolak',
  format($q$select __APP__.apd_request_amend(%L, jsonb_build_object('reason', 'kurangi jumlah kacamata', 'lines', jsonb_build_array(jsonb_build_object('id', %L, 'qty', 1))))$q$, :'req', :'line'), 'P0001', '%minimal 2%');
select zz_test.expect_error('E2e rencana kirim baru sebelum hari ini ditolak',
  format($q$select __APP__.apd_request_amend(%L, jsonb_build_object('reason', 'ubah rencana kirim', 'planned_on', current_date - 1))$q$, :'req'), 'P0001', '%rencana kirim%');
select __APP__.apd_request_amend(:'req', jsonb_build_object('reason', 'kurangi jumlah, sisa tidak dibutuhkan', 'planned_on', current_date + 7,
  'lines', jsonb_build_array(jsonb_build_object('id', :'line', 'qty', 2, 'item_id', :'it_b'))));
select zz_test.check('E2f koreksi tersimpan: qty 2 = terpenuhi, barang & rencana baru, satu log dengan ringkasan baris',
  exists (select 1 from __APP__.apd_request_progress where request_id = :'req' and fulfillment = 'full' and outstanding_total = 0)
  and exists (select 1 from __APP__.apd_request_lines where id = :'line' and qty = 2 and item_id = :'it_b')
  and exists (select 1 from __APP__.apd_requests where id = :'req' and planned_on = current_date + 7)
  and (select count(*) from __APP__.apd_requests_logs where record_id = :'req' and action = 'correct' and note = 'kurangi jumlah, sisa tidak dibutuhkan'
       and changes::text like '%qty 4 → 2%' and changes::text like '%barang ED-01-01 → ED-01-02%') = 1);
reset role;
update __APP__.apd_requests set status = 'cancelled' where id = :'req';
select zz_test.login('scm@demo.lourdes.test');
set role authenticated;
select zz_test.expect_error('E2g koreksi hanya untuk pengajuan disetujui',
  format($q$select __APP__.apd_request_amend(%L, '{"reason":"koreksi setelah batal"}'::jsonb)$q$, :'req'), 'P0001', '%sudah disetujui%');

-- ---------------------------------------------------------------- celah: jenis barang yang sudah dipakai tidak bisa diganti
select zz_test.expect_error('E3a jenis barang yang sudah dipakai tidak bisa diganti',
  format($q$select __APP__.apd_item_save(%L, jsonb_build_object('name', 'Kacamata Edit A', 'type_id', %L))$q$, :'it_a', :'t_shoes'), 'P0001', '%tidak bisa diganti%');
select (__APP__.apd_item_save(null, jsonb_build_object('code', 'ED-09-09', 'name', 'Barang Belum Dipakai', 'type_id', :'t_glass')) ->> 'id') as it_c \gset
select __APP__.apd_item_save(:'it_c', jsonb_build_object('name', 'Barang Belum Dipakai', 'type_id', :'t_shoes'));
select zz_test.check('E3b jenis barang yang belum dipakai boleh diganti', exists (select 1 from __APP__.apd_items where id = :'it_c' and type_id = :'t_shoes'));
reset role;

-- ---------------------------------------------------------------- E4 ukuran & riwayat awal (HR boleh)
select zz_test.login('hr@demo.lourdes.test');
set role authenticated;
select __APP__.apd_sizes_save(:'e_rudi', jsonb_build_object(:'t_shoes', '44', :'t_glass', 'Clear'));
select zz_test.check('E4a ukuran disimpan sekaligus',
  (select count(*) from __APP__.apd_employee_sizes where employee_id = :'e_rudi' and ((type_id = :'t_shoes' and size = '44') or (type_id = :'t_glass' and size = 'Clear'))) = 2);
select __APP__.apd_sizes_save(:'e_rudi', jsonb_build_object(:'t_glass', ''));
select zz_test.check('E4b ukuran kosong = dihapus', not exists (select 1 from __APP__.apd_employee_sizes where employee_id = :'e_rudi' and type_id = :'t_glass'));
select zz_test.expect_error('E4c riwayat bertanggal masa depan ditolak',
  format($q$select __APP__.apd_issue_history_save(null, jsonb_build_object('employee_id', %L, 'type_id', %L, 'issued_on', current_date + 1, 'reason', 'riwayat dari kartu APD'))$q$, :'e_rudi', :'t_shoes'), 'P0001', '%masa depan%');
select (__APP__.apd_issue_history_save(null, jsonb_build_object('employee_id', :'e_rudi', 'type_id', :'t_shoes', 'issued_on', current_date - 400, 'qty', 1, 'size', '44', 'reason', 'riwayat dari kartu APD lama')) ->> 'id') as hist \gset
select __APP__.apd_issue_history_save(:'hist', jsonb_build_object('type_id', :'t_shoes', 'issued_on', current_date - 100, 'qty', 1, 'size', '44', 'reason', 'tanggal terima salah ketik'));
select zz_test.check('E4d riwayat diubah, jatuh tempo ikut (pakai tanggal terbaru per jenis)',
  exists (select 1 from __APP__.apd_issue_history where id = :'hist' and issued_on = current_date - 100)
  and (select count(*) from __APP__.apd_issue_history_logs where record_id = :'hist' and action in ('create', 'correct')) = 2);
select __APP__.apd_issue_history_delete(:'hist', 'riwayat ganda dengan OUT');
select zz_test.check('E4e riwayat dihapus + log hapus', not exists (select 1 from __APP__.apd_issue_history where id = :'hist')
  and exists (select 1 from __APP__.apd_issue_history_logs where record_id = :'hist' and action = 'delete' and note = 'riwayat ganda dengan OUT'));
reset role;
select zz_test.login('karyawan@demo.lourdes.test');
set role authenticated;
select zz_test.expect_error('E4f karyawan tidak bisa mengubah ukuran',
  format($q$select __APP__.apd_sizes_save(%L, jsonb_build_object(%L, '40'))$q$, :'e_rudi', :'t_shoes'), '42501');
reset role;
select zz_test.login('admin@demo.lourdes.test');
set role authenticated;
select zz_test.check('E4g Audit Trail memuat riwayat APD',
  exists (select 1 from __APP__.audit_trail(array['apd_issue_history'], null, null, now() - interval '1 day', now() + interval '1 day', null, 50) where record_id = :'hist'));
reset role;
