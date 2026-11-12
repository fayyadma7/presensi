-- Migration 020: PKL status "Libur" menggantikan "Dispen"
-- Perusahaan/tempat PKL punya hari kerja berbeda-beda. Siswa wajib menandai
-- "Libur" pada hari tidak bekerja (mis. Sabtu & Minggu), sehingga hari tersebut
-- tidak dihitung sebagai alpa pada rekap.

BEGIN;

ALTER TABLE pkl_attendance DROP CONSTRAINT IF EXISTS pkl_attendance_masuk_status_check;

ALTER TABLE pkl_attendance ADD CONSTRAINT pkl_attendance_masuk_status_check
  CHECK (masuk_status IN ('hadir', 'terlambat', 'sakit', 'izin', 'libur', 'alpa'));

COMMIT;
