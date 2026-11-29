import { redirect } from "next/navigation";
import { PklAttendanceTab } from "@/components/PklAttendanceTab";
import { createClient } from "@/lib/supabase/server";

export default async function TenagaKependidikanPklPage() {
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
    console.error("Verify PKL access error:", error);
    throw new Error("Gagal memverifikasi akses halaman PKL.");
  }

  if (userData?.role !== "tenaga_kependidikan") {
    redirect("/dashboard");
  }

  return <PklAttendanceTab />;
}
