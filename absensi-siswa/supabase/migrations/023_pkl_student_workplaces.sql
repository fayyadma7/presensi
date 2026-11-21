-- Allow a teacher to assign the same student to multiple PKL workplaces.
BEGIN;

ALTER TABLE pkl_students
  ADD COLUMN IF NOT EXISTS workplace TEXT NOT NULL DEFAULT 'Belum ditentukan';

ALTER TABLE pkl_students
  DROP CONSTRAINT IF EXISTS pkl_students_teacher_id_student_id_key;

CREATE UNIQUE INDEX IF NOT EXISTS pkl_students_teacher_student_workplace_key
  ON pkl_students (teacher_id, student_id, workplace);

COMMIT;
