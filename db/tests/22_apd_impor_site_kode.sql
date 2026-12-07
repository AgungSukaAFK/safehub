-- =====================================================================================
-- Uji 33: pencocokan site impor APD lewat kode lokasi. Stub dev tidak punya locations.code → ditambah di sini (produksi punya).
-- =====================================================================================
\set ON_ERROR_STOP on
set client_min_messages = notice;

alter table public.locations add column if not exists code text;
insert into public.locations (name, code) values ('SITE MANADO UJI', 'MANU'), ('GMI HO UJI', 'HO8U'), ('GIS HO UJI', 'GISU'), ('Lokasi Kembar A', 'KMB'), ('Lokasi Kembar B', 'KMB')
on conflict (name) do update set code = excluded.code;

select zz_test.check('K1a kode persis (beda huruf besar) cocok',
  __APP__.apd_import_site('manu') = (select id from public.locations where name = 'SITE MANADO UJI')
  and __APP__.apd_import_site('HO8U') = (select id from public.locations where name = 'GMI HO UJI'));
select zz_test.check('K1b nama persis tetap didahulukan', __APP__.apd_import_site('gis ho uji') = (select id from public.locations where name = 'GIS HO UJI'));
select zz_test.check('K1c kata di nama tetap jalan bila tidak ada kode', __APP__.apd_import_site('MIFA') = (select id from public.locations where name = 'Site MIFA'));
select zz_test.expect_error('K1d kode dipakai dua lokasi ditolak', $q$select __APP__.apd_import_site('KMB')$q$, 'P0001', '%lebih dari satu lokasi%');
select zz_test.expect_error('K1e kata yang ambigu tetap ditolak', $q$select __APP__.apd_import_site('UJI')$q$, 'P0001', '%lebih dari satu%');

delete from public.locations where name in ('SITE MANADO UJI', 'GMI HO UJI', 'GIS HO UJI', 'Lokasi Kembar A', 'Lokasi Kembar B');
