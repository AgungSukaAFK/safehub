# CLAUDE.md: Safe Hub (safehub)

Starter untuk semua app Lourdes. Panduan awal: [frontend-guide.md](frontend-guide.md),
[backend-guide.md](backend-guide.md). Dibuat dari lourdes-boilerplate pada 2026-11-20. Setelah boilerplate jadi,
**kode di repo ini** yang menjadi sumber kebenaran; guide hanya panduan awal (tidak di-patch).

@AGENTS.md

## Penanda boilerplate

Nilai `safehub` / `safehub` / `Safe Hub` (di `lib/app-config.ts`, `db/` lewat
placeholder `__APP__`/`__HOST__`/`__NAME__`, seed `@demo.lourdes.test`) adalah penanda boilerplate. App
nyata menggantinya lewat `scripts/create-app.sh`. Kalau masih terlihat di app nyata: belum diganti.

File bertanda `[starter-standar] direkonstruksi` ditulis ulang dari deskripsi guide karena
`lourdes-db/templates/next-app` tidak tersedia saat boilerplate dibuat. Selaraskan dengan template asli
saat tersedia.

## Arsitektur singkat (termasuk penyimpangan dari standar-app.md)

- Next.js 16.4 (`proxy.ts`), React 19.3, Tailwind 4, shadcn `base-nova` (Base UI), zod 3. Versi dipin.
- **`cacheComponents` dimatikan**: pola standar memakai `requireAccess()` di layout dan loader server
  dinamis per request. Dengan Cache Components, setiap baca cookie wajib di dalam `<Suspense>`.
- Data: Server Component + loader `lib/<domain>.ts`; tulis lewat Server Action → RPC/tabel dengan sesi
  user + RLS. Tidak ada secret key Supabase.
- Client Supabase schema default = schema app (`APP_ID`); platform lewat `.schema("public")`.
- **Menyimpang dari standar §8 (disetujui di frontend-guide)**: sidebar + top bar (bukan header
  `max-w-7xl`); 4 mode tema + aksen (standar: belum ada mode gelap); satu channel realtime global untuk
  notifikasi (+ satu channel di halaman Bantuan).
- Preferensi per perangkat: hanya lewat `lib/storage.ts` (prefix `<app_id>:`).
- Layout `(app)` membaca akses, company, `my_apps`, dan badge SEKALI di server lalu membaginya lewat
  `AppProvider` (`useApp()`); client component tidak query ulang data sesi.
- `Content` (`components/list/content.tsx`) sengaja bukan `<Card>`: Card base-nova memakai
  `overflow-hidden` yang mematikan header tabel sticky.
- Wrapper `PopoverContent`/`DropdownMenuContent` ditambah `collisionPadding` (default 8).
- `cctv(e, { immediate: true })` untuk event yang sesinya hilang di request yang sama (logout).
- **Kit list**: `page.tsx` (server) memanggil loader → baris data biasa → `<fitur>-table.tsx` (client)
  yang berisi `COLUMNS: Column<Row>[]` (konstanta di luar komponen) + `DataTable`. Kolom harus di client
  karena urutannya bisa digeser user. Semua kontrol list di dalam `<ListProvider>` (URL via
  startTransition). Chip filter = data `{key,label,value,params}` disusun server.
- **Kit form**: `FormSummaryLayout` membungkus SELURUH isi halaman form (panel fixed hanya mendorong isi
  layout itu). Submit panel = `requestSubmit()` form induk → Server Action. Nilai field via state
  terkontrol atau `useWatchedForm`; draft via `useFormDraft` + `DraftBanner`.
- **Detail**: `ApprovalPath` membaca `ApprovalStepView` (lib/approval-types.ts); `ActivityLogDialog`
  memuat `<entity>_logs` lewat `loadActivityLogAction` (whitelist `LOG_ENTITIES` di lib/actions/common.ts).
- `useNow()` untuk waktu saat render (Date.now() di render dilarang lint).
- **Contoh dokumen (Pengajuan, hapus saat app punya dokumen asli)**: `lib/pengajuan.ts` (loader SATU
  sumber: `parsePengajuanParams` → `listPengajuan` untuk tabel & ekspor `all: true`, `getPengajuanDetail`),
  `lib/pengajuan-rules.ts` (zod, `newItem`, FIELD_LABELS; aman client+server), `app/(app)/pengajuan/`
  (`actions.ts`, `pengajuan-table.tsx`, `pengajuan-form.tsx` untuk baru & `[id]/ubah`, `[id]/pengajuan-detail.tsx`,
  `ekspor/route.ts`, `[id]/ekspor/route.ts`). Form mengirim JSON `payload` + `intent` (`draft`/`ajukan`).
- Fungsi yang dipanggil di Server Component tidak boleh berasal dari file `"use client"` (taruh di lib bersama).
- Lampiran: browser → Storage `<host>-lampiran/<record_id>/<nama>` langsung (tanpa tabel); daftar via
  `storage.list(id)`. Catatan: policy baca bucket saat ini cukup `viewer` (path berisi uuid dokumen).
- Excel: `lib/excel.ts` (`buildWorkbook` + sheet Keterangan, `xlsxResponse`, `excelFileName`), HANYA server.
- Cetak: `PrintableDocument` (render `print-only` di halaman detail, ukuran px, paginasi diukur) +
  `printWithFileName(code)` + `logPrintAction` (CCTV). `?cetak=qr|basah` memicu cetak otomatis.
  Semua dokumen cetak dipasang lewat `PrintPortal` (`components/print/print-portal.tsx`, langsung di `<body>`): CSS
  `body:has(> .printable-document.print-only)` menyembunyikan semua isi lain, jadi komponen cetak boleh dipasang di dalam `.no-print`
  (mis. tombol aksi PageHeader). Kop baku `PrintKop` = logo + identitas company kiri, logo Lourdes (`LourdesMark`, `/lourdes.png`) kanan,
  garis ganda, judul + kotak nomor/tanggal; `PrintMeta` (data dokumen), `PrintSignatures`, `PrintFooter` (pencetak · logo · halaman).
  Dokumen panjang yang mengalir (Laporan Periode, `laporan-print.tsx`) memakai tabel thead/tfoot (kop diulang tiap halaman) + kelas
  `print-flow` (nomor halaman dari `@page print-flow`). Formulir Investigasi tetap replika formulir GMI (hanya ditambah logo Lourdes di kaki).
- Push: `sendPushForNotifications(notificationIds(rpcResult))` setelah RPC engine (no-op tanpa VAPID env).
- **Notifikasi**: `NotificationProvider` (di layout `(app)`) = satu-satunya channel realtime global
  (`postgres_changes` INSERT `notifications` milik user) → badge (`refreshBadgesAction`), suara
  (`lib/notifications/sound.ts`), notifikasi browser via SW (tab tidak fokus) / toast (tab fokus), event
  `NOTIFICATION_EVENT` untuk halaman terbuka. Pengaturan per perangkat: `useNotificationSettings`
  (`components/notifications/notification-settings.tsx`, dipakai juga di Profil F7).
- **PWA/offline** (`public/sw.js`, `components/pwa/*`, `lib/offline/*`, `lib/pwa/*`): baca offline + draft,
  tanpa antrian tulis. SW: statis cache-first (`static-<CACHE_VERSION>`), navigasi network-first 4 s →
  `pages-<userId>` (30 halaman, 3 hari) → `/~offline`. **Naikkan `CACHE_VERSION`** setiap `sw.js` atau
  `/~offline` berubah. Pemilik cache dikirim `PwaUser` (`set-user`); Keluar → `clear-user-cache`; halaman
  sensitif pakai `<NoOffline />`. Akses cache di SW selalu try/catch (storage rusak tidak boleh mematikan
  Web Push). `/~offline` TANPA komponen client (disajikan di URL lain, chunk-nya belum tentu ter-cache).
  Aksi tulis nonaktif otomatis saat offline di `SubmitButton`, `ConfirmDialog` (kecuali `offlineOk`),
  `FileDropzone`, submit `FormSummaryLayout`. `ThemeColorSync` hanya mengubah atribut meta (jangan
  hapus/tambah elemen `<head>` milik React). Manifest = route `/manifest.json` dari `lib/app-config.ts`;
  ikon PNG dari `public/icon.svg` lewat `npm run icons`. Uji offline di build produksi (mode dev tidak
  hydrate saat offline). `web-push` CJS → `import * as`.
- **Pengguna & Akses** (`/pengguna`, admin): `lib/pengguna.ts` (loader satu sumber tabel + ekspor; embed
  `profile:profiles!app_access_user_id_fkey!inner` karena app_access punya 2 FK ke profiles; filter
  `profile.<kolom>`). Tulis langsung ke `public.app_access` lewat `app/(app)/pengguna/actions.ts`; guard
  **admin aktif terakhir** (`countOtherActiveAdmins`) sebelum turunkan/cabut; CCTV `access.grant/change_role/revoke`.
  Admin platform tidak tercantum (aksesnya dari platform). `/pengguna/[id]`: profil read-only + `members`
  (log lewat trigger, CCTV otomatis). Catatan: policy SELECT `members` = viewer, jadi `admin_note`
  terbaca semua user app lewat API (UI hanya menampilkannya di halaman admin).
- **Foto profil**: `ImageCropDialog` (WebP 512, dikompres < 300 KB) → `uploadAvatarFile` (browser →
  `avatars/<uid>/avatar-<ts>.webp`) → `setAvatarAction` (pasang URL, hapus file lama) → event
  `AVATAR_UPDATED_EVENT` + `forgetPersonCard(uid)` + `router.refresh()`. No HP via `updatePhoneAction`.
- **Beranda** (`app/(app)/page.tsx`; sejak fase 2 = Beranda K3, lihat bagian fase 2): urutan wajib §17.1, tiap blok data = Server
  Component dalam `<Suspense>` sendiri. Blok Pengajuan lama (`blocks.tsx`: Summary/Charts/Insight) tidak lagi dipasang.
  Catatan lama untuk contoh Pengajuan: periode di URL
  (`bulan`, `minggu`, `perusahaan`) via `parseDashboardParams` (`lib/dashboard.ts`). Angka = SATU RPC
  `dashboard_summary`; tren `dashboard_daily`, distribusi `dashboard_by_department`, feed `activity_feed`.
  Drill-down & link "Buka di daftar" = loader list Pengajuan dengan filter yang sama (`pengajuanListHref`),
  jadi angka dashboard = total list. Recharts hanya di `charts-inner.tsx` (dimuat `dynamic`, ssr:false);
  definisi seri di `chart-defs.ts`. Token `--viz-1/2` divalidasi `dataviz` di 4 mode; ubah palet = jalankan
  ulang validatornya. Dokumen baru: ganti isi RPC dashboard + `STAT_STATUS`/kartu di `stat-cards.tsx`.
- **Rich text**: simpan JSON Tiptap HANYA lewat `sanitizeDoc` (`lib/rich-text.ts`: node/mark whitelist, link
  http(s)/mailto, gambar = `path` storage). Tampil lewat `RichTextView` (render JSON, tanpa Tiptap/HTML
  mentah). Editor `RichTextEditor` (dynamic, varian `basic`/`full`).
- **Bantuan Admin** (`components/support/*`, `lib/support.ts`): tulis lewat RPC `support_*`; realtime hanya
  channel thread yang terbuka (+ refresh saat notifikasi kategori `bantuan`). Lampiran pesan pertama di
  `support/new-<uid>/` (K9). Konteks perangkat: `collectClientContext` (`lib/client-context.ts`, halaman
  asal dari `?dari=` atau path sebelumnya yang dicatat NavigationProgress).
- **Feedback** (`/feedback`, `/feedback/kelola`): RPC `feedback_submit/set_status`; pelapor baca view
  `feedback_mine` (K7). Lampiran `feedback/<uid>/`.
- **Pembaruan** (`/pembaruan`): tabel langsung (RLS admin). Media private `<host>-media/updates/<kunci>/…` →
  signed URL saat render. Dibuka → `markUpdatesSeenAction` + `writeStorage("update-seen")`; tab lain
  menghapus badge lewat event `storage` di `AppProvider`.
- `cctv({ url })` menerima path app; `lib/cctv.ts` mengubahnya jadi `APP_URL + path` (constraint
  `cctv_events.url ~ '^https://'`).
- **Tentang App** (`/tentang`, Server Component): teks per app di `lib/about.ts`; versi & riwayat rilis dari
  `listReleases` (post Pembaruan, tidak pernah di-hardcode); logo grup dari `getCompanies()`.
- **Dokumentasi** (`/dokumentasi`): data-driven `lib/docs/content.ts` (peran, perjalanan, alur, glosarium,
  FAQ; mock UI tiap langkah = data `MockBlock`). `DocsView` (client) mengimpor data sendiri karena berisi
  komponen ikon (tidak bisa dioper dari server). Deep link `#alur-<id>-langkah-<n>`. Isi contoh = alur
  Pengajuan: ganti bersama contoh Pengajuan.
- Approval: `lib/approval.ts` (`getMyQueue`, `getMyDecisions`, `getDocSummaries`, template, kepala departemen;
  `DOC_SUMMARY` per doc_type → tambah baris untuk dokumen baru), `lib/approval-template-rules.ts`
  (`pickTemplate` = cermin urutan `approval_start`).

## Safe Hub: fondasi K3 (fase 0, rancangan-implementasi.md)

Rancangan modul & keputusan D1–D15 ada di [rancangan-implementasi.md](rancangan-implementasi.md).

- **Fungsi K3** (D1, D14): role app tetap `viewer<editor<admin`; lapis kedua `members.functions text[]`
  (daftar di `lib/functions.ts` HARUS sama dengan constraint di `db/app/01_base.sql`, termasuk `hse_senior`).
  Kolom `functions`/`location_ids` dijaga `members_guard` (hanya admin). DB: `my_functions()`,
  `has_function()`, `has_any_function()`; policy pakai `'x' = any ((select my_functions())::text[])` (K8).
  App: `access.functions` (dibaca sekali di `getAccessResult`), `hasFunction()`, `NavItem.functions`.
  Diatur di `/pengguna/[id]` kartu "Peran K3" (`saveK3RolesAction`, CCTV `access.change_function`).
- **Site** (D2, D13): site = `public.locations` (baca saja). Batas opsional `members.location_ids`
  (null = semua); `my_location_scope()` (`'{*}'` = semua), `location_visible()`, `my_sites()`. Tabel
  operasional: `location_id` + policy scope company **dan** scope site. Pemilih site di top bar
  (`components/topbar/site-picker.tsx`): localStorage `site` + **cookie `safehub-site`** (penyimpangan:
  supaya loader server membaca pilihan tanpa navigasi ulang) + param URL `site` (`semua` = semua).
  Loader: `parseSiteParam(sp, access)` (`lib/sites.ts`) → URL → cookie → site profil → site pertama.
- **Master app** (`db/app/10_fondasi.sql`): `areas` (per site), `master_items` (kind
  `incident_category`/`risk_level`; `code` tetap, guard), `contractors` (mitra per company). Tidak ada
  DELETE (nonaktifkan). Log config + CCTV lewat `log_changes('config')`. UI generik `/master`
  (`lib/master-rules.ts` = konfigurasi per jenis + zod, `lib/master.ts`, `saveMasterAction`). Site &
  jabatan hanya ditampilkan; unit dibaca dari sistem maintenance (D7, D15: sebelum fase 5 isian bebas
  `unit_code` + `unit_label`).
- **Data master nonaktif TIDAK tampil di dropdown mana pun** (form maupun filter; keputusan user 2026-12-10). Satu pengecualian: form ubah tetap memuat nilai
  nonaktif yang sudah tersimpan di record itu (supaya tidak hilang saat disimpan). Opsi filter dikirim lengkap dengan `inactive: true` (`FilterOption`): disembunyikan
  dari daftar, labelnya tetap dipakai chip/URL lama. Form Master Data = `formOptionsOf` (master-view.tsx); area di site nonaktif dianggap nonaktif.
- **Penomoran** (D3, menyimpang dari backend-guide §5): `next_doc_number(prefix, company, 'year')` →
  `KJD-2026-0001`, reset tahunan per prefix per company (period `Y2026`). Mode `'month'` (default) tetap
  untuk contoh Pengajuan. Nomor unik per `(company_code, code)`.
- **Tugas Saya** (`/tugas`, menggantikan `/approval` yang kini redirect): SATU sumber RPC `my_tasks()`
  (`kind, task_group, ref_type, ref_id, code, title, status, due_at, waiting_since, href, meta`). Modul baru
  menambah cabang `union all` di `my_tasks`; `lib/tasks.ts` mengelompokkan (action/verification/approval/
  scheduled), approval diperkaya `getDocSummaries`. Badge menu = `tasks` (`lib/badges.ts`).
- **Nav**: grup `menu/k3lh/people/dokumen/maintenance/laporan/inbox/admin/bantuan` (`NAV_GROUP_ORDER`);
  `createHref`/`createLabel`/`createMin` → tombol "Buat ▾" (`components/topbar/create-menu.tsx`).
- **Tab bawah HP** (D4, penyimpangan standar §8): `components/shell/mobile-tabs.tsx` (< md): Beranda ·
  Tugas · Lapor (hanya bila ada menu dengan `createHref: "/kejadian/lapor"`) · Notifikasi · Profil.
  Konten diberi `pb` setinggi tab; toast HP digeser ke atas (`mobileOffset`).
- **Aksen default app = `gmi-k3`** (#0B4F7C; sidebar navy #0B2238 hanya di mode Terang, token di dalam
  `[data-sidebar="sidebar"]` ikut diganti). `zinc` = token dasar `:root` (`BASE_ACCENT`, tanpa class).
  Aksen prediktif per company (`CompanyAccent`) **tidak dipasang** di layout supaya default app berlaku.
- **Komponen generik K3**: `WorkflowStepper` (`components/detail/`, langkah disusun server),
  `ExpiryChip` + `expiryOf()` (`lib/expiry.ts`, status dihitung di loader; ambang 30 hari sementara
  sampai Pengaturan Pengingat), `RestrictedData`, `KpiHelp`/`KpiStatusBadge`, `SourceChip`. Peta status K3
  (`WORKFLOW_STATUS`, `EXPIRY_STATUS`, `KPI_STATUS`) di `lib/status.ts`.
- Folder prototipe `GMI Safety Management App/` dikecualikan dari tsconfig & eslint; jangan diimpor.
- **Top bar HP (< sm)**: breadcrumb disembunyikan; Bantuan Admin & Tampilan pindah ke menu profil
  (`AccountMenu`, item `sm:hidden`; Tampilan → `/profil#tampilan`; badge Bantuan = titik di avatar).
  Wadah Cari `min-width:auto` di bawah `lg`, pemilih site `min-w-0 shrink` (label terpotong). QA cek
  kontrol top bar tidak bertumpuk @360/@390.
- `npm run db:test` butuh Docker. `types/database.ts` SELALU dari `npm run db:types` (bukan manual).
- **`db:local` di Supabase lokal bersama** (`db-lourdes` juga dipakai app lain, mis. `boilerplate_demo`):
  `reset` hanya menghapus schema/policy/akses app ini (user demo & file storage dipertahankan); `expose`
  MENAMBAH schema app ke `pgrst.db_schemas` tanpa menghapus yang lain. Seed membuat draf Pengajuan contoh.
- **App baru**: `scripts/create-app.sh <app_id> "<Nama>"` (salin, ganti penanda, migration gabungan di
  `db/out/` via mode `migration` = tanpa `09_verify`, `git init`). `09_verify` hanya lewat `--dengan-verifikasi`.
- **QA**: `npm run qa` (Chrome headless via DevTools Protocol, `scripts/qa/`), jalankan terhadap build
  produksi (`npm run build && npm start`). Gagal = exit 1; INP = peringatan. Tambah cek di `qa.mjs` saat
  menambah halaman/pola baru.
- Waktu relatif di client component pakai `<TimeAgo at>` (`components/time-ago.tsx`), BUKAN `timeAgo()`
  langsung saat render: HP lambat hydrate di menit berikutnya → React #418. Kemampuan browser
  (`pushSupported()`, `matchMedia`) hanya dibaca setelah `useHydrated()` atau di effect/handler.
- Layout: `<SidebarInset className="min-w-0">` wajib (konten lebar bergulir di wadahnya). Kolom samping
  sempit pakai `flex flex-col`, jangan grid 12 bersarang (gap 11× melebihi lebar kolom di font XL).
- Modifikasi shadcn (bertanda `[boilerplate]`): `SidebarMenuButton` memasang Tooltip hanya di mode ikon
  desktop; panel menu HP `initialFocus` = kontainer (hindari pemindaian tabbable mahal); overlay
  Sheet/Dialog/AlertDialog `backdrop-blur` hanya `md:`. Pertahankan saat memperbarui komponen shadcn.
- Dev: setelah `next typegen` atau kalau dev server reload terus-menerus, hentikan server lalu hapus `.next/dev`.
- Lint React 19 ketat: jangan `setState` sinkron di effect atau membaca ref saat render; pakai
  `useSyncExternalStore` (`useStoredState`, `useHydrated`, `useIsMobile`).

## Safe Hub: Kejadian & Temuan/PICA (fase 1)

Spesifikasi & keputusan sendiri S1-S7: [docs/spec/fase-1-kejadian-pica.md](docs/spec/fase-1-kejadian-pica.md).

- **Jenis B (workflow operasional)**: tabel `incidents`, `findings`, `pica_actions` TIDAK punya hak tulis untuk
  `authenticated`; semua perubahan lewat RPC security definer (`db/app/11_kejadian_pica.sql`) yang memeriksa
  fungsi K3 + visibilitas record (`k3_incident_visible/k3_finding_visible/k3_action_visible`), lalu
  `set_log_context` + `set_log_extra` (satu aksi = satu baris log), `notify()`, dan hasilnya memuat
  `notification_ids` untuk `sendPushForNotifications`. Baca = RLS (company + site; Karyawan = miliknya/atasan/tim/PIC).
- **Alur Kejadian**: `reported > classified > investigating > review_ehs > review_mgmt > actions > closed`.
  Kembalikan = `return_note` + kembali ke `investigating` (S3). Tutup otomatis saat review manajemen disetujui
  dan semua tindakan Closed (`k3_incident_try_close`, S4). Tutup dengan pengecualian = PJO + alasan >= 10 karakter.
  Pembuat laporan tidak boleh meninjau laporannya sendiri. Kategori final (`category`) dari HSE yang dipakai KPI.
- **Data terbatas** (rancangan §2.7): `incident_restricted` (cedera: HSE/HR) dan `incident_costs` (biaya:
  HSE/PJO/Manajemen/SCM/admin) = tabel terpisah dengan RLS fungsi; loader `getKejadianDetail` hanya
  membacanya bila `canSeeRestricted/canSeeCost`; UI `RestrictedData`. Ekspor Excel tidak memuatnya. Halaman
  detail ditandai `<NoOffline />` bagi yang berhak (data cedera tidak masuk cache SW).
- **PICA**: tindakan milik temuan ATAU kejadian (`pica_actions`), nomor `PCA-YYYY-NNNN` (S1). Bukti per putaran
  di storage `pica/<action_id>/r<putaran>/` (policy insert: hanya PIC, putaran berjalan); RPC
  `pica_submit_evidence` memverifikasi file ada. Verifikasi Terima/Kembalikan (S2), komentar wajib; ubah due
  date wajib beralasan. Status temuan = cache turunan (`k3_finding_refresh`, tanpa log); overdue dihitung
  (`due_date < today WIB`), tidak disimpan.
- **Lampiran** `kejadian/<id>/`, `temuan/<id>/` ikut hak baca record (policy `<host>-lampiran` didefinisikan ulang
  di 11_kejadian_pica.sql). Lapor: foto diunggah SETELAH kejadian terbentuk (S7); draf hanya di perangkat.
- **Lib**: `lib/kejadian-rules.ts`, `temuan-rules.ts`, `pica-rules.ts` (zod, label, fungsi murni; aman client);
  loader `lib/kejadian.ts`, `temuan.ts`, `pica.ts` (SATU sumber: tabel, kanban, ekspor `all: true`, detail);
  `lib/k3.ts` (master berkode, area, pilihan orang `k3_user_options`, mitra); `lib/k3-actions.ts` (`k3DbError`:
  pesan RPC 42501 berbahasa Indonesia ditampilkan apa adanya). Izin per peran dihitung di `page.tsx` server
  (cermin RPC) lalu dioper sebagai `perms`; DB tetap penjaga terakhir.
- **Halaman**: `/kejadian` (saved views + filter + ekspor), `/kejadian/lapor` (wizard HP-first, `lapor-wizard.tsx`),
  `/kejadian/[id]` (stepper 7 tahap, tab via `?tab=`, panel `tab-klasifikasi/investigasi/review`),
  `/temuan` (strip angka + widget dari RPC `finding_stats`, Tabel/Kanban via `?mode=kanban`), `/temuan/baru`,
  `/temuan/[id]` (+ `/ubah`), kartu tindakan bersama `components/pica/*`. Deep link `?tindakan=<kode>`.
- **Tugas Saya** (`my_tasks`): cabang `incident_classify`, `incident_investigate`, `incident_review` (grup
  approval), `pica_do`, `pica_verify`. Label di `lib/task-labels.ts`. Badge menu: `incidents` (perlu klasifikasi,
  HSE) dan `findings` (overdue) dari RPC `k3_badges`.
- **Seed DEMO**: 8 kejadian + 8 temuan + 15 tindakan dari prototipe, dibuat LEWAT RPC sebagai persona (log,
  notifikasi, nomor wajar) lalu tanggal dimundurkan; plus 6 draf Pengajuan contoh (budi/GMI, sari/GIS).
- **Cetak Laporan Investigasi** (2026-11-26, formulir GMI.MR.F.013-001 Rev 00; contoh PDF di root repo): `investigation-print.tsx`
  (`InvestigationPrint` print-only + `InvestigationPrintButton` di header detail; mode tanda tangan digital/basah lewat event window;
  CCTV `logIncidentPrintAction`). Halaman: data kejadian & korban, kronologis + rekonstruksi, analisa/penyebab/action plan/review, lampiran foto
  (maks. 6, signed URL dari page). Kop = logo company + `public/print/k3-logo.png`; diagram tubuh `public/print/body-*.png` (diambil dari PDF).
  Kolom formulir baru (`db/app/26_kejadian_cetak.sql`): `incidents.shift/overtime/activity/occupational/victim_employee_id` (data karyawan dari
  Manpower), `incident_restricted.illnesses/injuries/treatment_items` + data pribadi korban OPSIONAL (alamat, telp, tgl lahir; kosong = isi
  tangan), `incident_investigations.facts/basic_cause_summary`. Penyebab = checklist baku `CAUSE_OPTIONS` (label formulir, struktur jsonb
  tidak berubah; teks lain tercetak "Lain-lain"). Data terbatas/biaya tercetak "Terbatas" bagi yang tidak berhak.
- **Belum dibangun (fase 1)**: matriks akses fungsi x modul di `/pengguna`, tautan unit ke
  sistem maintenance (D15: isian bebas), unggah lampiran dari antrean offline.

## Safe Hub: Inspeksi, Observasi, KPI & Beranda (fase 2)

Spesifikasi & keputusan sendiri T1-T9: [docs/spec/fase-2-inspeksi-dashboard.md](docs/spec/fase-2-inspeksi-dashboard.md).

- **Inspeksi** (jenis B, `db/app/12_inspeksi_kpi.sql`): jadwal = baris `inspections` berstatus `scheduled` (tanpa tabel jadwal
  terpisah); `scheduled > in_progress > submitted > verified | cancelled`. Tulis HANYA lewat RPC `inspection_*` (pemeriksa
  = `inspector_id`; verifikator HSE bukan pemeriksa). `inspection_answers` menyimpan teks butir (snapshot template).
  Kirim membuat temuan lewat `k3_finding_insert` (sumber `inspection`). "Terlambat" turunan (`inspectionDisplayStatus`).
  Foto checklist ke storage `inspeksi/<id>/` (hanya pemeriksa, saat berjalan); `observasi/<id>/` (pembuat).
- **Observasi KTA/TTA** (`observation_submit`): tindak lanjut membuat temuan walau pelapor Karyawan (RPC definer).
- **Kamus KPI**: `kpi_definitions` (admin menulis langsung; trigger `kpi_definitions_guard`: ubah definisi/rumus = versi
  baru + kembali draf; status hanya lewat `kpi_approve`). Badge "Rumus belum disahkan" dari data (`KpiStatusBadge`).
- **KPI & Beranda**: `kpi_safety` (definer; hanya kejadian TERKLASIFIKASI HSE; LTIFR/LTISR dari `work_hours`, null = "Belum
  tersedia", bukan 0) dan `dashboard_k3` (SATU RPC; promise dari `getDashboardK3` dibagi ke blok `<Suspense>`
  di `components/dashboard/k3-blocks.tsx`). Grafik = HTML/SVG dengan token `--viz-*` + label teks + tabel `sr-only`.
  Beranda K3 menggantikan blok Pengajuan (komponen lama tetap ada). Karyawan = varian ringkas. Jam kerja: `/kpi/jam-kerja`.
- **Feed & pencarian**: `activity_feed_k3` dan `global_search_k3` (+ `_core` dari fase 1) = satu sumber modul K3; contoh
  Pengajuan membungkusnya (UNION). Hindari mendefinisikan ulang fungsi itu di file contoh tanpa memanggil versi K3.
- **Lib**: `lib/inspeksi-rules.ts`, `kpi-rules.ts` (zod, label, fungsi murni), loader `lib/inspeksi.ts`, `lib/kpi.ts`.
  Jenis inspeksi = master `inspection_type` (warna kalender; kelas warna lewat `typeChipClass` = `STATUS_CLASSES`).
- **Gotcha UI**: `ConfirmDialog trigger` tidak boleh diberi `onClick` sendiri (menimpa pembuka dialog); toast di kanan
  bawah menutupi bar kirim sticky beberapa detik (QA menunggu toast hilang); kartu `col-span-12` tidak boleh berada di
  `grid` tanpa template (kolom implisit meluber di font XL) pakai `flex flex-col`.
- **Objek Inspeksi** (2026-12-08, `db/app/35_inspeksi_objek.sql`, uji `db/tests/24_inspeksi_objek.sql`): jenis objek = master_items kind
  `inspection_object_kind` (kode `^[a-z][a-z0-9]{1,11}$` = awalan ID; Master Data → Jenis Objek). Unit = `inspection_objects` (Master Data →
  Objek Inspeksi, admin, tulis langsung + RLS): ID otomatis per (perusahaan, jenis) oleh trigger `inspection_objects_guard` (`APAR-0001`; ID/jenis/
  perusahaan tetap; site = turunan area). Template `object_kinds text[]` WAJIB >= 1 (36_inspeksi_objek_wajib.sql, keputusan user): jadwal SELALU
  memilih unit (`object_ids`, maks. 100, satu inspeksi per unit, area dari unit, SATU notifikasi ringkas bila > 1); template lama tanpa jenis objek
  ditolak RPC dan di UI diberi peringatan + tautan ke form template. `object_label` template tidak dipakai lagi (field "Unit"). Inspeksi lama
  (teks bebas, tanpa `object_id`) tetap apa adanya. `inspections.object_id` + `object_text` = snapshot "ID · lokasi". Halaman unit `/inspeksi/objek/[id]` (riwayat inspeksi) = calon tujuan QR (cetak/scan QR BELUM).
  Master generik kini mendukung field `date`, opsi `areas`/`objectKinds`, kolom `linkBase`, `nameLabel`, pencarian client (> 10 baris).
  Produksi: serah-terima `db/out/supabase/inspeksi-objek-20261208/`, terpasang di lourdes-db `6ec7486` (2026-12-08). 36 = serah-terima
  `db/out/supabase/inspeksi-objek-wajib-20261208/`, terpasang di lourdes-db `45f0927` (2026-12-08). Saat itu produksi punya 1 template aktif
  TANPA `object_kinds` (tidak bisa dijadwalkan sampai diisi admin/HSE) dan 2 unit objek. `types/database.ts` untuk 35 diedit manual: jalankan ulang `npm run db:types` di Supabase lokal.
- **Foto, Riwayat Unit, stiker QR objek** (`db/app/37_objek_riwayat.sql`, uji `db/tests/25_objek_riwayat.sql`, keputusan user 2026-12-08): foto unit
  beberapa (maks. 10) di Storage `objek/<id>/foto/` tanpa tabel (`ObjectPhotos`, dikompres WebP). **Riwayat Unit** (istilah umum, JANGAN "servis") =
  `inspection_object_events` (Perbaikan/Maintenance/Isi ulang/Penggantian/Lainnya, tanggal ≤ hari ini, keterangan, pelaksana, kedaluwarsa baru opsional,
  tanpa biaya; foto bukti `objek/<id>/riwayat/<catatan>/`), tulis HANYA lewat RPC `inspection_object_event_save/delete` (hapus beralasan). Kedaluwarsa unit =
  `new_expires_on` catatan TERBARU (`inspection_object_sync_expiry`, tercatat di log unit). Pengelola foto & riwayat = `object_manager()` (admin + HSE/HSE
  Senior non-auditor); data unit tetap admin di Master Data. Policy lampiran read/insert disalin dari 24 + folder `objek`; delete (07) + pengelola objek.
  **Stiker QR** = PNG 1200×760 digambar di browser (`lib/sticker-draw.ts`, lib `qrcode` + `jszip`): QR = `objectUnitUrl` (APP_URL produksi + `/inspeksi/objek/<id>`),
  logo perusahaan (URL luar → data URL di server, `getStickerData`), Safe Hub, kode, jenis, lokasi detail, site·area, spesifikasi, kedaluwarsa. Per unit:
  `StickerButton` (pratinjau) di halaman unit; banyak: `StickerBulkButton` (ZIP) di Master Data → Objek Inspeksi.
  Produksi: serah-terima `db/out/supabase/objek-riwayat-20261208/`, terpasang di lourdes-db `e751996` (2026-12-08, sudah di origin).
- **Hapus inspeksi & observasi** (`db/app/38_hapus_inspeksi_observasi.sql`, uji `db/tests/26_hapus_inspeksi_observasi.sql`, keputusan user 2026-12-09): RPC
  `inspection_delete` / `observation_delete` (hapus PERMANEN, alasan >= 10, semua status). Hak = `k3_can_delete_record(created_by)`: admin, HSE/HSE Senior
  (bukan auditor), atau pembuat (pembuat jadwal / pelapor). Temuan turunan (`inspection_answers.finding_id` / `observations.finding_id`; BUKAN temuan manual
  bersumber teks) + PICA-nya IKUT TERHAPUS lewat `k3_delete_findings` (log `delete` + catatan "Ikut terhapus bersama ..."), notifikasi & `reminder_sent`
  dibersihkan. File lampiran: RPC mengembalikan `files`, Server Action menghapusnya lewat Storage API sesi user (`removeAttachments`, lib/k3-actions.ts);
  policy read+delete lampiran mengizinkan file YATIM bagi admin / penghapus record (`k3_attachment_orphan`, cek baris log `delete`). UI: `DeleteRecordButton`
  (`components/detail/`) di header detail inspeksi & observasi. `types/database.ts` untuk 38 diedit manual.
- **Butir checklist berukuran & berkondisi** (`db/app/39_inspeksi_butir_ukur.sql`, uji `db/tests/27_inspeksi_butir_ukur.sql`, keputusan user 2026-12-10): jenis butir
  `check` (lama) | `quantity` (min dan/atau maks + satuan, 0 ke atas, 3 desimal) | `condition` (2-10 pilihan `{label, ok}`) | `quantity_condition` (sesuai hanya bila keduanya).
  Satuan = master_items kind `inspection_unit` (Master Data → Satuan). Syarat + nama satuan disalin ke `inspection_answers` saat mulai (snapshot). Hasil otomatis = kolom turunan
  `auto_answer` (`inspection_item_verdict`; cermin TS `itemVerdict`, ubah keduanya bersamaan); pemeriksa boleh mengubahnya, komentar wajib saat kirim; N/A tanpa nilai.
  `items` RPC template = teks (format lama) atau objek `{text, kind, qty_min, qty_max, unit_code, options}`. Isian angka lewat `parseQty` (koma/titik desimal, `1.500` = 1500).
  **DB dipasang SEBELUM deploy app** (app baru + DB lama: butir template tersimpan sebagai teks JSON). 38 + 39: serah-terima
  `db/out/supabase/inspeksi-hapus-ukur-20261210/`, terpasang di lourdes-db `f989ac4` (2026-12-10). `types/database.ts` untuk 39 diedit manual.
- **Pintasan Master Data** (admin saja): `MasterShortcut kinds={[...]}` (`components/master-shortcut.tsx`) di PageHeader halaman yang isiannya dari
  Master Data (Inspeksi, Template, Kejadian, Temuan, Observasi, APD); `MasterInlineLink` di dalam form/kosong-state. Tautan membawa `dari=<path>` →
  `/master` menampilkan "Kembali (ke <menu>)" dan mempertahankan `dari` di tab jenis. Halaman baru yang memakai master: tambahkan pintasannya.
- **Belum dibangun (fase 2)**: ekspor Excel/cetak inspeksi, jadwal berulang, blok Beranda yang datanya belum ada
  (Manpower, Kepatuhan Dokumen, TSP, Health, Maintenance, Isu Terbuka, Perlu Perhatian).

## Safe Hub: TSP & Aktivitas, Pengingat, Audit Trail, Laporan Periode (fase 3)

Spesifikasi & keputusan sendiri V1-V7: [docs/spec/fase-3-tsp-laporan.md](docs/spec/fase-3-tsp-laporan.md). Dikerjakan berurutan;
**semua empat bagian selesai** (TSP & Aktivitas, Pengingat, Audit Trail, Laporan Periode).

- **TSP** (`db/app/13_tsp.sql`, jenis B): `tsp_programs` (rencana per bulan = `plan smallint[12]`), `tsp_realizations`, `safety_activities`
  (`AKT-YYYY-NNNN`), `tsp_evaluations` (HSE ajukan → PJO setujui/kembalikan, snapshot `summary`). Tulis HANYA lewat RPC `tsp_*` /
  `safety_activity_*`. Aktual sel = max(manual, jumlah aktivitas terhubung) (V1). SATU sumber angka: `tsp_matrix` + `tsp_summary`
  (halaman, evaluasi, ekspor). Capaian = Σ min(aktual, rencana) ÷ Σ rencana s.d. bulan acuan; KPI `tsp_achievement` draf.
- **Bukti** = Storage `tsp/<program>/<YYYY-MM>/` dan `aktivitas/<id>/` (policy lampiran didefinisikan ulang di 13); jumlah file dihitung
  RPC (`tsp_count_files`, tertutup untuk client), bukan tabel. Realisasi bulan yang evaluasinya disetujui terkunci.
- **Lib/halaman**: `lib/tsp-rules.ts` (zod, `cellState`, `programProgress`), `lib/tsp.ts` (loader), `app/(app)/tsp/` (`page.tsx`,
  `tsp-matrix.tsx` + sheet realisasi, `program-sheet.tsx`, `activity-sheet.tsx`, `evaluation-panel.tsx`, `ekspor/route.ts`).
  Hanya staf K3 (bukan Karyawan) yang melihat; menu `TSP & Aktivitas` (grup k3lh). `my_tasks` punya cabang `tsp_approve` (PJO).
- Helper DB baru: `k3_staff()` (staf K3 / admin), `tsp_recorder()` (hse/pengawas/pjo, bukan auditor). Kategori notifikasi `tsp`.
- **Pengingat** (`db/app/14_pengingat.sql`, `/pengingat`): `reminder_rules` (satu baris per jenis: `pica_due`, `inspection_due`,
  `tsp_evaluation`; admin mengubah lewat RPC `reminder_rule_save`, staf K3 membaca) + `reminder_sent` (idempoten per aturan/record/offset/jatuh
  tempo). Eksekusi = `run_reminders()` dipanggil `run_maintenance()` (08 didefinisikan ulang di 14). Kanal HANYA in-app: DB tidak bisa
  mengirim push (tab terbuka tetap menerima lewat realtime). Jenis MCU/sertifikat/izin/dokumen menyusul bersama modulnya (ubah check `kind`).
  `ExpiryChip` masih 30 hari (belum membaca aturan: belum ada data kedaluwarsa).
- **Audit Trail** (`db/app/15_audit.sql`, `/audit`): RPC `audit_trail` = UNION semua `<entitas>_logs` (security invoker, hanya admin app
  dan Auditor, kursor `sebelum`). Entitas log baru = tambah satu cabang di 15 + `lib/audit-rules.ts` + `LOG_ENTITIES`.
- **Laporan Periode** (`db/app/16_laporan.sql`, `/laporan`, jenis A): `report_templates` (kode form + `sections` jsonb; sumber `kpi|incidents|
  findings|inspections|tsp|narrative|unavailable`), `reports` (site + template + bulan; kode `LAP-YYYY-MM` / `LAP-PJO-YYYY-MM` = periode, bukan
  urut), `report_versions` (snapshot jsonb). Approval engine doc_type `laporan` (template seed: HSE Senior → PJO → Manajemen; `DOC_SUMMARY.laporan`
  di lib/approval.ts). Hook `report_on_approval`: submitted = cek kelengkapan wajib (kekurangan hanya boleh dengan `submit_note` >= 10 karakter),
  approved = **snapshot versi baru** (1.0, koreksi 1.1, ...) + status `published`. Angka draf = `report_build_data` (SATU sumber, definer, tidak
  bergantung scope approver) lewat `report_data`; tampilan terbit HANYA membaca snapshot. Koreksi = `report_start_correction` (alasan >= 10) →
  draf → approval lagi. Bagian modul yang belum ada = `unavailable` ("Belum tersedia", tanpa angka). Narasi = teks biasa (bukan rich text).
  Lib: `lib/laporan-rules.ts`, `lib/laporan.ts`; halaman `app/(app)/laporan/` (daftar, `create-sheet.tsx`, `[id]/laporan-view.tsx`).
- **Penutup fase 3**: Excel laporan (`/laporan/[id]/ekspor`, snapshot bila terbit; CCTV `export.excel`), cetak = `printWithFileName` + CCTV
  `export.print` (PDF lewat "Simpan sebagai PDF" browser; tidak ada generator PDF server), blok Beranda `TspBlock` (loader TSP yang sama
  dengan `/tsp`), RPC `tsp_programs_copy` (tombol "Salin dari tahun lalu" saat tahun belum punya program).
- **Belum dibangun (fase 3, sengaja)**: rich text narasi laporan (teks biasa, W2), UI pengelola template laporan (W3), push untuk pengingat
  (V8), cetak evaluasi TSP, tautan aktivitas ke Leading Indicator.

## Safe Hub: People & Compliance, Kontraktor, Dokumen, Impor (fase 4)

Spesifikasi & keputusan sendiri X1-X7: [docs/spec/fase-4-people-kontraktor-dokumen.md](docs/spec/fase-4-people-kontraktor-dokumen.md). Dikerjakan per
bagian (A-E); **bagian A selesai** (Manpower, Kompetensi, MCU, Permit).

- **People (A)** (`db/app/17_people.sql`): `employees` (jabatan = teks snapshot, `contractor_id` = tenaga mitra), `position_requirements`,
  `competencies` (`job_titles` = jabatan yang WAJIB), `certificates`, `mcu_records` + `mcu_restricted` (diagnosis hanya `hr`/`hse`, tidak dilog,
  loader `getEmployeeDetail(canSeeMedical)` mengosongkan bila tak berhak lalu UI `RestrictedData`), `site_permits`. Status masa berlaku turunan:
  `expiry_state()` di DB, `expiryOf()` di TS (ambang 30 hari). Matriks = RPC `competency_matrix`, ringkasan = `employee_overview` /
  `manpower_summary` (SATU sumber; Beranda/Laporan nanti memakai yang sama). Bukti = Storage `sertifikat/<id>/`, `mcu/<id>/` (policy lampiran
  didefinisikan ulang di 17; MCU hanya HR/HSE); jumlah file dihitung `people_sync_evidence`.
- **UI**: `QuickSheet` (`components/form/quick-sheet.tsx`) = form sheet deklaratif (daftar field → satu Server Action) dipakai untuk entri
  master/data kecil; `app/(app)/manpower/people-sheets.tsx`. Halaman: `/manpower`, `/manpower/[id]` (tab `?tab=`), `/kompetensi`, `/mcu`.
- Helper DB: `people_manager()` (hr/hse/admin), `medical_viewer()` (hr/hse), `employee_visible()`. Menu grup `people`.
- **Pelatihan (B)** (`db/app/18_pelatihan.sql`, `/pelatihan`, `/pelatihan/[id]`): `trainings` (`TRN-YYYY-NNNN`, `planned > done | cancelled`) +
  `training_participants` (`registered/present/absent`). Tulis HANYA lewat RPC `training_*`; selesai = lewat tanggal mulai + semua kehadiran
  tercatat (kunci rencana & peserta), batal = alasan >= 10. Peserta = karyawan aktif site itu; peserta berakun dinotifikasi (kategori
  `pelatihan`, push lewat `notificationIds`). Tidak menerbitkan sertifikat otomatis (Y3). Bukti Storage `pelatihan/<id>/`; riwayat di tab
  Pelatihan profil karyawan (`employee_trainings`). Lib: `lib/pelatihan-rules.ts`, `lib/pelatihan.ts`; UI `app/(app)/pelatihan/`.
- **Kontraktor & PJO/PJA (C)** (`db/app/19_kontraktor.sql`, `/kontraktor`, `/kontraktor/[id]` tab `?tab=`, `/pjo-pja`): `contractors` diperluas (PIC, catatan);
  `contractor_permits`, `contractor_contracts` + `contractor_contract_values` (nilai = data komersial: hanya manajemen/kontraktor_admin/admin, tidak dilog),
  `csms_assessments` (hasil dari skor), `contractor_doc_types` + `contractor_documents` (checklist 6 jenis), `pjo_pja_appointments`. Tulis HANYA lewat RPC
  (`contractor_manager()` = kontraktor_admin/hse/admin). Legalitas = turunan izin terbaru per nama (`contractor_overview`). Bukti `izin/`, `kdok/`, `pjo/`.
  Lib: `lib/kontraktor-rules.ts`, `lib/kontraktor.ts` (nilai kontrak dimuat hanya bila `canSeeCommercial`); UI `app/(app)/kontraktor/`, `app/(app)/pjo-pja/`.
- **Dokumen (D)** (`db/app/20_dokumen.sql`, `/dokumen`, `/dokumen/[id]`, `/dokumen/revisi/[id]` = redirect, `/peraturan`, `/ko`): `controlled_documents` + `document_revisions`
  (jenis A, doc_type `document_revision`; hook `document_revision_on_approval`: disetujui = revisi lama obsolete + `document_acknowledgements` untuk karyawan berakun
  pada jabatan/orang tujuan + notifikasi in-app kategori `dokumen`), `regulations` + `regulation_evaluations` (Sebagian/Tidak Sesuai bisa dijadikan temuan sekali lewat
  `regulation_make_finding` → `k3_finding_insert`), `ko_register`. Pengelola `document_manager()` = hse/hse_senior/admin. Dokumen terbit terbaca SEMUA pengguna app
  (draf/revisi berjalan hanya staf K3). Policy dokumen<->revisi memakai `document_in_scope()` (definer) untuk menghindari rekursi RLS. File revisi `dokumen/<revisi>/`
  (wajib >= 1 saat diajukan), KO `ko/<id>/`. Lib: `lib/dokumen-rules.ts`, `lib/dokumen.ts`; UI `app/(app)/dokumen/` (+ `peraturan/`, `ko/`). KPI `document_compliance` draf.
- **Impor Data & pengingat kedaluwarsa (E)** (`db/app/21_impor_pengingat.sql`, `/impor`): kit `lib/import/targets.ts` (kolom, alias, zod, kunci, `validateRows`; aman client) +
  `lib/import/parse.ts` (exceljs, server). Wizard 4 langkah (`app/(app)/impor/import-wizard.tsx`); file dibaca Server Action (tidak disimpan); commit = RPC `import_commit`
  (HR/HSE/admin, maks. 1000 baris, sub-transaksi per baris, tulis lewat RPC simpan yang ada, `import_jobs` + CCTV `import.commit`). Target: employees, certificates, mcu (tanpa
  diagnosis), site_permits. Target baru = tambah entri di `IMPORT_TARGETS` + cabang di `import_row` + check `import_jobs.target`. Pengingat kedaluwarsa: `run_expiry_reminders`
  dipanggil lewat pembungkus `run_reminders` (inti = `run_reminders_core`); jenis baru = tambah di check `reminder_rules.kind` + cabang di `run_expiry_reminders` + `REMINDER_KINDS`.
  Kategori notifikasi `compliance`.
- **Fase 4 selesai** (A-E).

## Safe Hub: Maintenance, hanya baca (fase 5, inti)

Spesifikasi & keputusan sendiri M1-M8: [docs/spec/fase-5-maintenance.md](docs/spec/fase-5-maintenance.md). D12 (2026-11-24): sumber = **impor Excel**.

- **Prinsip**: sistem maintenance tetap sumber kebenaran; tabel cermin `mnt_units/downtime/ps/backlog` (`db/app/22_maintenance.sql`) TIDAK punya form dan hanya ditulis `import_commit`
  (target `mnt_*`, hak `mnt_manager()` = maintenance/hse/admin). Idempoten per `source_key` (kolom "ID sumber"). Setiap tampilan menyebut sumber + waktu sinkron (`mnt_sync_state`).
- **Angka**: SATU RPC `mnt_dashboard(site, dari, sampai)` (invoker/RLS) dipakai halaman `/maintenance` (tab `?tab=`, `?bulan=YYYY-MM`) dan blok Beranda `MaintenanceBlock`.
  Rumus (draf, "belum disahkan"): PA/MTBF/MTTR dari jam tersedia = unit tidak Dihentikan × hari × 24 (ASUMSI M1); PS Accuracy toleransi 2 hari; Backlog Open per akhir periode.
  KPI `mnt_pa/mtbf/mttr/ps_accuracy/backlog_open` di Kamus KPI. Tanpa breakdown = "Belum tersedia".
- **Lib**: `lib/maintenance-rules.ts` (label, aman client), `lib/maintenance.ts` (loader, server). Target impor baru = entri `IMPORT_TARGETS` (group `maintenance`) + cabang `import_row_mnt`.
- Unit di record K3 tetap isian bebas (D15); data cermin hanya jadi saran datalist di Lapor Kejadian (`listUnitSuggestions`).
- **Fase 5 lanjutan** (`db/app/23_maintenance_lanjutan.sql`, spesifikasi L1-L6 di docs/spec/fase-5-maintenance.md): `mnt_lib` (Readiness LIB; non-moving = stok > 0 dan > 180 hari tanpa
  pergerakan; readiness = part ber-minimum yang stoknya >= minimum) dan `mnt_scrap` (aktual + forecast kg per site/bulan/logam), keduanya cermin impor (target `mnt_lib`, `mnt_scrap`;
  `import_row_mnt_ext`). Angka = RPC `mnt_extra(site, dari, sampai, company?)` (SATU sumber: tab `?tab=lib|scrap` di `/maintenance`, blok Beranda, Laporan Periode; LIB = potret stok saat ini).
  Tab `?tab=mr` Material Request = **"Segera hadir"** (tanpa tabel). Target impor `tsp_realizations` (grup `tsp`, hak `tsp_recorder`; program dicari lewat site + tahun + no program,
  tulis lewat `tsp_realization_save`). `report_build_data` (didefinisikan ulang di 23) memuat `maintenance` (lewat `mnt_dashboard_for`, definer, satu site + company laporan; rumus SAMA dengan
  `mnt_dashboard` di 22, jaga keduanya sinkron) dan `issues`; template PJO memakai sumber `maintenance` dan `issues`. Snapshot lama tidak punya kunci itu (tipe opsional di `ReportData`).
  **Isu Terbuka (D8)** = temuan `source_kind = 'meeting'` belum ditutup (blok Beranda `IssuesBlock`, bagian laporan). Tautan keluar = env opsional `MAINTENANCE_SYSTEM_URL` (https, URL dasar saja).
- **Belum**: Material Request (segera hadir), sinkron otomatis (butuh info sistem sumber), tautan per record ke sistem sumber, pengingat laporan periode, push untuk pengingat, ambang ExpiryChip dari aturan pengingat.

## Safe Hub: Monitoring APD (fase 6)

Sumber: folder `Monitoring APD/` (Excel + Form Berita Acara + Form Request). Spesifikasi & keputusan U1-U4 (user), P1-P11:
[docs/spec/fase-6-apd.md](docs/spec/fase-6-apd.md). Bagian A (DB + konversi data) dan B (UI) selesai; C (data per karyawan) menunggu daftar NRP.

- **DB** (`db/app/24_apd.sql`): `apd_types` (jenis + masa periodik; nilai awal = sheet Matrix APD, U1; `interval_days`, `warn_days`, `tracked`),
  `apd_items` (kode gudang `SS-01-40`, tanpa harga), `apd_stock_moves` (buku besar `opening/in/out/return/adjust`; stok TIDAK disimpan; batal =
  `voided_at`, tidak dihapus; OUT/adjust minus ditolak bila stok kurang; satu `opening` per barang per gudang), `apd_requests` + `apd_request_lines`
  (jenis A, doc_type `apd_request`, `APD-YYYY-NNNN`), `apd_employee_sizes`, `apd_issue_history` (riwayat awal Populasi, diisi migration data).
  Tulis HANYA lewat RPC (`apd_type_save`, `apd_item_save`, `apd_size_set`, `apd_move_save`, `apd_move_void`, `apd_request_save/cancel/sync_evidence`).
  Hak: `apd_manager()` = hse/hse_senior/scm/admin; `apd_policy_editor()` = hse/hse_senior/admin; Karyawan = pengajuan & APD miliknya (`my_employee_ids()`).
- **Angka SATU sumber**: `apd_stock_overview(gudang?)`, view `apd_request_line_progress`/`apd_request_progress` (OS = qty − OUT tertaut −
  `legacy_supplied`, lead time = disetujui/tgl MR → OUT terakhir), `apd_holdings(site?, karyawan?)` (terakhir terima per jenis dari OUT +
  riwayat awal; state `expired/due_soon/ok`), `apd_summary(site?)` (stok = semua gudang; sisanya per site karyawan), `apd_my_holdings()`.
- **Approval**: hook `apd_request_on_approval` (submitted: rusak wajib foto `apd/<id>/`, rusak/hilang wajib tanggal + penjelasan >= 10, hilang /
  rusak karena kelalaian wajib `deduction_ack`; approved: notifikasi HSE/SCM site + karyawan). Template demo: HSE → HR → HSE Senior. Data lama
  (`source = 'import'`) tidak lewat approval dan boleh tanpa `employee_id` (snapshot `recipient_name`).
- **Pengingat** `apd_due` (`run_apd_reminders`, offset 14/0 hari; `run_reminders` dibungkus lagi di 24). Kategori notifikasi `apd`.
- **Matrix APD = rumus Excel** (`db/app/29_apd_matrix_excel.sql`, keputusan user 2026-11-27): nilai sheet "Populasi Manpower" mengalahkan sheet "Matrix APD" (kemeja/kaos 180/MR 60, sepatu 545/90, helm 1095/365, jeans 730/365). Seed demo sepatu Rudi = 470 hari lalu (tetap "Segera MR"). Produksi: serah-terima `db/out/supabase/apd-matrix/`.
- **UI**: `/apd` (tab `ringkasan/pengajuan/stok/mutasi/karyawan/periodik/barang`; label tampil: mutasi = "In / Out", karyawan = "APD Karyawan" (matriks per karyawan ala sheet Populasi Manpower: grup UK·QTY·Supply·Duedate·Days Left·Expired/MR/On Time per jenis), periodik = "Matrix APD", kunci URL tetap; Ringkasan mendahulukan daftar karyawan lewat / segera jatuh tempo, staf K3; Karyawan dialihkan ke `/apd/saya`), `/apd/pengajuan` (redirect; + `baru`,
  `[id]`, `[id]/ubah`), `/apd/saya`. Lib: `lib/apd-rules.ts` (label, zod; aman client), `lib/apd.ts` (loader). Pengiriman untuk pengajuan =
  tombol Kirim per baris (`MoveSheet` dengan `lineId`). Cetak Berita Acara = `PrintableDocument` + CCTV `export.print`.
- **Daftar di tab `/apd`** (2026-12-03): semua tab kecuali Ringkasan memakai kit list lewat `ApdListShell` (`app/(app)/apd/apd-tables.tsx`,
  `ListProvider keep={["tab"]}` supaya Reset tidak keluar tab) + loader `parse*/page*/…Chips` di `lib/apd.ts`. In / Out dipaginasi di DB
  (`pageMoves`, range + count); tab lain dari satu RPC/tabel master lalu disaring/diurut/dipotong di server (`pageOf`, `sortBy`). APD Karyawan
  tetap matriks (halaman per karyawan, header `SortButton`). Pencarian lanjutan = `lib/search-query.ts` (`parseSearch`: kata, `"frasa"`,
  `-kecualikan`), dipakai filter DB DAN penyorot `Hl` (`components/list/search-highlight.tsx`); `ListSearchInput advanced hotkey` (bantuan
  sintaks di ⓘ, tombol `/`). Daftar field di ⓘ (`*_SEARCH_FIELDS` di apd-rules) HARUS sama dengan kolom yang dicari loader.
- **Data Excel** (U4, diubah 2026-11-26): lewat app, BUKAN psql (lourdes-db melarang tulis data manual di produksi). `/apd/impor`
  (pengelola APD): workbook dibaca server `lib/apd-excel.ts` (`parseApdWorkbook`: master, SO 1 Okt 2026, IN, OUT, MTR MR → pengajuan
  `approved` data lama; aturan bersih P10) → admin memetakan tiap kode site ke lokasi (dropdown nama persis `public.locations`; lokasi baru
  dibuat dulu di konsol platform) → RPC `apd_import_legacy` (`db/app/25_apd_impor.sql`, definer, sekali saja, log per baris dimatikan, satu
  CCTV `import.commit`). Hasil dicocokkan dengan sheet Update Stock: 50/51 barang identik (`SS-05-42` memang tidak ada di sheet stok
  Excel). Populasi Manpower TIDAK dibaca (U2).
- **Produksi**: `20261126120000_safehub_apd.sql` (= 15 audit_trail + 24) terpasang di lourdes-db `a152337`. `25_apd_impor` diserahkan
  sebagai `20261126150000_safehub_apd_impor.sql`. `public.locations` produksi saat itu hanya `HEAD OFFICE (J5|KM 8A|KM 8B)`; HO APD =
  `HEAD OFFICE (KM 8A)`. Template approval `apd_request` belum ada di produksi (diisi admin di `/approval/template`).
- **Karyawan APD** (`db/app/27_apd_karyawan.sql`, bagian 2 `/apd/impor`): `parseApdPopulation` (sheet Populasi Manpower) → RPC `apd_import_population`
  (HR/HSE/admin, boleh diulang; karyawan baru dibuat tanpa NRP sejak 30 (dulu NIK sementara `APD-NNNN`), dicocokkan nama ternormalisasi `apd_norm_name` + site) + `apd_autolink`
  (OUT & pengajuan data lama ditautkan bila nama + site cocok tepat satu). Sisa: `apd_unlinked` (usulan pg_trgm) + `apd_link_recipient` (bagian 3).
  Data asli: 196 karyawan, 1.423 riwayat, 46 OUT + 21 pengajuan tertaut otomatis, 37 nama sisa. Lokasi yang perlu ada: 13 site + HO.
- **Gudang & MR** (`db/app/28_apd_gudang.sql`, P20-P26): `apd_warehouses` (Master Data → Gudang APD, admin; terpisah dari site, lokasi opsional),
  stok per `warehouse_id` (`apd_stock_qty(gudang, barang)`, `apd_stock_overview(gudang?)`, `apd_stock_by_warehouse()`). Pengajuan disetujui →
  `apd_request_set_mr` → `apd_request_moves('in'|'out', p)` (banyak baris; IN tertaut baris = penerimaan MR, boleh sebagian; OUT = pemenuhan +
  jatuh tempo). `apd_move_save` = "Mutasi lain" (p.warehouse_id). UI: quick action di header `/apd` (`ops-sheets.tsx`: `RequestMovesSheet`,
  `MrButton`), tab `pengajuan` (daftar lama `/apd/pengajuan` = redirect). Impor lama: pilih gudang (`p_warehouse`).
- **Revisi 2026-12-07** (`db/app/30_apd_revisi.sql`, uji `db/tests/20_apd_revisi.sql`): `apd_requests.planned_on` = tanggal rencana kirim (form: bawaan
  hari ini, tidak boleh sebelum hari ini; wajib saat diajukan; tampil di daftar, detail, dan kolom "Pengajuan / Rencana kirim" matriks APD Karyawan lewat
  `listOpenPlans`). Alasan selain `new_hire` wajib penjelasan >= 10 + minimal 1 foto (`needsEvidence`; foto dipilih di form lalu diunggah ke `apd/<id>/`
  setelah draf tersimpan). **Stok vs pengajuan** = `lineStock(ctx, req, line)` (lib/apd-rules.ts, SATU rumus untuk form & detail; daftar Pengajuan sengaja tanpa stok, user membuka detail untuk perbandingan) dengan
  `getStockContext` (lib/apd.ts): barang = barang spesifik, atau semua barang jenis itu (disaring ukuran bila barangnya berukuran); stok = SATU
  gudang yang disebut namanya (tidak pernah dijumlah semua gudang): bawaan `defaultWarehouse` = gudang di site pengajuan, lalu gudang pertama; user
  menggantinya (detail `?gudang=`, form pemilih); gudang lain hanya rincian "Gudang lain". "Dipesan lain" = sisa kirim pengajuan LAIN yang disetujui di site yang sama. Hanya staf K3 (RLS Karyawan
  tidak membuka stok). UI: `app/(app)/apd/pengajuan/stock-compare.tsx`. **NRP opsional**: `employees.code` nullable (APD-NNNN lama dikosongkan),
  label NRP hanya di modul APD (Manpower tetap "NIK"); `employee_save` mempertahankan `department` bila kunci tidak dikirim. Manpower: kolom/field
  Section diganti **Site** (`location_id`), impor Manpower tidak lagi membaca Section.
- **Produksi (2026-12-07)**: paket `db/out/supabase/apd-susulan-20261207/` (25→30, `20261207120000`–`05`) di lourdes-db `767cac0`. Objek 25–28
  ternyata sudah ada di DB tanpa riwayat → dicatat `migration repair --status applied` (tidak di-push ulang; isinya belum dibandingkan baris per baris
  dengan file); 29 + 30 di-push normal. Terverifikasi: `planned_on` ada, `employees.code` nullable (196 null, 0 `APD-NNNN`), interval Matrix APD benar.
- **Ganti data dengan Excel 2026-12-07** (`db/app/31_apd_ganti_excel.sql`, keputusan user): migration MENGHAPUS semua data transaksi APD
  (mutasi, pengajuan + approval/notifikasi, riwayat awal, ukuran, nomor `APD`); karyawan, jenis, gudang tetap. `apd_import_legacy` versi 31 menimpa
  master barang dengan Excel dan menonaktifkan barang di luar Excel. Isi ulang lewat `/apd/impor` (bagian 1 lalu 2). Serah-terima
  `db/out/supabase/apd-ganti-excel-20261207/`, terpasang di lourdes-db `4b46344` (2026-12-07; backup `~/project/vps-backups/lourdes_safehub_20261207_1054.dump`). Uji lokal Excel asli: 51 barang, opening 37/280,
  IN 17/297, OUT 140/193, 42 pengajuan, 196 karyawan, 828 ukuran, 1.436 riwayat. Site Excel butuh lokasi: AMI BA BIB BPN DIZA DMP ENIM GIS HO IPT MANADO MIFA MIP TAL.
- **Ekspor Excel & impor template (2026-12-07)**: ekspor = `lib/apd-export.ts` (SATU sumber dengan tab: parser + loader `lib/apd.ts` tanpa halaman) →
  route `/apd/ekspor?tab=<tab>&mode=filter|semua` (tombol `ExcelDownloadMenu` di `ApdListShell` lewat `exportTab`, jumlah "Semua data" =
  `countApdExportAction`) dan `tab=lengkap` (tombol "Ekspor lengkap" di header: Ringkasan, Pengajuan, MTR MR, Update Stock, Stok per Gudang, IN, OUT,
  RETUR, SO & Penyesuaian, Populasi Manpower, Matrix APD, Master Barang APD). Matriks APD Karyawan = `holdingMatrix()` (lib/apd.ts, dipakai tab
  & ekspor). `lib/excel.ts` kini mendukung `group` (header 2 baris, sel grup digabung), `fill` per sel, `freezeColumns`. Impor = kit Impor Data
  (target `apd_items/apd_in/apd_out/apd_return/apd_opname/apd_sizes`, grup `apd`, kolom = sheet Excel Monitoring APD) di tab "Impor dari
  Template" `/apd/impor` (tab "Pindahan Excel Lama" = wizard sekali-jalan lama). Hak per target = `canImportTarget()` (lib/import/targets.ts,
  cermin `import_commit`). DB `db/app/32_apd_impor_template.sql` (`import_row_apd`, tulis lewat `apd_item_save/apd_move_save/apd_size_set`;
  gudang kosong = `gudang_default` dari wizard; transaksi identik yang masih berlaku ditolak = aman impor ganda; opname: selisih → `adjust`,
  belum ada mutasi → `opening`; site lewat nama persis atau satu lokasi yang memuat kodenya). Template APD memuat sheet acuan (`lib/apd-template.ts`);
  template ukuran terisi karyawan aktif + ukuran saat ini. Serah-terima `db/out/supabase/apd-impor-template-20261207/`, terpasang di lourdes-db `4b46344`. `public.locations` produksi punya kolom `code`
  (mis. MIFA, MAN = "SITE MANADO", HO8 = "GMI HO", GIS = "GIS HO"); `apd_import_site` (33_apd_impor_site_kode.sql) mencocokkan nama persis → kode lokasi (`to_jsonb(l)->>'code'`, stub dev tanpa kolom itu) → kata di nama;
  "HO" tetap ambigu ("GMI HO" dan "GIS HO", tidak ada kode HO): tulis nama lengkap atau kode HO8. Serah-terima 33 `db/out/supabase/apd-impor-site-kode-20261207/`, terpasang di lourdes-db `b48a681`. Nama persis & kode juga mencocokkan lokasi nonaktif (disengaja: isian eksplisit); kata di nama hanya lokasi aktif.
- **Edit APD (2026-12-07)** (`db/app/34_apd_edit.sql`, uji `db/tests/23_apd_edit.sql`): semua koreksi = RPC + alasan >= 10 + action log `correct` ("Dikoreksi").
  In / Out = `apd_move_update` (tombol pensil + Riwayat di tab In / Out, `MoveEditSheet`): jenis tetap (ganti jenis = batalkan + catat ulang); stok cek
  TOTAL AKHIR gudang+barang lama dan baru (minus ditolak; stok lama yang sudah minus boleh dikoreksi asal tidak memburuk); pengiriman pengajuan: barang
  sejenis, penerima tetap, qty <= sisa baris; nama barang/gudang/site berubah masuk log lewat `log_extra` (`barang/gudang/site_tujuan`). Pengajuan disetujui =
  `apd_request_amend` (tombol Koreksi di detail, `amend-sheet.tsx`, tanpa approval ulang): rencana kirim, MR, barang sejenis/ukuran/catatan baris, qty hanya
  turun dan >= max(terkirim, diterima gudang, 1); ringkasan baris = `log_extra.baris`. `apd_request_set_mr` tidak me-reset `mr_set_at` bila nomor sama.
  `apd_item_save`: jenis barang yang sudah dipakai transaksi/pengajuan tidak bisa diganti. APD per karyawan = `/apd/karyawan/[id]` (tautan dari matriks
  & Ringkasan): ukuran (`apd_sizes_save`), riwayat awal tambah/ubah/hapus (`apd_issue_history_save/delete`, log `apd_issue_history_logs` hanya untuk
  perubahan lewat RPC, entitas Audit Trail `apd_issue_history`), daftar OUT/retur. Serah-terima `db/out/supabase/apd-edit-20261207/`, terpasang di lourdes-db `9a6b464` (2026-12-07). `apd_issue_history_logs` belum punya `comment on table` (tambahkan di migration berikutnya).
- **Sesuaikan stok & riwayat transaksi (2026-12-17, tanpa perubahan DB)**: tombol Sesuaikan di tab Stok & Kartu Stok (`stock-adjust-sheet.tsx`): user mengisi
  stok FISIK, `adjustStockAction` membaca ulang stok sistem (ditolak bila berubah sejak form tampil) lalu mencatat selisih lewat `apd_move_save` (`adjust`; belum
  ada transaksi di gudang itu = `opening`). Tanggal selalu hari ini (pembandingnya stok saat ini). **Kartu Stok** = `/apd/stok/[id]` (tujuan klik baris tab
  Barang). Klik barang di tab Stok = modal `StockDetailDialog` (10 transaksi terakhir lewat `loadStockMovesAction`, tautan ke Kartu Stok); tanpa filter gudang,
  tab Stok & ekspornya punya satu kolom per gudang (`stockWarehouses`: dalam batas site user, aktif atau nonaktif yang masih berstok). Saldo sebelum → sesudah = `runningBalances` (apd-rules, per gudang + barang, dari SEMUA transaksi berlaku), hanya lewat `pageMoves` (staf K3; gudang di
  luar `access.locationIds` = "-" karena RLS hanya membuka sebagian transaksinya). Jejak (pencatat, waktu, jumlah koreksi, pembatal) = `MoveTrace` +
  `MoveHistoryButton` (`move-history.tsx`), dipakai di In / Out, Kartu Stok, detail pengajuan, APD per karyawan; ekspor In / Out memuat kolom yang sama. Riwayat
  barang & jenis APD = `LOG_ENTITIES` `apd_items`/`apd_types`.
- **Impor workbook berulang (2026-12-17)** (`db/app/40_apd_impor_workbook.sql`, uji `db/tests/28_apd_impor_workbook.sql`, P27-P30): tab "File Monitoring APD"
  (`/apd/impor?tab=pindahan`) memakai RPC `apd_import_workbook(p_company, p_sites, p, p_warehouse, p_opts)`; `apd_import_legacy` tidak dipakai app lagi. Pilih sheet
  (items/opening/in/out/requests) + cara (`upsert/insert/update/replace`), lalu pratinjau = RPC yang SAMA dengan `dry_run` (sub-transaksi dibatalkan), jadi tidak ada rumus
  pratinjau terpisah. Pencocokan baris tanpa ID = 8 pass di RPC (`apd_stock_moves.import_key` = identitas saat terakhir diimpor). `replace` hanya menghapus hasil impor;
  `delete_scope = 'all'` (admin) juga transaksi app di gudang itu, TIDAK PERNAH pengajuan buatan app; baris terhapus disalin ke `_logs`. Label, zod, bentuk hasil =
  `lib/apd-workbook.ts`. Riwayat = `import_jobs` target `apd_workbook`. **DB dipasang SEBELUM deploy app**. Serah-terima `db/out/supabase/apd-impor-workbook-20261217/`
  (BELUM dipasang). `types/database.ts` untuk 40 diedit manual (`import_key` belum ada di tipe Row).
- **Belum**: blok Beranda APD, harga barang, tugas "kirim APD" di Tugas Saya (sementara lewat filter Belum Terpenuhi), `types/database.ts` untuk 30 diedit
  manual (cocok dengan produksi; jalankan ulang `npm run db:types` setelah 30 terpasang di Supabase lokal). Types dari produksi
  (`lourdes-db/scripts/gen-types.sh safehub`) belum bisa dipakai: 13 error di bagian platform, mis. `public.my_apps()` produksi mengembalikan
  `app_id` (stub dev & kode app: `id`) → `/no-access` dan pemilih app membaca kolom yang tidak ada.

## Landing publik (`/selamat-datang`)

- Tamu di `/` diarahkan ke sini (`lib/supabase/proxy.ts`); deep link tetap ke login. Tombol Masuk = `/auth/login`
  (user yang sudah login diteruskan proxy ke `/`). Tidak membaca data; tidak masuk cache SW (`NO_CACHE_PATHS`).
- **SEO**: hanya landing yang diindeks (layout akar = noindex, jangan diubah); `app/robots.ts`, `app/sitemap.ts` (publik di proxy), JSON-LD di
  `page.tsx`, gambar berbagi `opengraph-image.png` 1200×630 (tangkapan hero; ganti bila hero berubah).
- Isi = `app/selamat-datang/content.ts`; gaya `landing.css` (prefix `lp-`, satu tampilan, tidak ikut 4 mode tema). Bentuk partikel =
  `shapes.ts` (urutan `SHAPES` = urutan elemen `[data-shape]`). Animasi masuk = `animation-timeline: view()` di dalam
  `@supports` (tanpa dukungan = langsung terlihat); semua gerak mati saat `prefers-reduced-motion`.

## Pemasangan DB produksi (dari catatan lourdes-db, 2026-11-25)

- SQL app DISERAHKAN ke repo `lourdes-db` (urutan: migration → `scripts/push.sh --dry-run` → konfirmasi user → push → commit di sana).
  Repo app TIDAK menjalankan `supabase db push` dan TIDAK punya folder `supabase/migrations`. Format lourdes-db: satu file per
  migration `<ts>_<nama>.sql`; migration pertama app `<ts>_app_<app_id>.sql`; platform dan app dipisah.
- Platform produksi BUKAN stub dev: `public.has_app_role(text, app_role)` (enum), `app_access.role` enum. Panggilan di SQL app memakai
  literal (`has_app_role('safehub','admin')`), jangan oper variabel `text` sebagai role. Perubahan di schema `public` (companies, cctv,
  `pg_trgm`) hanya dengan persetujuan eksplisit user dan harus backward compatible.
- Prasyarat yang HARUS ada sebelum SQL app: `public.companies`, `public.cctv_log`, `pg_trgm` di schema `extensions` (index `*_search_idx`).
  Cek DB lebih dulu (`scripts/query.sh` di lourdes-db) dan tulis prasyarat di awal file. `db/app/00_schema.sql` itu rekonstruksi: gunakan
  `lourdes-db/templates/new_app.sql` yang asli, jangan menebak.
- Daftar schema API diatur lewat env `PGRST_DB_SCHEMAS` di Coolify (bukan role `authenticator`).
- Serah-terima SQL ke sesi `lourdes-db` (mesin lain): `db/out/` ada di `.gitignore`, jadi file di sana TIDAK terjangkau lewat git. Sebelum
  menyuruh sesi lain mengambil file, pastikan bisa dijangkau (`git add -f` ke branch sementara, atau minta user menaruh folder di root
  `lourdes-db`) dan sebut SATU path yang konsisten. Migration yang sudah di-push tidak diedit; perubahan berikutnya = file baru.
  Susulan 20→25 Nov (modul K3 ke DB yang sudah berisi boilerplate) terpasang di lourdes-db commit `fe23150`; bandingkan skema
  hasil susulan dengan pemasangan bersih di container sebelum menyerahkan (hasilnya harus identik).
- `drop function safehub.next_doc_number(text,text)` di susulan aman: versi baru `(text,text,text)` punya default `p_reset = 'month'`,
  jadi panggilan lama dua argumen tetap jalan. `notify pgrst, 'reload schema'` cukup (tanpa restart REST).
- Belum dikerjakan: timer `lourdes-maintenance` di VPS (`db/platform/infra/`; tanpa itu pengingat otomatis tidak berjalan), akses user ke app
  (`app_access`), dan `types/database.ts` dari DB produksi (`npm run db:types` hanya membaca Supabase lokal).

## Koreksi terhadap guide (sudah diterapkan di `db/`)

| # | Masalah di guide | Perbaikan |
|---|---|---|
| K1 | `pending_for_me` mengurutkan kolom tanpa alias → error | Kolom diberi alias |
| K2 | Batas ukuran `cctv_events` lolos kalau salah satu kolom null | `coalesce(pg_column_size(x), 0)` |
| K3 | `approval_start` tidak mengecek status dokumen | `approval_context.status`; hanya `draft`/`rejected` yang bisa diajukan |
| K4 | Log frontend punya FK cascade, backend tidak | Ikut backend: log tanpa FK (tetap ada saat dokumen dihapus) |
| K5 | Frontend menyebut `company_visible()` | Ditambahkan sebagai pembungkus `my_company_scope()` |
| K6 | Beberapa RPC hanya dideskripsikan | Ditulis lengkap: `approval_cancel/override`, `request_followup`, `push_*`, `support_*`, `feedback_*`, `approval_template_save` |
| K7 | `admin_note` feedback bisa dibaca pelapor langsung dari tabel | Tabel hanya admin; pelapor lewat view `feedback_mine` (owner-rights, difilter `auth.uid()`) |
| K8 | Pola `x = any ((select f()))` dibaca Postgres sebagai subquery → "malformed array literal" | `x = any ((select f())::text[])` (tetap initplan, dievaluasi sekali) |
| K9 | Lampiran pesan pertama Bantuan diunggah ke `support/new-<uid>/`, tapi policy read hanya mengenal folder id thread → file tidak terbaca siapa pun | Policy read: pemilik folder `new-<uid>` + admin app |

Tambahan: `log_changes` membaca `app.log_extra` supaya RPC penyimpan dokumen menulis ringkasan item di
baris log yang sama (satu aksi = satu baris log); `verify_token` tidak ikut riwayat.

## Perintah

```bash
npm run dev | build | lint | typecheck
npm run db:test            # uji semua SQL (container sekali pakai)
npm run db:local -- apply  # pasang ke Supabase lokal db-lourdes
npm run db:types           # generate types/database.ts (butuh Supabase lokal)
```

Detail `db/`: [db/README.md](db/README.md).
