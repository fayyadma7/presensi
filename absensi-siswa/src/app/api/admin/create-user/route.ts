import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { findAuthUserByEmail } from "@/lib/supabase/admin-auth";

export async function POST(req: NextRequest) {
  const { id, email, password, name, role } = await req.json();

  if (!email || !password || !name || !role) {
    return NextResponse.json({ error: "email, password, name, role required" }, { status: 400 });
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  // Akun yang pernah dihapus tidak dihapus permanen, jadi email-nya masih ada di auth.
  // Jika ditemukan dan memang berstatus terhapus, pulihkan akun tersebut.
  const { user: existingAuth, error: lookupError } = await findAuthUserByEmail(supabase, email);
  if (lookupError) {
    return NextResponse.json({ error: lookupError.message }, { status: 400 });
  }

  if (existingAuth) {
    const { data: existingRow } = await supabase
      .from("users")
      .select("id, deleted_at, role")
      .eq("id", existingAuth.id)
      .maybeSingle();

    if (existingRow && !existingRow.deleted_at) {
      return NextResponse.json({ error: "Email sudah terdaftar" }, { status: 400 });
    }

    const { error: updateAuthError } = await supabase.auth.admin.updateUserById(existingAuth.id, {
      password,
      email_confirm: true,
      ban_duration: "none",
      user_metadata: { name, role },
    });

    if (updateAuthError) {
      return NextResponse.json({ error: updateAuthError.message }, { status: 400 });
    }

    const { error: restoreError } = await supabase.from("users").upsert({
      id: existingAuth.id,
      email,
      name,
      role,
      deleted_at: null,
    });

    if (restoreError) {
      return NextResponse.json({ error: restoreError.message }, { status: 400 });
    }

    if (role === "siswa") {
      await supabase
        .from("students")
        .update({ status: "active", name, email })
        .eq("id", existingAuth.id);
    }

    return NextResponse.json({ userId: existingAuth.id, restored: true });
  }

  const { data, error } = await supabase.auth.admin.createUser({
    id: id || undefined,
    email,
    password,
    email_confirm: true,
    user_metadata: { name, role },
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ userId: data.user.id, restored: false });
}
