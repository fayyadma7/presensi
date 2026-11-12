import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

// Soft delete: data TIDAK dihapus permanen.
// - Siswa ditandai students.status = 'inactive' (hilang dari daftar & presensi)
// - Akun ditandai users.deleted_at (hilang dari daftar guru/admin/dashboard)
// - Akun auth diblokir login, tetapi tetap tersimpan sehingga bisa dipulihkan
export async function POST(req: NextRequest) {
  const { userId } = await req.json();

  if (!userId) {
    return NextResponse.json({ error: "userId required" }, { status: 400 });
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  const { data: userRow } = await supabase
    .from("users")
    .select("role")
    .eq("id", userId)
    .maybeSingle();

  const isStudent = !userRow || userRow.role === "siswa";

  if (isStudent) {
    const { error: studentError } = await supabase
      .from("students")
      .update({ status: "inactive" })
      .eq("id", userId);
    if (studentError) {
      console.error("Gagal menonaktifkan siswa:", studentError);
    }
  }

  const { error: userError } = await supabase
    .from("users")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", userId);
  if (userError) {
    console.error("Gagal menandai akun terhapus:", userError);
  }

  // Blokir login (bukan hapus) agar akun tetap bisa dipulihkan.
  const { error: banError } = await supabase.auth.admin.updateUserById(userId, {
    ban_duration: "876000h",
  });
  if (banError) {
    console.error("Gagal memblokir akun:", banError.message);
  }

  return NextResponse.json({ success: true });
}
