import type { SupabaseClient } from "@supabase/supabase-js";

// Mencari akun auth berdasarkan email. Akun yang pernah dihapus (soft delete)
// tetap tersimpan di auth, sehingga pencarian ini dipakai untuk memulihkannya.
export async function findAuthUserByEmail(supabase: SupabaseClient, email: string) {
  const target = email.trim().toLowerCase();
  const perPage = 1000;

  for (let page = 1; page <= 20; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) return { user: null, error };

    const found = (data?.users || []).find(
      (u) => String(u.email || "").toLowerCase() === target
    );
    if (found) return { user: found, error: null };
    if (!data?.users || data.users.length < perPage) break;
  }

  return { user: null, error: null };
}
