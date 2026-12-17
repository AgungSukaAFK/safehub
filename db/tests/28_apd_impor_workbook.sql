-- =====================================================================================
-- Uji 40: impor workbook Monitoring APD berulang (apd_import_workbook). Setelah 16-23. Semua dalam satu transaksi yang dibatalkan.
-- =====================================================================================
\set ON_ERROR_STOP on
set client_min_messages = notice;
begin;
-- mulai dari nol: mutasi & pengajuan data lama milik uji lain tidak ikut dihitung
delete from __APP__.apd_stock_moves where source = 'import';
delete from __APP__.apd_requests where source = 'import';
select id as wh from __APP__.apd_warehouses where name = 'Gudang HO' \gset
select id as site from public.locations where name = 'Site MIFA' \gset
select id as e_rudi from __APP__.employees where code = 'GMI-0017' \gset
\set pl '{"opening_date":"2026-10-01","items":[{"n":3,"code":"WB-01","name":"Uji Workbook A","type":"safety_glove","brand":"Lourdes","size":null,"uom":"Pcs"},{"n":4,"code":"WB-02","name":"Uji Workbook B","type":"safety_glass","brand":null,"size":"Clear","uom":"Pcs"}],"opening":[{"n":3,"code":"WB-01","qty":10}],"ins":[{"n":3,"code":"WB-02","qty":5,"date":"2026-10-05","ref":"MR-1","pic":"Istiq","note":null}],"outs":[{"n":3,"code":"WB-01","qty":1,"date":"2026-10-06","bast":null,"pic":null,"site":"MIFA","name":"Rudi H","note":null},{"n":4,"code":"WB-01","qty":1,"date":"2026-10-06","bast":null,"pic":null,"site":"MIFA","name":"Rudi H","note":null},{"n":5,"code":"WB-02","qty":2,"date":"2026-10-07","bast":null,"pic":null,"site":"MIFA","name":"Vendor X","note":null}],"requests":[{"site":"MIFA","name":"Rudi H","mr":null,"date":null,"rows":[5],"lines":[{"code":"WB-01","qty":3,"supplied":1,"note":null}]},{"site":"MIFA","name":"Vendor X","mr":"MR-9","date":"2026-10-02","rows":[6],"lines":[{"code":"WB-02","qty":2,"supplied":2,"note":null}]}]}'
create function zz_test.wb(p_mode text, p_sec text, p_pl jsonb, p_extra jsonb default '{}') returns jsonb language sql as $$
  select __APP__.apd_import_workbook('GMI', jsonb_build_object('MIFA', (select id from public.locations where name = 'Site MIFA')), p_pl,
    (select id from __APP__.apd_warehouses where name = 'Gudang HO'), jsonb_build_object('mode', p_mode, 'sections', string_to_array(p_sec, ','), 'filename', 'uji.xlsx') || p_extra);
$$;
create function zz_test.stok(p_code text) returns integer language sql security definer set search_path = '' as $$
  select __APP__.apd_stock_qty((select id from __APP__.apd_warehouses where name = 'Gudang HO'), (select id from __APP__.apd_items where code = p_code));
$$;
grant execute on all functions in schema zz_test to authenticated;
\set all 'items,opening,in,out,requests'

-- ---------------------------------------------------------------- hak & parameter
select zz_test.login('pengawas@demo.lourdes.test');
set local role authenticated;
select zz_test.expect_error('W1a pengawas tidak bisa mengimpor', format('select zz_test.wb(%L, %L, %L)', 'upsert', :'all', :'pl'), '42501');
reset role;
select zz_test.login('scm@demo.lourdes.test');
set local role authenticated;
select zz_test.expect_error('W1b ganti data wajib beralasan', format('select zz_test.wb(%L, %L, %L)', 'replace', :'all', :'pl'), 'P0001', '%Alasan%');
select zz_test.expect_error('W1c hapus transaksi aplikasi hanya admin',
  format('select zz_test.wb(%L, %L, %L, %L)', 'replace', :'all', :'pl', '{"delete_scope":"all","reason":"uji hapus semua"}'), '42501');
select zz_test.expect_error('W1d kode di luar master ditolak bila master barang tidak dicentang', format('select zz_test.wb(%L, %L, %L)', 'upsert', 'in', :'pl'), 'P0001', '%WB-02%');
select zz_test.expect_error('W1e site tanpa lokasi ditolak', format('select zz_test.wb(%L, %L, %L)', 'upsert', :'all', replace(:'pl', '"MIFA"', '"ENTAH"')), 'P0001', '%ENTAH%');

-- ---------------------------------------------------------------- pratinjau & impor pertama
select zz_test.wb('upsert', :'all', :'pl', '{"dry_run":true}') as r \gset
select zz_test.check('W2a pratinjau melaporkan hasil tanpa menulis apa pun',
  (:'r'::jsonb #>> '{counts,out.new}')::int = 3 and (:'r'::jsonb #>> '{counts,requests.new}')::int = 2
  and not exists (select 1 from __APP__.apd_items where code = 'WB-01') and not exists (select 1 from __APP__.import_jobs where target = 'apd_workbook'), :'r');
select zz_test.wb('upsert', :'all', :'pl') as r \gset
select zz_test.check('W2b impor: stok = SO + IN - OUT, dua OUT identik sama-sama masuk',
  zz_test.stok('WB-01') = 8 and zz_test.stok('WB-02') = 3
  and exists (select 1 from jsonb_array_elements(:'r'::jsonb -> 'stock') s where s ->> 'code' = 'WB-01' and s ->> 'before' = '0' and s ->> 'after' = '8' and s ->> 'excel' = '8')
  and exists (select 1 from __APP__.import_jobs where target = 'apd_workbook' and mode = 'upsert' and failed_count = 0), :'r');
select zz_test.wb('upsert', :'all', :'pl') as r \gset
select zz_test.check('W2c file yang sama diimpor lagi: tidak ada yang dobel',
  :'r'::jsonb -> 'counts' @> '{"in.same":1,"out.same":3,"opening.same":1,"requests.same":2,"items.same":2}' and zz_test.stok('WB-01') = 8, :'r');

-- ---------------------------------------------------------------- mode
select jsonb_set(jsonb_set(jsonb_set(:'pl'::jsonb, '{ins,0,qty}', '7'), '{opening,0,qty}', '12'), '{requests,0,lines,0,supplied}', '2')
       || jsonb_build_object('outs', (:'pl'::jsonb -> 'outs') || '[{"n":6,"code":"WB-02","qty":1,"date":"2026-10-08","bast":null,"pic":null,"site":"MIFA","name":"Orang Baru","note":null}]'::jsonb) as pl2 \gset
select zz_test.wb('insert', :'all', :'pl2') as r \gset
select zz_test.check('W3a Tambah baru: hanya baris baru masuk, yang berbeda tidak diubah',
  :'r'::jsonb -> 'counts' @> '{"in.exists":1,"opening.exists":1,"out.new":1,"requests.exists":1}' and zz_test.stok('WB-01') = 8 and zz_test.stok('WB-02') = 2, :'r');
select jsonb_set(:'pl2'::jsonb, '{outs,3,name}', '"Orang Lain"') as pl3 \gset
select zz_test.wb('update', :'all', :'pl3') as r \gset
select zz_test.check('W3b Perbarui: yang sudah ada diubah, baris baru dilewati',
  :'r'::jsonb -> 'counts' @> '{"in.updated":1,"opening.updated":1,"out.skipped":1,"requests.updated":1,"out.missing":1}' and zz_test.stok('WB-01') = 10 and zz_test.stok('WB-02') = 4, :'r');
reset role;
select zz_test.check('W3c perubahan masuk riwayat mutasi & pengajuan',
  exists (select 1 from __APP__.apd_stock_moves_logs where action = 'update' and note like 'Impor Excel uji.xlsx%' and changes -> 'qty' ->> 'new' = '7')
  and exists (select 1 from __APP__.apd_requests_logs where action = 'update' and changes -> 'baris' ->> 'new' like '%WB-01%terkirim 1 → 2%'));

-- ---------------------------------------------------------------- transaksi & koreksi di aplikasi
select zz_test.login('scm@demo.lourdes.test');
set local role authenticated;
select __APP__.apd_move_save(jsonb_build_object('warehouse_id', :'wh', 'kind', 'out', 'item_id', (select id from __APP__.apd_items where code = 'WB-01'), 'qty', 2, 'moved_on', '2026-10-09',
  'dest_location_id', :'site', 'employee_id', :'e_rudi')) \g /dev/null
select jsonb_set(:'pl2'::jsonb, '{outs}', (:'pl2'::jsonb -> 'outs') || '[{"n":7,"code":"WB-01","qty":2,"date":"2026-10-09","bast":"BAST-7","pic":null,"site":"MIFA","name":"Rudi Hartono","note":null}]'::jsonb) as pl4 \gset
select zz_test.wb('upsert', :'all', :'pl4') as r \gset
select zz_test.check('W4a OUT yang sudah dicatat di aplikasi tidak dobel dan tidak diubah',
  (:'r'::jsonb #>> '{counts,out.app}')::int = 1 and zz_test.stok('WB-01') = 8
  and exists (select 1 from __APP__.apd_stock_moves where source = 'app' and employee_id = :'e_rudi' and moved_on = '2026-10-09' and ref_no is null), :'r');
select id as mv_in from __APP__.apd_stock_moves where kind = 'in' and source = 'import' and ref_no = 'MR-1' \gset
select id as mv_v from __APP__.apd_stock_moves where kind = 'out' and source = 'import' and recipient_name = 'Vendor X' \gset
reset role;
update __APP__.apd_stock_moves set moved_on = '2026-10-15', qty = 6 where id = :'mv_in';      -- = koreksi tanggal + jumlah di aplikasi
set local role authenticated;
select __APP__.apd_move_void(:'mv_v', 'Salah catat, tidak jadi dikirim') \g /dev/null
select zz_test.wb('upsert', :'all', :'pl4') as r \gset
select zz_test.check('W4b baris yang dikoreksi di aplikasi tetap dikenali (diperbarui, bukan dobel); yang dibatalkan tidak dihidupkan',
  :'r'::jsonb -> 'counts' @> '{"in.updated":1,"out.voided":1}' and not (:'r'::jsonb -> 'counts' ? 'in.new') and zz_test.stok('WB-02') = 6, :'r');

-- ---------------------------------------------------------------- ganti data
select __APP__.apd_link_recipient('Rudi H', :'site', :'e_rudi') \g /dev/null
select zz_test.wb('replace', 'in,out', :'pl', '{"reason":"Ganti dengan Excel terbaru"}') as r \gset
select zz_test.check('W5a Ganti data: hanya hasil impor bagian terpilih yang dihapus; transaksi aplikasi & stok awal tetap',
  :'r'::jsonb -> 'counts' @> '{"in.deleted":1,"out.deleted":4,"in.new":1,"out.new":3}' and not (:'r'::jsonb -> 'counts' ? 'opening.deleted')
  and zz_test.stok('WB-02') = 3 and zz_test.stok('WB-01') = 8, :'r');
select zz_test.check('W5b tautan manual ke karyawan dipertahankan setelah ganti data',
  (select count(*) from __APP__.apd_stock_moves where source = 'import' and recipient_name = 'Rudi H' and employee_id = :'e_rudi') = 2);
reset role;
select zz_test.check('W5c salinan baris terhapus ada di riwayat',
  exists (select 1 from __APP__.apd_stock_moves_logs where record_id = :'mv_in' and action = 'delete' and changes ->> 'qty' = '7' and note like '%Ganti dengan Excel terbaru%'));

-- pengajuan lama yang sudah dilanjutkan di aplikasi dipertahankan
select ln.id as line_id, rq.id as req_id from __APP__.apd_request_lines ln join __APP__.apd_requests rq on rq.id = ln.request_id where rq.source = 'import' and rq.recipient_name = 'Rudi H' \gset
set local role authenticated;
select __APP__.apd_move_save(jsonb_build_object('warehouse_id', :'wh', 'kind', 'out', 'item_id', (select id from __APP__.apd_items where code = 'WB-01'), 'qty', 1, 'moved_on', '2026-10-20', 'request_line_id', :'line_id')) \g /dev/null
select zz_test.wb('replace', 'requests', :'pl2', '{"reason":"Ganti dengan Excel terbaru"}') as r \gset
select zz_test.check('W5d pengajuan lama yang punya pengiriman dari aplikasi dipertahankan; QTY SUPPLY tidak dihitung dua kali',
  (:'r'::jsonb ->> 'kept_requests')::int = 1 and (:'r'::jsonb #>> '{counts,requests.deleted}')::int = 1 and (:'r'::jsonb #>> '{counts,requests.new}')::int = 1
  and (select supplied = 2 and outstanding = 1 from __APP__.apd_request_line_progress where line_id = :'line_id'), :'r');
reset role;

-- admin: hapus juga transaksi aplikasi di gudang itu
select count(*) as req_app from __APP__.apd_requests where source = 'app' \gset
select zz_test.login('admin@demo.lourdes.test');
set local role authenticated;
select zz_test.wb('replace', :'all', :'pl', '{"delete_scope":"all","reason":"Mulai ulang dari Excel"}') as r \gset
select zz_test.check('W6a hapus semua: stok gudang = Excel persis, barang di luar Excel dinonaktifkan',
  not exists (select 1 from jsonb_array_elements(:'r'::jsonb -> 'stock') s where s ->> 'after' <> s ->> 'excel')
  and not exists (select 1 from __APP__.apd_items where is_active and code not in ('WB-01', 'WB-02')), :'r');
reset role;
select zz_test.check('W6b pengajuan yang dibuat di aplikasi tidak pernah dihapus', (select count(*) from __APP__.apd_requests where source = 'app') = :req_app);
select zz_test.check('W6c trigger log aktif kembali', not exists (select 1 from pg_trigger where tgname in ('apd_stock_moves_log', 'apd_requests_log', 'apd_items_log') and tgenabled = 'D'
  and tgrelid in ('__APP__.apd_stock_moves'::regclass, '__APP__.apd_requests'::regclass, '__APP__.apd_items'::regclass)));
rollback;
