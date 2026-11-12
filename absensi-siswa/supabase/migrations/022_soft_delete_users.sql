-- Migration 022: Soft delete pengguna (guru & siswa)
--
-- Menghapus akun dari panel admin tidak lagi menghapus baris secara permanen.
-- Sebagai gantinya:
--   * siswa  -> students.status = 'inactive'
--   * semua  -> users.deleted_at = now()
--   * akun auth tetap ada, tetapi diblokir login (ban) sehingga bisa dipulihkan.
--
-- Semua daftar (admin, dashboard, wali kelas, dsb.) menyaring deleted_at IS NULL.

BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_users_deleted_at ON users(deleted_at);

COMMIT;
