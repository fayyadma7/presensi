-- Migration 021: PKL attendance menjadi presensi per-siswa-per-hari
--
-- Sebelumnya satu baris pkl_attendance dimiliki satu guru (teacher_id NOT NULL).
-- Sekarang siswa juga dapat melakukan presensi PKL sendiri (masuk / libur) dari
-- akun siswa. Agar tidak terjadi duplikasi saat beberapa guru membimbing siswa
-- yang sama, kunci unik dipindah ke (student_id, date).
--
-- teacher_id tetap disimpan sebagai pencatat terakhir (audit), tetapi boleh NULL
-- untuk presensi yang dicatat siswa sendiri. `recorded_by` menandai sumbernya.

BEGIN;

-- 1. Bersihkan duplikat (student_id, date) bila sudah ada data.
--    Baris yang dicatat guru diprioritaskan, lalu yang terbaru.
WITH ranked AS (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY student_id, date
           ORDER BY (teacher_id IS NOT NULL) DESC, created_at DESC NULLS LAST, id
         ) AS rn
  FROM pkl_attendance
)
DELETE FROM pkl_attendance p
USING ranked r
WHERE p.id = r.id AND r.rn > 1;

-- 2. Satu siswa hanya punya satu catatan PKL per tanggal.
ALTER TABLE pkl_attendance
  DROP CONSTRAINT IF EXISTS pkl_attendance_teacher_id_student_id_date_key;

ALTER TABLE pkl_attendance
  ADD CONSTRAINT pkl_attendance_student_id_date_key UNIQUE (student_id, date);

-- 3. teacher_id boleh NULL (presensi mandiri siswa).
ALTER TABLE pkl_attendance ALTER COLUMN teacher_id DROP NOT NULL;

-- 4. Sumber pencatat.
ALTER TABLE pkl_attendance
  ADD COLUMN IF NOT EXISTS recorded_by TEXT DEFAULT 'guru';

UPDATE pkl_attendance
SET recorded_by = CASE WHEN teacher_id IS NULL THEN 'siswa' ELSE 'guru' END
WHERE recorded_by IS NULL;

ALTER TABLE pkl_attendance DROP CONSTRAINT IF EXISTS pkl_attendance_recorded_by_check;
ALTER TABLE pkl_attendance ADD CONSTRAINT pkl_attendance_recorded_by_check
  CHECK (recorded_by IN ('guru', 'siswa'));

-- 5. Kebijakan RLS: guru dapat mengelola presensi seluruh siswa bimbingannya,
--    siswa dapat mengelola presensinya sendiri.
DROP POLICY IF EXISTS "Guru manage own pkl_attendance" ON pkl_attendance;

DROP POLICY IF EXISTS "Guru manage bimbingan pkl_attendance" ON pkl_attendance;
CREATE POLICY "Guru manage bimbingan pkl_attendance" ON pkl_attendance
  FOR ALL
  USING (
    teacher_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM pkl_students ps
      WHERE ps.student_id = pkl_attendance.student_id
        AND ps.teacher_id = auth.uid()
    )
  )
  WITH CHECK (
    teacher_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM pkl_students ps
      WHERE ps.student_id = pkl_attendance.student_id
        AND ps.teacher_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Siswa manage own pkl_attendance" ON pkl_attendance;
CREATE POLICY "Siswa manage own pkl_attendance" ON pkl_attendance
  FOR ALL
  USING (student_id = auth.uid())
  WITH CHECK (student_id = auth.uid());

COMMIT;
