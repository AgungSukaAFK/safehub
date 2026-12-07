-- =====================================================================================
-- 33: impor APD mencocokkan site lewat KODE lokasi juga (permintaan user 2026-12-07).
-- Urutan: nama persis → kode persis (public.locations.code, mis. MAN / HO8) → satu lokasi aktif yang namanya memuat teks itu
-- sebagai kata. Kolom `code` dibaca lewat to_jsonb supaya tetap jalan di stub dev yang belum punya kolom itu.
-- =====================================================================================
create or replace function __APP__.apd_import_site(p text)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v uuid; n integer; t text := btrim(coalesce(p, ''));
begin
  if t = '' then return null; end if;
  select id into v from public.locations where lower(name) = lower(t);
  if v is not null then return v; end if;
  select count(*), min(l.id::text)::uuid into n, v from public.locations l where lower(btrim(coalesce(to_jsonb(l) ->> 'code', ''))) = lower(t);
  if n = 1 then return v; end if;
  if n > 1 then raise exception 'Kode site "%" dipakai lebih dari satu lokasi; tulis nama lengkap seperti di Safe Hub.', t using errcode = 'P0001'; end if;
  select count(*), min(id::text)::uuid into n, v from public.locations
   where is_active and lower(name) ~ ('(^|[^a-z0-9])' || regexp_replace(lower(t), '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g') || '($|[^a-z0-9])');
  if n = 1 then return v; end if;
  raise exception 'Site "%" %.', t, case when n > 1 then 'cocok dengan lebih dari satu lokasi; tulis nama lengkap atau kode lokasi seperti di Safe Hub' else 'tidak ditemukan' end using errcode = 'P0001';
end $$;
revoke execute on function __APP__.apd_import_site(text) from public, anon, authenticated;
