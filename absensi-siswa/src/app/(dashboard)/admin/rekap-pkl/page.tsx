import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import RekapPklClient from "./RekapPklClient";

export default async function AdminRekapPklPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data: userData, error } = await supabase
    .from("users")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();

  if (error) {
    console.error("Verify PKL recap access error:", error);
    throw new Error("Gagal memverifikasi akses rekap PKL.");
  }

  if (userData?.role !== "admin") {
    redirect("/dashboard");
  }

  return <RekapPklClient />;
}
