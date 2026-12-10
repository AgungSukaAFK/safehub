-- =====================================================================================
-- Uji 39: butir checklist berukuran (min/maks + satuan) & berkondisi, hasil otomatis yang bisa diubah (komentar wajib).
-- =====================================================================================
\set ON_ERROR_STOP on
set client_min_messages = notice;

select id as site from public.locations where name = 'Site MIFA' \gset
select id as u_pengawas from public.profiles where email = 'pengawas@demo.lourdes.test' \gset
select id as obj from __APP__.inspection_objects where code = 'P3K-0001' \gset

-- ================================================================ rumus hasil otomatis
select zz_test.check('B1a angka: batas termasuk, di luar rentang tidak sesuai, kosong = belum ada hasil',
  __APP__.inspection_item_verdict('quantity', 5, null, null, 5, null) = 'compliant'
  and __APP__.inspection_item_verdict('quantity', 5, null, null, 4.999, null) = 'noncompliant'
  and __APP__.inspection_item_verdict('quantity', null, 80, null, 80.5, null) = 'noncompliant'
  and __APP__.inspection_item_verdict('quantity', 10, 15, null, 12.5, null) = 'compliant'
  and __APP__.inspection_item_verdict('quantity', 5, null, null, null, null) is null);
\set opts '[{"label":"Baik","ok":true},{"label":"Rusak","ok":false}]'
select zz_test.check('B1b kondisi & gabungan: sesuai hanya bila semua syarat terpenuhi',
  __APP__.inspection_item_verdict('condition', null, null, :'opts', null, 'Baik') = 'compliant'
  and __APP__.inspection_item_verdict('condition', null, null, :'opts', null, 'Rusak') = 'noncompliant'
  and __APP__.inspection_item_verdict('quantity_condition', 2, null, :'opts', 3, 'Rusak') = 'noncompliant'
  and __APP__.inspection_item_verdict('quantity_condition', 2, null, :'opts', 1, 'Baik') = 'noncompliant'
  and __APP__.inspection_item_verdict('quantity_condition', 2, null, :'opts', 2, 'Baik') = 'compliant'
  and __APP__.inspection_item_verdict('quantity_condition', 2, null, :'opts', 2, null) is null
  and __APP__.inspection_item_verdict('check', null, null, null, 2, 'Baik') is null);

-- ================================================================ template
create or replace function zz_test.tpl(p_id uuid, p_items jsonb) returns uuid language sql as $$
  select (__APP__.inspection_template_save(p_id, jsonb_build_object('type_code', 'first_aid_fire', 'name', 'UJI Butir Ukur',
    'object_kinds', '["p3k"]'::jsonb, 'finding_category', 'equipment_ppe', 'items', p_items)) ->> 'id')::uuid;
$$;
grant execute on function zz_test.tpl(uuid, jsonb) to authenticated;

select zz_test.login('hse@demo.lourdes.test');
set role authenticated;
select zz_test.expect_error('B2a tanpa minimal/maksimal ditolak (nomor butir disebut)',
  $q$select zz_test.tpl(null, '["Butir biasa",{"text":"Perban","kind":"quantity","unit_code":"pcs"}]')$q$, 'P0001', 'Butir 2:%minimal dan/atau maksimal%');
select zz_test.expect_error('B2b minimal > maksimal ditolak',
  $q$select zz_test.tpl(null, '[{"text":"Perban","kind":"quantity","qty_min":5,"qty_max":2,"unit_code":"pcs"}]')$q$, 'P0001', '%melebihi maksimal%');
select zz_test.expect_error('B2c satuan wajib dari Master Data',
  $q$select zz_test.tpl(null, '[{"text":"Perban","kind":"quantity","qty_min":5,"unit_code":"karung"}]')$q$, 'P0001', '%satuan%');
select zz_test.expect_error('B2d angka negatif ditolak',
  $q$select zz_test.tpl(null, '[{"text":"Perban","kind":"quantity","qty_min":-1,"unit_code":"pcs"}]')$q$, 'P0001', '%0 ke atas%');
select zz_test.expect_error('B2e angka berupa teks ditolak',
  $q$select zz_test.tpl(null, '[{"text":"Perban","kind":"quantity","qty_min":"lima","unit_code":"pcs"}]')$q$, 'P0001', '%harus angka%');
select zz_test.expect_error('B2f kondisi tanpa pilihan sesuai ditolak',
  $q$select zz_test.tpl(null, '[{"text":"Kotak","kind":"condition","options":[{"label":"Rusak","ok":false},{"label":"Hilang","ok":false}]}]')$q$, 'P0001', '%pilihan kondisi%');
select zz_test.expect_error('B2g pilihan kondisi kembar ditolak',
  $q$select zz_test.tpl(null, '[{"text":"Kotak","kind":"condition","options":[{"label":"Baik","ok":true},{"label":"baik ","ok":false}]}]')$q$, 'P0001', '%pilihan kondisi%');
select zz_test.expect_error('B2h kondisi tanpa daftar pilihan ditolak',
  $q$select zz_test.tpl(null, '[{"text":"Kotak","kind":"condition"}]')$q$, 'P0001', '%pilihan kondisi%');
select zz_test.tpl(null, '["Kotak mudah dijangkau", "  ",
  {"text":"Perban","kind":"quantity","qty_min":5,"unit_code":"pcs"},
  {"text":"Tekanan tabung","kind":"quantity","qty_min":10.5,"qty_max":15,"unit_code":"bar"},
  {"text":"Fisik kotak","kind":"condition","options":[{"label":" Baik ","ok":true},{"label":"Rusak","ok":false}]},
  {"text":"Gunting","kind":"quantity_condition","qty_min":1,"unit_code":"pcs","options":[{"label":"Baik","ok":true},{"label":"Rusak","ok":false}]}]') as tpl \gset
select zz_test.check('B2i template campuran tersimpan (teks = butir biasa, kosong diabaikan, label dirapikan)',
  (select string_agg(line_no || ':' || kind, ',' order by line_no) from __APP__.inspection_template_items where template_id = :'tpl')
    = '1:check,2:quantity,3:quantity,4:condition,5:quantity_condition'
  and (select options -> 0 ->> 'label' from __APP__.inspection_template_items where template_id = :'tpl' and line_no = 4) = 'Baik');
select zz_test.expect_error('B2j butir tidak bisa ditulis langsung',
  format($q$update __APP__.inspection_template_items set qty_min = 1 where template_id = %L$q$, :'tpl'), '42501');

-- ================================================================ pelaksanaan
select __APP__.inspection_schedule(jsonb_build_object('template_id', :'tpl', 'location_id', :'site', 'object_ids', jsonb_build_array(:'obj'),
  'planned_at', (now() + interval '1 day')::text, 'inspector_id', :'u_pengawas')) ->> 'id' as ins \gset
reset role;
select zz_test.login('pengawas@demo.lourdes.test');
set role authenticated;
select __APP__.inspection_start(:'ins');
select zz_test.check('B3a syarat & nama satuan disalin ke jawaban',
  (select kind = 'quantity' and qty_min = 10.5 and qty_max = 15 and unit_label = 'bar' from __APP__.inspection_answers where inspection_id = :'ins' and line_no = 3));
reset role;

-- snapshot: satuan dinonaktifkan + template diubah tidak memengaruhi inspeksi berjalan
select zz_test.login('admin@demo.lourdes.test');
set role authenticated;
update __APP__.master_items set is_active = false where kind = 'inspection_unit' and code = 'bar';
select zz_test.tpl(:'tpl', '[{"text":"Tekanan tabung","kind":"quantity","qty_min":1,"unit_code":"bar"}]');
select zz_test.check('B3b satuan nonaktif yang sudah dipakai template tetap diterima; inspeksi berjalan tidak berubah',
  (select count(*) from __APP__.inspection_template_items where template_id = :'tpl') = 1
  and (select count(*) from __APP__.inspection_answers where inspection_id = :'ins') = 5
  and (select qty_min from __APP__.inspection_answers where inspection_id = :'ins' and line_no = 3) = 10.5);
select zz_test.expect_error('B3c satuan nonaktif ditolak untuk template lain',
  $q$select zz_test.tpl(null, '[{"text":"Tekanan","kind":"quantity","qty_min":1,"unit_code":"bar"}]')$q$, 'P0001', '%satuan%');
update __APP__.master_items set is_active = true where kind = 'inspection_unit' and code = 'bar';
reset role;

select zz_test.login('pengawas@demo.lourdes.test');
set role authenticated;
select zz_test.expect_error('B4a pilihan kondisi di luar daftar ditolak',
  format($q$select __APP__.inspection_save_answers(%L, '[{"line_no":4,"answer":"","option_value":"Hilang"}]')$q$, :'ins'), 'P0001', '%kondisi tidak dikenal%');
select zz_test.expect_error('B4b jumlah negatif ditolak',
  format($q$select __APP__.inspection_save_answers(%L, '[{"line_no":2,"answer":"","qty_value":-2}]')$q$, :'ins'), 'P0001', '%0 ke atas%');
select __APP__.inspection_save_answers(:'ins', '[{"line_no":1,"answer":"compliant","qty_value":9},{"line_no":2,"answer":"","qty_value":3},
  {"line_no":3,"answer":"","qty_value":10.5},{"line_no":4,"answer":"compliant","option_value":"Rusak"},{"line_no":5,"answer":"compliant","qty_value":1}]');
select zz_test.check('B4c hasil otomatis diisi; jawaban eksplisit dipertahankan; butir biasa tidak menyimpan jumlah',
  (select string_agg(coalesce(answer, '-') || '/' || coalesce(auto_answer, '-'), ' ' order by line_no) from __APP__.inspection_answers where inspection_id = :'ins')
    = 'compliant/- noncompliant/noncompliant compliant/compliant compliant/noncompliant compliant/-'
  and (select qty_value is null from __APP__.inspection_answers where inspection_id = :'ins' and line_no = 1));
select zz_test.expect_error('B5a kirim ditolak bila kondisi belum diisi',
  format($q$select __APP__.inspection_submit(%L)$q$, :'ins'), 'P0001', 'Butir 5:%');
select __APP__.inspection_save_answers(:'ins', '[{"line_no":5,"answer":"na"}]');
select zz_test.expect_error('B5b kirim ditolak bila hasil otomatis diubah tanpa komentar',
  format($q$select __APP__.inspection_submit(%L)$q$, :'ins'), 'P0001', 'Butir 4:%komentar wajib%');
select __APP__.inspection_save_answers(:'ins', '[{"line_no":4,"answer":"compliant","option_value":"Rusak","comment":"Hanya goresan kecil"}]');
select __APP__.inspection_submit(:'ins', jsonb_build_array(
  jsonb_build_object('line_no', 2, 'risk_level', 'high', 'pic_id', :'u_pengawas', 'due_date', (current_date + 5)::text))) as r \gset
select zz_test.check('B5c terkirim: 3 sesuai (satu diubah), 1 tidak sesuai, 1 N/A tanpa nilai',
  (select summary from __APP__.inspections where id = :'ins') = '{"compliant":3,"noncompliant":1,"na":1,"findings":1}'::jsonb);
select zz_test.check('B5d uraian temuan otomatis memuat hasil ukur & syarat',
  (select f.description like '%Perban. Ditemukan 3 pcs (syarat minimal 5 pcs)' from __APP__.findings f
     join __APP__.inspection_answers a on a.finding_id = f.id where a.inspection_id = :'ins'),
  (select f.description from __APP__.findings f join __APP__.inspection_answers a on a.finding_id = f.id where a.inspection_id = :'ins'));
reset role;
