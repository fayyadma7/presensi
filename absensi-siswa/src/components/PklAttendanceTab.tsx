"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import {
  Briefcase,
  CheckCircle,
  Link2,
  ListChecks,
  Loader2,
  Search,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { getCurrentPosition } from "@/lib/geofencing";
import { getDeviceFingerprint } from "@/lib/device";
import { formatDateLocal } from "@/lib/helpers";
import { toast } from "sonner";
import DashboardNavigationLink from "@/components/DashboardNavigationLink";
import dynamic from "next/dynamic";

const Dialog = dynamic(() => import("@/components/ui/dialog").then((m) => m.Dialog), { ssr: false });
const DialogContent = dynamic(() => import("@/components/ui/dialog").then((m) => m.DialogContent), { ssr: false });
const DialogHeader = dynamic(() => import("@/components/ui/dialog").then((m) => m.DialogHeader), { ssr: false });
const DialogTitle = dynamic(() => import("@/components/ui/dialog").then((m) => m.DialogTitle), { ssr: false });

interface PklStudent {
  pklId: string;
  studentId: string;
  nis: string;
  name: string;
  className: string;
}

interface StudentOption {
  id: string;
  nis: string;
  name: string;
  className: string;
}

interface PklAttendanceRecord {
  student_id: string;
  masuk_status: string | null;
  pulang_status: string | null;
  location_lat: number | null;
  location_lng: number | null;
}

const STATUS_VARIANTS: Record<string, string> = {
  hadir: "bg-success/10 text-success border-2 border-success/20",
  terlambat: "bg-warning/10 text-warning border-2 border-warning/20",
  sakit: "bg-secondary/10 text-secondary border-2 border-secondary/20",
  izin: "bg-secondary/10 text-secondary border-2 border-secondary/20",
  libur: "bg-muted text-muted-foreground border-2 border-border",
  alpa: "bg-destructive/10 text-destructive border-2 border-destructive/20",
};

const STATUS_LABELS: Record<string, string> = {
  hadir: "Hadir",
  terlambat: "Terlambat",
  sakit: "Sakit",
  izin: "Izin",
  libur: "Libur",
  alpa: "Alpa",
};

const MARK_OPTIONS = [
  { key: "hadir", short: "H", label: "Hadir" },
  { key: "terlambat", short: "T", label: "Terlambat" },
  { key: "sakit", short: "S", label: "Sakit" },
  { key: "izin", short: "I", label: "Izin" },
  { key: "libur", short: "L", label: "Libur" },
  { key: "alpa", short: "A", label: "Alpa" },
];

function resolveClassName(classes: unknown): string {
  if (Array.isArray(classes) && classes.length > 0) {
    return (classes[0] as { name?: string })?.name || "";
  }
  if (classes && typeof classes === "object" && "name" in (classes as Record<string, unknown>)) {
    return (classes as { name?: string }).name || "";
  }
  return "";
}

export function PklAttendanceTab() {
  const supabase = createClient();
  const { userId } = useAuth();

  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<PklStudent[]>([]);
  const [berangkatMap, setBerangkatMap] = useState<Record<string, string>>({});
  const [pulangMap, setPulangMap] = useState<Record<string, string>>({});
  const [locationMap, setLocationMap] = useState<Record<string, { lat: number; lng: number } | null>>({});
  const [presenceType, setPresenceType] = useState<"berangkat" | "pulang">("berangkat");
  const [search, setSearch] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);
  const [position, setPosition] = useState<{ lat: number; lng: number } | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [addLoading, setAddLoading] = useState(false);
  const [addSaving, setAddSaving] = useState(false);
  const [allStudents, setAllStudents] = useState<StudentOption[]>([]);
  const [addSearch, setAddSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [removeTarget, setRemoveTarget] = useState<PklStudent | null>(null);
  const [removing, setRemoving] = useState(false);

  const fetchRows = useCallback(async () => {
    if (!userId) return;
    setLoading(true);

    const { data, error } = await supabase
      .from("pkl_students")
      .select("id, student_id, students!inner(id, nis, name, status, classes(name))")
      .eq("teacher_id", userId)
      .order("created_at", { ascending: true });

    if (error) {
      console.error("Fetch PKL students error:", error);
      toast.error("Gagal memuat siswa bimbingan PKL.");
      setRows([]);
      setLoading(false);
      return;
    }

    const mapped: PklStudent[] = (data || []).map((row: {
      id: string;
      student_id: string;
      students: { id: string; nis: string; name: string; classes: unknown } | null;
    }) => ({
      pklId: row.id,
      studentId: row.student_id,
      nis: row.students?.nis || "-",
      name: row.students?.name || "-",
      className: resolveClassName(row.students?.classes),
    }));

    mapped.sort((a, b) => a.name.localeCompare(b.name, "id"));
    setRows(mapped);

    if (mapped.length === 0) {
      setBerangkatMap({});
      setPulangMap({});
      setLocationMap({});
      setLoading(false);
      return;
    }

    const today = formatDateLocal();
    const { data: attData } = await supabase
      .from("pkl_attendance")
      .select("student_id, masuk_status, pulang_status, location_lat, location_lng")
      .eq("date", today)
      .in("student_id", mapped.map((m) => m.studentId));

    const bMap: Record<string, string> = {};
    const pMap: Record<string, string> = {};
    const lMap: Record<string, { lat: number; lng: number } | null> = {};
    (attData || []).forEach((a: PklAttendanceRecord) => {
      if (a.masuk_status) {
        bMap[a.student_id] = a.masuk_status;
        lMap[a.student_id] =
          a.location_lat !== null && a.location_lng !== null
            ? { lat: a.location_lat, lng: a.location_lng }
            : null;
      }
      if (a.pulang_status) pMap[a.student_id] = a.pulang_status;
    });

    setBerangkatMap(bMap);
    setPulangMap(pMap);
    setLocationMap(lMap);
    setLoading(false);
  }, [supabase, userId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load bimbingan + presensi hari ini
    fetchRows();
  }, [fetchRows]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const pos = await getCurrentPosition();
      if (cancelled) return;
      if (pos.success) {
        setPosition({ lat: pos.lat, lng: pos.lng });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const markAttendance = useCallback(
    async (studentId: string, status: string) => {
      if (!userId || savingId) return;
      setSavingId(studentId);

      const today = formatDateLocal();
      const nowISO = new Date().toISOString();
      const fingerprint = await getDeviceFingerprint();
      const locationLat = position?.lat ?? null;
      const locationLng = position?.lng ?? null;

      if (presenceType === "berangkat") {
        const { error } = await supabase.from("pkl_attendance").upsert(
          {
            teacher_id: userId,
            student_id: studentId,
            date: today,
            masuk_status: status,
            masuk_time: nowISO,
            device_fingerprint: fingerprint,
            location_lat: locationLat,
            location_lng: locationLng,
            recorded_by: "guru",
          },
          { onConflict: "student_id,date" }
        );
        if (error) {
          console.error("Mark PKL berangkat error:", error);
          toast.error("Gagal menyimpan presensi PKL. Coba lagi.");
        } else {
          toast.success(`Presensi ${STATUS_LABELS[status] || status} tercatat.`);
        }
      } else {
        const { error } = await supabase
          .from("pkl_attendance")
          .update({
            pulang_status: "pulang",
            pulang_time: nowISO,
            device_fingerprint: fingerprint,
            location_lat: locationLat,
            location_lng: locationLng,
          })
          .eq("student_id", studentId)
          .eq("date", today);
        if (error) {
          console.error("Mark PKL pulang error:", error);
          toast.error("Gagal menyimpan presensi pulang PKL. Coba lagi.");
        } else {
          toast.success("Presensi pulang PKL tercatat.");
        }
      }

      await fetchRows();
      setSavingId(null);
    },
    [supabase, userId, savingId, presenceType, position, fetchRows]
  );

  async function openAddDialog() {
    setAddOpen(true);
    setAddSearch("");
    setSelectedIds([]);
    if (allStudents.length > 0) return;

    setAddLoading(true);
    const { data, error } = await supabase
      .from("students")
      .select("id, nis, name, status, classes(name)")
      .eq("status", "active")
      .order("name");

    if (error) {
      console.error("Fetch students error:", error);
      toast.error("Gagal memuat data siswa.");
    } else {
      setAllStudents(
        (data || []).map((s: { id: string; nis: string; name: string; classes: unknown }) => ({
          id: s.id,
          nis: s.nis,
          name: s.name,
          className: resolveClassName(s.classes),
        }))
      );
    }
    setAddLoading(false);
  }

  const existingStudentIds = useMemo(() => new Set(rows.map((r) => r.studentId)), [rows]);

  const addCandidates = useMemo(() => {
    const tokens = addSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return allStudents
      .filter((s) => {
        if (!tokens.length) return true;
        const hay = `${s.name} ${s.nis}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      })
      .slice(0, 200);
  }, [allStudents, addSearch]);

  async function submitAdd() {
    if (!userId || selectedIds.length === 0) return;
    setAddSaving(true);
    const payload = selectedIds
      .filter((id) => !existingStudentIds.has(id))
      .map((id) => ({ teacher_id: userId, student_id: id }));

    if (payload.length === 0) {
      setAddSaving(false);
      setAddOpen(false);
      return;
    }

    const { error } = await supabase
      .from("pkl_students")
      .upsert(payload, { onConflict: "teacher_id,student_id", ignoreDuplicates: true });

    if (error) {
      console.error("Add PKL students error:", error);
      toast.error("Gagal menambahkan siswa bimbingan.");
    } else {
      toast.success(`${payload.length} siswa ditambahkan ke bimbingan PKL.`);
      setAddOpen(false);
      await fetchRows();
    }
    setAddSaving(false);
  }

  async function submitRemove() {
    if (!userId || !removeTarget) return;
    setRemoving(true);
    const { error } = await supabase
      .from("pkl_students")
      .delete()
      .eq("id", removeTarget.pklId)
      .eq("teacher_id", userId);

    if (error) {
      console.error("Remove PKL student error:", error);
      toast.error("Gagal mengeluarkan siswa dari bimbingan.");
    } else {
      toast.success(`${removeTarget.name} dikeluarkan dari bimbingan PKL.`);
      setRemoveTarget(null);
      await fetchRows();
    }
    setRemoving(false);
  }

  const filteredRows = useMemo(() => {
    const tokens = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return rows;
    return rows.filter((r) => {
      const hay = `${r.name} ${r.nis}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [rows, search]);

  const todayLabel = new Date().toLocaleDateString("id-ID", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-start gap-3">
        <div className="p-3 bg-primary/10 rounded-2xl">
          <Briefcase className="h-6 w-6 text-primary" />
        </div>
        <div>
          <h1 className="font-heading text-2xl font-bold text-foreground">Presensi PKL</h1>
          <p className="text-sm text-muted-foreground">
            Praktik Kerja Lapangan · {todayLabel}
          </p>
        </div>
      </div>

      {/* Controls */}
      <div className="space-y-3">
        <button
          type="button"
          onClick={openAddDialog}
          className="clay-button w-full sm:w-auto px-4 py-2.5 text-white text-sm font-bold rounded-xl cursor-pointer inline-flex items-center justify-center gap-2"
        >
          <UserPlus className="h-4 w-4" />
          Tambah Siswa Bimbingan
        </button>

        <div className="space-y-2">
          <label className="text-sm font-bold text-foreground">Tipe Presensi</label>
          <select
            value={presenceType}
            onChange={(e) => setPresenceType(e.target.value as "berangkat" | "pulang")}
            className="clay-input h-11 px-4 rounded-xl outline-none cursor-pointer w-full sm:w-40"
          >
            <option value="berangkat">Berangkat</option>
            <option value="pulang">Pulang</option>
          </select>
        </div>

        <DashboardNavigationLink
          href="/guru/rekap-pkl"
          className="clay-button-accent w-full sm:w-auto px-4 py-2.5 text-white text-sm font-bold rounded-xl cursor-pointer inline-flex items-center justify-center gap-2"
        >
          <ListChecks className="h-4 w-4" />
          Rekap PKL
        </DashboardNavigationLink>
      </div>

      {/* Student list */}
      <div className="clay-card overflow-hidden">
        <div className="px-6 py-4 border-b border-border/50 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <ListChecks className="h-5 w-5 text-primary" />
                <h2 className="font-heading font-bold text-foreground">Daftar Siswa Bimbingan</h2>
              </div>
              <span className="clay-badge mt-1.5 inline-flex px-2.5 py-1 text-xs font-bold bg-primary/10 text-primary whitespace-nowrap">
                {rows.length} siswa bimbingan
              </span>
            </div>
            {search.trim() !== "" && (
              <span className="clay-badge px-2.5 py-1 text-xs font-bold bg-primary/10 text-primary whitespace-nowrap">
                {filteredRows.length} dari {rows.length} siswa
              </span>
            )}
          </div>

          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama / NIS siswa..."
              aria-label="Cari siswa bimbingan berdasarkan nama atau NIS"
              className="clay-input w-full h-11 pl-10 pr-10 rounded-xl text-sm outline-none"
            />
            {search !== "" && (
              <button
                type="button"
                onClick={() => setSearch("")}
                title="Hapus pencarian"
                aria-label="Hapus pencarian"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer clay-transition"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
          <table className="w-full">
            <thead className="sticky top-0 bg-white z-10">
              <tr className="border-b border-border/50">
                <th className="px-4 py-3 text-center text-xs font-bold text-muted-foreground uppercase whitespace-nowrap">NIS</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-muted-foreground uppercase">Nama</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-muted-foreground uppercase whitespace-nowrap">Kelas</th>
                <th className="px-4 py-3 text-center text-xs font-bold text-muted-foreground uppercase whitespace-nowrap">Status</th>
                <th className="px-4 py-3 text-center text-xs font-bold text-muted-foreground uppercase whitespace-nowrap">Lokasi</th>
                <th className="px-4 py-3 text-center text-xs font-bold text-muted-foreground uppercase whitespace-nowrap">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-muted-foreground">
                    <Loader2 className="h-5 w-5 animate-spin inline-block mr-2" />
                    Memuat siswa bimbingan...
                  </td>
                </tr>
              )}

              {!loading && filteredRows.map((student) => {
                const berangkatStatus = berangkatMap[student.studentId];
                const pulangStatus = pulangMap[student.studentId];
                const location = locationMap[student.studentId];
                const isPresentAtSchool = berangkatStatus === "hadir" || berangkatStatus === "terlambat";
                const hasCheckedOut = pulangStatus === "pulang";
                const pulangDisabled = !isPresentAtSchool || hasCheckedOut;
                const pulangTitle = !isPresentAtSchool
                  ? "Pulang hanya dapat dicatat untuk siswa yang berstatus Hadir/Terlambat"
                  : hasCheckedOut
                    ? "Siswa sudah presensi pulang"
                    : "Catat presensi pulang";

                const displayStatus = presenceType === "berangkat"
                  ? berangkatStatus
                  : isPresentAtSchool
                    ? (hasCheckedOut ? "sudah_pulang" : "belum_pulang")
                    : (berangkatStatus || null);

                const badgeClass = presenceType === "berangkat"
                  ? STATUS_VARIANTS[displayStatus || ""] || "bg-muted text-muted-foreground"
                  : hasCheckedOut
                    ? "bg-primary text-primary-foreground border-2 border-primary"
                    : isPresentAtSchool
                      ? "bg-muted text-muted-foreground"
                      : STATUS_VARIANTS[berangkatStatus || ""] || "bg-muted text-muted-foreground";

                const badgeLabel = presenceType === "berangkat"
                  ? (displayStatus ? STATUS_LABELS[displayStatus] || displayStatus : "Belum Presensi")
                  : hasCheckedOut
                    ? "Sudah Pulang"
                    : isPresentAtSchool
                      ? "Belum Pulang"
                      : berangkatStatus
                        ? STATUS_LABELS[berangkatStatus] || berangkatStatus
                        : "Belum Presensi Masuk";

                return (
                  <tr key={student.pklId} className="border-b border-border/50 last:border-0 hover:bg-muted/30 transition-colors duration-150">
                    <td className="px-4 py-3 font-mono text-sm whitespace-nowrap">{student.nis}</td>
                    <td className="px-4 py-3 font-medium">{student.name}</td>
                    <td className="px-4 py-3 text-sm text-muted-foreground whitespace-nowrap">{student.className || "-"}</td>
                    <td className="px-4 py-3">
                      <span className={`clay-badge px-2 py-0.5 text-xs font-bold whitespace-nowrap ${badgeClass}`}>
                        {badgeLabel}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center whitespace-nowrap">
                      {location ? (
                        <a
                          href={`https://www.google.com/maps?q=${location.lat},${location.lng}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-bold text-primary hover:underline"
                        >
                          Lihat Lokasi
                        </a>
                      ) : (
                        <span className="text-xs text-muted-foreground">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        {presenceType === "berangkat" ? (
                          MARK_OPTIONS.map((option) => (
                            <button
                              key={option.key}
                              type="button"
                              onClick={() => markAttendance(student.studentId, option.key)}
                              disabled={savingId === student.studentId}
                              title={option.label}
                              className={`w-7 h-7 rounded-xl text-[11px] font-bold clay-transition ${
                                berangkatStatus === option.key
                                  ? "bg-primary text-primary-foreground shadow-[0_2px_8px_rgba(79,70,229,0.3)]"
                                  : "bg-muted text-muted-foreground hover:bg-primary/10 hover:text-primary cursor-pointer"
                              } ${savingId === student.studentId ? "opacity-50 cursor-wait" : ""}`}
                            >
                              {option.short}
                            </button>
                          ))
                        ) : (
                          <button
                            type="button"
                            onClick={() => markAttendance(student.studentId, "pulang")}
                            disabled={pulangDisabled || savingId === student.studentId}
                            title={pulangTitle}
                            className={`w-7 h-7 rounded-xl text-[11px] font-bold clay-transition ${
                              hasCheckedOut
                                ? "bg-primary text-primary-foreground shadow-[0_2px_8px_rgba(79,70,229,0.3)] cursor-not-allowed opacity-70"
                                : pulangDisabled
                                  ? "bg-muted text-muted-foreground/50 cursor-not-allowed opacity-50"
                                  : "bg-primary text-primary-foreground shadow-[0_2px_8px_rgba(79,70,229,0.3)] cursor-pointer"
                            }`}
                          >
                            P
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setRemoveTarget(student)}
                          title="Keluarkan dari bimbingan"
                          aria-label={`Keluarkan ${student.name} dari bimbingan`}
                          className="ml-1 w-7 h-7 rounded-xl flex items-center justify-center text-destructive/70 hover:bg-destructive/10 hover:text-destructive cursor-pointer clay-transition"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {!loading && filteredRows.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-center py-10 text-muted-foreground">
                    {rows.length === 0 ? (
                      <div className="flex flex-col items-center gap-3">
                        <Briefcase className="h-8 w-8 text-muted-foreground/60" />
                        <p>Belum ada siswa bimbingan PKL.</p>
                        <button
                          type="button"
                          onClick={openAddDialog}
                          className="clay-button px-4 py-2 text-white text-xs font-bold rounded-xl cursor-pointer flex items-center gap-2"
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                          Tambah Siswa Bimbingan
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-3">
                        <p>Tidak ada siswa yang cocok dengan pencarian ini</p>
                        <button
                          type="button"
                          onClick={() => setSearch("")}
                          className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-bold cursor-pointer"
                        >
                          Reset pencarian
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add dialog */}
      <Dialog open={addOpen} onOpenChange={(open) => { if (!open) setAddOpen(false); }}>
        <DialogContent className="sm:max-w-[560px] clay-card border-0 p-0">
          <div className="p-5">
            <DialogHeader>
              <DialogTitle className="font-heading text-lg font-bold">Tambah Siswa Bimbingan PKL</DialogTitle>
            </DialogHeader>

            <div className="mt-3 relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
              <input
                value={addSearch}
                onChange={(e) => setAddSearch(e.target.value)}
                placeholder="Cari nama / NIS siswa..."
                className="clay-input w-full h-10 pl-10 pr-4 rounded-xl text-sm outline-none"
              />
            </div>

            <div className="mt-3 max-h-[45vh] overflow-y-auto rounded-xl border border-border/60 divide-y divide-border/50">
              {addLoading && (
                <div className="py-8 text-center text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin inline-block mr-2" />
                  Memuat data siswa...
                </div>
              )}

              {!addLoading && addCandidates.map((student) => {
                const already = existingStudentIds.has(student.id);
                const isSelected = selectedIds.includes(student.id);
                return (
                  <button
                    key={student.id}
                    type="button"
                    disabled={already}
                    onClick={() =>
                      setSelectedIds((prev) =>
                        prev.includes(student.id)
                          ? prev.filter((id) => id !== student.id)
                          : [...prev, student.id]
                      )
                    }
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-left transition-colors ${
                      already
                        ? "opacity-50 cursor-not-allowed"
                        : "hover:bg-muted/60 cursor-pointer"
                    }`}
                  >
                    <span className={`w-5 h-5 rounded-md border-2 flex items-center justify-center flex-shrink-0 ${
                      already
                        ? "bg-muted border-border"
                        : isSelected
                          ? "bg-primary border-primary text-primary-foreground"
                          : "border-border"
                    }`}>
                      {(isSelected || already) && <CheckCircle className="h-3.5 w-3.5" />}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-medium text-foreground truncate">{student.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {student.nis}{student.className ? ` · ${student.className}` : ""}
                      </span>
                    </span>
                    {already && (
                      <span className="text-[10px] font-bold text-muted-foreground whitespace-nowrap">Sudah ditambahkan</span>
                    )}
                  </button>
                );
              })}

              {!addLoading && addCandidates.length === 0 && (
                <div className="py-8 text-center text-sm text-muted-foreground">
                  Tidak ada siswa yang cocok.
                </div>
              )}
            </div>

            <div className="mt-4 flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">{selectedIds.length} siswa dipilih</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setAddOpen(false)}
                  className="px-4 py-2 rounded-xl text-sm font-bold text-muted-foreground hover:bg-muted cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={submitAdd}
                  disabled={addSaving || selectedIds.length === 0}
                  className="clay-button px-4 py-2 text-white text-sm font-bold rounded-xl cursor-pointer flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {addSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
                  Tambah Terpilih
                </button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Remove confirm */}
      <Dialog open={!!removeTarget} onOpenChange={(open) => { if (!open) setRemoveTarget(null); }}>
        <DialogContent className="sm:max-w-[400px] clay-card border-0 p-0">
          <div className="p-6">
            <DialogHeader>
              <DialogTitle className="font-heading text-lg font-bold">Keluarkan dari Bimbingan?</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground mt-2">
              <span className="font-bold text-foreground">{removeTarget?.name}</span> ({removeTarget?.nis}) akan dikeluarkan dari daftar siswa bimbingan PKL Anda. Riwayat presensi PKL yang sudah tercatat tidak dihapus.
            </p>
            <div className="flex gap-2 justify-end mt-5">
              <button
                type="button"
                onClick={() => setRemoveTarget(null)}
                className="px-4 py-2 rounded-xl text-sm font-bold text-muted-foreground hover:bg-muted cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={submitRemove}
                disabled={removing}
                className="px-4 py-2 rounded-xl bg-destructive text-white text-sm font-bold cursor-pointer flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {removing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                Keluarkan
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
