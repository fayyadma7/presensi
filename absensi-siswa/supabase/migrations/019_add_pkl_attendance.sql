-- Migration 019: PKL (Praktik Kerja Lapangan) attendance
-- Adds per-teacher student bimbingan list + daily PKL attendance.
-- PKL attendance is independent from the regular school `attendance` table:
--   * free schedule (guru dapat menandai kapan saja, termasuk hari libur)
--   * banyak guru boleh membimbing siswa yang sama
--   * satu baris per (guru, siswa, tanggal)

BEGIN;

-- ================================================================
-- 1. DAFTAR SISWA BIMBINGAN PKL PER GURU
-- ================================================================
CREATE TABLE IF NOT EXISTS pkl_students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (teacher_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_pkl_students_teacher ON pkl_students(teacher_id);
CREATE INDEX IF NOT EXISTS idx_pkl_students_student ON pkl_students(student_id);

-- ================================================================
-- 2. PRESENSI HARIAN PKL
-- ================================================================
CREATE TABLE IF NOT EXISTS pkl_attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  date DATE NOT NULL DEFAULT CURRENT_DATE,
  masuk_status VARCHAR(20) CHECK (masuk_status IN ('hadir', 'terlambat', 'sakit', 'izin', 'libur', 'alpa')),
  masuk_time TIMESTAMPTZ DEFAULT now(),
  pulang_status VARCHAR(20) CHECK (pulang_status IN ('pulang')),
  pulang_time TIMESTAMPTZ,
  device_fingerprint TEXT,
  location_lat DECIMAL(10, 8),
  location_lng DECIMAL(11, 8),
  log JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (teacher_id, student_id, date)
);

CREATE INDEX IF NOT EXISTS idx_pkl_attendance_teacher ON pkl_attendance(teacher_id);
CREATE INDEX IF NOT EXISTS idx_pkl_attendance_teacher_student_date ON pkl_attendance(teacher_id, student_id, date);
CREATE INDEX IF NOT EXISTS idx_pkl_attendance_date ON pkl_attendance(date);

-- ================================================================
-- 3. ROW LEVEL SECURITY
-- ================================================================
ALTER TABLE pkl_students ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkl_attendance ENABLE ROW LEVEL SECURITY;

-- Read: semua user terautentikasi
DROP POLICY IF EXISTS "Authenticated read pkl_students" ON pkl_students;
CREATE POLICY "Authenticated read pkl_students" ON pkl_students
  FOR SELECT USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Authenticated read pkl_attendance" ON pkl_attendance;
CREATE POLICY "Authenticated read pkl_attendance" ON pkl_attendance
  FOR SELECT USING (auth.role() = 'authenticated');

-- Guru: hanya boleh mengelola barisnya sendiri (teacher_id = auth.uid())
DROP POLICY IF EXISTS "Guru manage own pkl_students" ON pkl_students;
CREATE POLICY "Guru manage own pkl_students" ON pkl_students
  FOR ALL
  USING (teacher_id = auth.uid())
  WITH CHECK (teacher_id = auth.uid());

DROP POLICY IF EXISTS "Guru manage own pkl_attendance" ON pkl_attendance;
CREATE POLICY "Guru manage own pkl_attendance" ON pkl_attendance
  FOR ALL
  USING (teacher_id = auth.uid())
  WITH CHECK (teacher_id = auth.uid());

-- Admin: akses penuh
DROP POLICY IF EXISTS "Admin manage pkl_students" ON pkl_students;
CREATE POLICY "Admin manage pkl_students" ON pkl_students
  FOR ALL USING (EXISTS (SELECT 1 FROM users WHERE users.id = auth.uid() AND users.role = 'admin'));

DROP POLICY IF EXISTS "Admin manage pkl_attendance" ON pkl_attendance;
CREATE POLICY "Admin manage pkl_attendance" ON pkl_attendance
  FOR ALL USING (EXISTS (SELECT 1 FROM users WHERE users.id = auth.uid() AND users.role = 'admin'));

COMMIT;
