import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { findAuthUserByEmail } from "@/lib/supabase/admin-auth";

interface ImportUser {
  email: string;
  password: string;
  name: string;
  role: string;
  nis?: string;
  class_id?: string;
}

export async function POST(req: NextRequest) {
  const { users } = await req.json();

  if (!users || !Array.isArray(users) || users.length === 0) {
    return NextResponse.json({ error: "users array required" }, { status: 400 });
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  const results: { index: number; success: boolean; error?: string; userId?: string; restored?: boolean }[] = [];

  for (let i = 0; i < users.length; i++) {
    const user: ImportUser = users[i];

    if (!user.email || !user.password || !user.name || !user.role) {
      results.push({ index: i, success: false, error: "Field wajib kosong (email, password, name, role)" });
      continue;
    }

    // Akun yang pernah dihapus tetap ada di auth. Jika ditemukan dan berstatus
    // terhapus, pulihkan akun tersebut alih-alih membuat akun baru.
    const { user: existingAuth, error: lookupError } = await findAuthUserByEmail(supabase, user.email);
    if (lookupError) {
      results.push({ index: i, success: false, error: lookupError.message });
      continue;
    }

    let userId: string;
    let restored = false;

    if (existingAuth) {
      const { data: existingRow } = await supabase
        .from("users")
        .select("id, deleted_at")
        .eq("id", existingAuth.id)
        .maybeSingle();

      if (existingRow && !existingRow.deleted_at) {
        results.push({ index: i, success: false, error: "Email sudah terdaftar" });
        continue;
      }

      const { error: updateAuthError } = await supabase.auth.admin.updateUserById(existingAuth.id, {
        password: user.password,
        email_confirm: true,
        ban_duration: "none",
        user_metadata: { name: user.name, role: user.role },
      });

      if (updateAuthError) {
        results.push({ index: i, success: false, error: updateAuthError.message });
        continue;
      }

      userId = existingAuth.id;
      restored = true;
    } else {
      const { data: authData, error: authError } = await supabase.auth.admin.createUser({
        email: user.email,
        password: user.password,
        email_confirm: true,
        user_metadata: { name: user.name, role: user.role },
      });

      if (authError) {
        results.push({ index: i, success: false, error: authError.message });
        continue;
      }

      userId = authData.user.id;
    }

    // 2. Simpan/perbarui data di tabel users
    const { error: userError } = await supabase.from("users").upsert(
      {
        id: userId,
        email: user.email,
        name: user.name,
        role: user.role,
        deleted_at: null,
      },
      { onConflict: "id" }
    );

    if (userError) {
      results.push({ index: i, success: false, error: `users table: ${userError.message}` });
      continue;
    }

    // 3. Jika siswa, simpan/perbarui data di tabel students
    if (user.role === "siswa" && user.nis) {
      const { error: studentError } = await supabase.from("students").upsert(
        {
          id: userId,
          nis: user.nis,
          barcode: user.nis,
          name: user.name,
          class_id: user.class_id || null,
          email: user.email,
          status: "active",
        },
        { onConflict: "id" }
      );

      if (studentError) {
        results.push({ index: i, success: false, error: `students table: ${studentError.message}` });
        continue;
      }
    }

    results.push({ index: i, success: true, userId, restored });
  }

  const succeeded = results.filter((r) => r.success).length;
  const failed = results.filter((r) => !r.success).length;

  return NextResponse.json({ results, succeeded, failed, total: users.length });
}
