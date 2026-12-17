#!/usr/bin/env bash
# Gabungkan file db/ menjadi satu SQL dengan placeholder diganti.
# Pakai: scripts/db-build.sh <mode> <app_id> <host> "<nama>"  > out.sql
#   mode: platform | app | migration | app-no-example | verify | dev-stub | dev-storage-stub | seed
# Untuk migration lourdes-db: `migration` (tanpa 09_verify; `app-no-example` setelah contoh dihapus).
# `app` = semua termasuk 09_verify (dipakai uji); `verify` = 09_verify saja (OPSIONAL, butuh izin user:
# membuka satu fungsi untuk anon).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODE="${1:?mode}"; APP="${2:-safehub}"; HOST="${3:-safehub}"; NAME="${4:-Safe Hub}"

if ! [[ "$APP" =~ ^[a-z][a-z0-9_]{1,40}$ ]]; then echo "app_id tidak valid: $APP" >&2; exit 1; fi
if ! [[ "$HOST" =~ ^[a-z][a-z0-9-]{1,40}$ ]]; then echo "host tidak valid: $HOST" >&2; exit 1; fi

case "$MODE" in
  platform)          FILES=(platform/p01_companies.sql platform/p02_cctv.sql platform/p03_maintenance.sql) ;;
  app)               FILES=(app/00_schema.sql app/01_base.sql app/02_notifications.sql app/03_approval.sql
                            app/04_support.sql app/05_feedback.sql app/06_updates.sql app/07_storage.sql
                            app/08_maintenance.sql app/10_fondasi.sql app/11_kejadian_pica.sql app/12_inspeksi_kpi.sql app/13_tsp.sql app/14_pengingat.sql app/15_audit.sql app/16_laporan.sql app/17_people.sql app/18_pelatihan.sql app/19_kontraktor.sql app/20_dokumen.sql app/21_impor_pengingat.sql app/22_maintenance.sql app/23_maintenance_lanjutan.sql app/24_apd.sql app/25_apd_impor.sql app/26_kejadian_cetak.sql app/27_apd_karyawan.sql app/28_apd_gudang.sql app/29_apd_matrix_excel.sql app/30_apd_revisi.sql app/31_apd_ganti_excel.sql app/32_apd_impor_template.sql app/33_apd_impor_site_kode.sql app/34_apd_edit.sql app/35_inspeksi_objek.sql app/36_inspeksi_objek_wajib.sql app/37_objek_riwayat.sql app/38_hapus_inspeksi_observasi.sql app/39_inspeksi_butir_ukur.sql app/40_apd_impor_workbook.sql app/example_pengajuan.sql app/09_verify.sql) ;;
  migration)         FILES=(app/00_schema.sql app/01_base.sql app/02_notifications.sql app/03_approval.sql
                            app/04_support.sql app/05_feedback.sql app/06_updates.sql app/07_storage.sql
                            app/08_maintenance.sql app/10_fondasi.sql app/11_kejadian_pica.sql app/12_inspeksi_kpi.sql app/13_tsp.sql app/14_pengingat.sql app/15_audit.sql app/16_laporan.sql app/17_people.sql app/18_pelatihan.sql app/19_kontraktor.sql app/20_dokumen.sql app/21_impor_pengingat.sql app/22_maintenance.sql app/23_maintenance_lanjutan.sql app/24_apd.sql app/25_apd_impor.sql app/26_kejadian_cetak.sql app/27_apd_karyawan.sql app/28_apd_gudang.sql app/29_apd_matrix_excel.sql app/30_apd_revisi.sql app/31_apd_ganti_excel.sql app/32_apd_impor_template.sql app/33_apd_impor_site_kode.sql app/34_apd_edit.sql app/35_inspeksi_objek.sql app/36_inspeksi_objek_wajib.sql app/37_objek_riwayat.sql app/38_hapus_inspeksi_observasi.sql app/39_inspeksi_butir_ukur.sql app/40_apd_impor_workbook.sql app/example_pengajuan.sql) ;;
  verify)            FILES=(app/09_verify.sql) ;;
  app-no-example)    FILES=(app/00_schema.sql app/01_base.sql app/02_notifications.sql app/03_approval.sql
                            app/04_support.sql app/05_feedback.sql app/06_updates.sql app/07_storage.sql
                            app/08_maintenance.sql app/10_fondasi.sql app/11_kejadian_pica.sql app/12_inspeksi_kpi.sql app/13_tsp.sql app/14_pengingat.sql app/15_audit.sql app/16_laporan.sql app/17_people.sql app/18_pelatihan.sql app/19_kontraktor.sql app/20_dokumen.sql app/21_impor_pengingat.sql app/22_maintenance.sql app/23_maintenance_lanjutan.sql app/24_apd.sql app/25_apd_impor.sql app/26_kejadian_cetak.sql app/27_apd_karyawan.sql app/28_apd_gudang.sql app/29_apd_matrix_excel.sql app/30_apd_revisi.sql app/31_apd_ganti_excel.sql app/32_apd_impor_template.sql app/33_apd_impor_site_kode.sql app/34_apd_edit.sql app/35_inspeksi_objek.sql app/36_inspeksi_objek_wajib.sql app/37_objek_riwayat.sql app/38_hapus_inspeksi_observasi.sql app/39_inspeksi_butir_ukur.sql app/40_apd_impor_workbook.sql) ;;
  dev-stub)          FILES=(dev/00_platform_stub.sql) ;;
  dev-storage-stub)  FILES=(dev/00_storage_stub.sql) ;;
  seed)              FILES=(dev/seed.sql) ;;
  *) echo "mode tidak dikenal: $MODE" >&2; exit 1 ;;
esac

ESC_NAME="${NAME//\'/\'\'}"
for f in "${FILES[@]}"; do
  echo "-- >>> db/$f"
  sed -e "s/__APP__/$APP/g" -e "s/__HOST__/$HOST/g" -e "s/__NAME__/${ESC_NAME//\//\/}/g" "$ROOT/db/$f"
  echo
done
