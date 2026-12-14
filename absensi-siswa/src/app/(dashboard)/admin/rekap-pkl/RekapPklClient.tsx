"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import {
  ArrowLeft,
  Briefcase,
  Download,
  FileBarChart,
  Loader2,
  MapPin,
  Search,
  X,
} from "lucide-react";
import { formatDateLocal, formatTime } from "@/lib/helpers";
import { toast } from "sonner";
import * as XLSX from "xlsx";
import DashboardNavigationLink from "@/components/DashboardNavigationLink";
import { SkeletonTable } from "@/components/skeleton";
import dynamic from "next/dynamic";

const Dialog = dynamic(() => import("@/components/ui/dialog").then((m) => m.Dialog), { ssr: false });
const DialogContent = dynamic(() => import("@/components/ui/dialog").then((m) => m.DialogContent), { ssr: false });
const DialogHeader = dynamic(() => import("@/components/ui/dialog").then((m) => m.DialogHeader), { ssr: false });
const DialogTitle = dynamic(() => import("@/components/ui/dialog").then((m) => m.DialogTitle), { ssr: false });

interface PklStudentJoin {
  student_id: string;
  created_at: string | null;
  workplace: string;
  students: {
    id: string;
    nis: string;
    name: string;
    class_id: string | null;
    classes: unknown;
  } | null;
}

interface PklStudentGroup {
  student: PklStudentJoin["students"];
  workplaces: Set<string>;
  firstAssignedAt: string | null;
}

interface ClassOption {
  id: string;
  name: string;
}

interface PklAttendanceRow {
  student_id: string;
  date: string;
  masuk_status: string | null;
  pulang_status: string | null;
  masuk_time: string | null;
  pulang_time: string | null;
  location_lat: number | null;
  location_lng: number | null;
  log: unknown;
}

interface DailyAttendanceRecord {
  student_id: string;
  masuk_status: string;
}

interface RecapRow {
  studentId: string;
  nis: string;
  name: string;
  classId: string;
  className: string;
  workplaces: string[];
  hadir: number;
  terlambat: number;
  sakit: number;
  izin: number;
  libur: number;
  alpa: number;
  total: number;
  percentage: number;
}

const STATUS_META = [
  { key: "hadir", label: "Hadir", color: "bg-success/10 text-success border-success/20" },
  { key: "terlambat", label: "Terlambat", color: "bg-warning/10 text-warning border-warning/20" },
  { key: "sakit", label: "Sakit", color: "bg-blue-100 text-blue-600 border-blue-200" },
  { key: "izin", label: "Izin", color: "bg-purple-100 text-purple-600 border-purple-200" },
  { key: "libur", label: "Libur", color: "bg-muted text-muted-foreground border-border" },
  { key: "alpa", label: "Alpa", color: "bg-destructive/10 text-destructive border-destructive/20" },
] as const;

function statusLabel(status: string | null): string {
  if (!status) return "-";
  return STATUS_META.find((s) => s.key === status)?.label || status;
}

function getAttendanceReason(log: unknown): string {
  if (!Array.isArray(log)) return "-";
  const reasons = log.flatMap((entry) => {
    if (
      entry &&
      typeof entry === "object" &&
      "reason" in entry &&
      typeof entry.reason === "string" &&
      entry.reason.trim()
    ) {
      return [entry.reason.trim()];
    }
    return [];
  });
  return reasons.join("; ") || "-";
}

/* Hari yang sudah selesai (kemarin) — hari ini belum dihitung alpa. */
function getCompletedEndDate(endDate: string): string {
  const today = formatDateLocal();
  if (endDate < today) return endDate;
  const yesterday = new Date(`${today}T00:00:00`);
  yesterday.setDate(yesterday.getDate() - 1);
  return formatDateLocal(yesterday);
}

/* Hitung hari tanpa catatan presensi sama sekali (dianggap alpa). */
function countMissingDays(startDate: string, endDate: string, recordedDates: Set<string>): number {
  if (startDate > endDate) return 0;
  let count = 0;
  const current = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  while (current <= end) {
    const dateStr = formatDateLocal(current);
    if (!recordedDates.has(dateStr)) count++;
    current.setDate(current.getDate() + 1);
  }
  return count;
}

function resolveClassName(classes: unknown): string {
  if (Array.isArray(classes) && classes.length > 0) {
    return (classes[0] as { name?: string })?.name || "";
  }
  if (classes && typeof classes === "object" && "name" in (classes as Record<string, unknown>)) {
    return (classes as { name?: string }).name || "";
  }
  return "";
}

export default function RekapPklPage() {
  const supabase = createClient();
  const { userId } = useAuth();

  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<RecapRow[]>([]);
  const [records, setRecords] = useState<PklAttendanceRow[]>([]);
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [selectedClass, setSelectedClass] = useState("all");

  const [startDate, setStartDate] = useState(() => {
    const now = new Date();
    return formatDateLocal(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [endDate, setEndDate] = useState(() => formatDateLocal());
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [detailStudentId, setDetailStudentId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const fetchData = useCallback(async () => {
    if (!userId) return;
    setLoading(true);

    const [classesResult, pklResult] = await Promise.all([
      supabase.from("classes").select("id, name").order("name"),
      supabase
        .from("pkl_students")
        .select("student_id, created_at, workplace, students!inner(id, nis, name, class_id, classes(name))"),
    ]);

    const { data: classesData, error: classesError } = classesResult;
    if (classesError) {
      console.error("Fetch classes error:", classesError);
      toast.error("Gagal memuat daftar kelas.");
    } else {
      setClasses(classesData || []);
    }

    const { data: pklData, error: pklError } = pklResult;

    if (pklError) {
      console.error("Fetch PKL students error:", pklError);
      toast.error("Gagal memuat siswa bimbingan PKL.");
      setRows([]);
      setRecords([]);
      setLoading(false);
      return;
    }

    const pklStudents = (pklData || []) as PklStudentJoin[];

    const groupedStudents = new Map<string, PklStudentGroup>();
    pklStudents.forEach((assignment) => {
      if (!assignment.students) return;
      const current = groupedStudents.get(assignment.student_id);
      if (current) {
        current.workplaces.add(assignment.workplace || "Belum ditentukan");
        if (assignment.created_at && (!current.firstAssignedAt || assignment.created_at < current.firstAssignedAt)) {
          current.firstAssignedAt = assignment.created_at;
        }
      } else {
        groupedStudents.set(assignment.student_id, {
          student: assignment.students,
          workplaces: new Set([assignment.workplace || "Belum ditentukan"]),
          firstAssignedAt: assignment.created_at,
        });
      }
    });

    const studentIds = Array.from(groupedStudents.keys());
    if (studentIds.length === 0) {
      setRows([]);
      setRecords([]);
      setLoading(false);
      return;
    }

    const { data: attData, error: attError } = await supabase
      .from("pkl_attendance")
      .select("student_id, date, masuk_status, pulang_status, masuk_time, pulang_time, location_lat, location_lng, log")
      .gte("date", startDate)
      .lte("date", endDate)
      .in("student_id", studentIds)
      .order("date", { ascending: false });

    if (attError) {
      console.error("Fetch PKL attendance error:", attError);
      toast.error("Gagal memuat presensi PKL.");
      setRows([]);
      setRecords([]);
      setLoading(false);
      return;
    }

    const attRows = (attData || []) as PklAttendanceRow[];
    setRecords(attRows);

    const recap = Array.from(groupedStudents, ([studentId, group]) => {
      const studentRecords = attRows.filter((a) => a.student_id === studentId);
      const counts = { hadir: 0, terlambat: 0, sakit: 0, izin: 0, libur: 0, alpa: 0 };
      studentRecords.forEach((a) => {
        if (a.masuk_status && a.masuk_status in counts) {
          counts[a.masuk_status as keyof typeof counts]++;
        }
      });

      // Hitung alpa otomatis: hari tanpa catatan presensi (termasuk Sabtu/Minggu
      // yang tidak ditandai "Libur") sejak siswa ditambahkan s.d. kemarin.
      const joinedDate = group.firstAssignedAt ? formatDateLocal(new Date(group.firstAssignedAt)) : startDate;
      const alpaStart = joinedDate > startDate ? joinedDate : startDate;
      const alpaEnd = getCompletedEndDate(endDate);
      const recordedDates = new Set(
        studentRecords.filter((a) => a.masuk_status).map((a) => a.date)
      );
      counts.alpa += countMissingDays(alpaStart, alpaEnd, recordedDates);

      // Libur tidak dihitung sebagai hari kerja, sehingga tidak menurunkan % kehadiran.
      const total = counts.hadir + counts.terlambat + counts.sakit + counts.izin + counts.alpa;
      const percentage = total > 0 ? Math.round(((counts.hadir + counts.terlambat) / total) * 100) : 0;

      return {
        studentId,
        nis: group.student?.nis || "-",
        name: group.student?.name || "-",
        classId: group.student?.class_id || "",
        className: resolveClassName(group.student?.classes),
        workplaces: Array.from(group.workplaces).sort((a, b) => a.localeCompare(b, "id")),
        ...counts,
        total,
        percentage,
      };
    });

    recap.sort((a, b) => a.name.localeCompare(b.name, "id"));
    setRows(recap);
    setLoading(false);
  }, [supabase, userId, startDate, endDate]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- refetch when date range / user changes
    fetchData();
  }, [fetchData]);

  const filteredRows = useMemo(() => {
    const tokens = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((r) => {
      if (selectedClass !== "all" && r.classId !== selectedClass) return false;
      if (statusFilter !== "all" && (r[statusFilter as keyof RecapRow] as number) === 0) return false;
      if (!tokens.length) return true;
      const hay = `${r.name} ${r.nis} ${r.workplaces.join(" ")}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [rows, search, selectedClass, statusFilter]);

  const totals = useMemo(() => {
    return filteredRows.reduce(
      (acc, r) => {
        acc.hadir += r.hadir;
        acc.terlambat += r.terlambat;
        acc.sakit += r.sakit;
        acc.izin += r.izin;
        acc.libur += r.libur;
        acc.alpa += r.alpa;
        return acc;
      },
      { hadir: 0, terlambat: 0, sakit: 0, izin: 0, libur: 0, alpa: 0 }
    );
  }, [filteredRows]);

  const detailStudent = useMemo(
    () => rows.find((r) => r.studentId === detailStudentId) || null,
    [rows, detailStudentId]
  );

  const detailRecords = useMemo(() => {
    if (!detailStudentId) return [];
    return records.filter((r) => r.student_id === detailStudentId);
  }, [records, detailStudentId]);

  async function exportExcel() {
    setExporting(true);
    try {
      const dailyAttendance: DailyAttendanceRecord[] = [];
      const pageSize = 1000;
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await supabase
          .from("attendance")
          .select("student_id, masuk_status")
          .gte("date", startDate)
          .lte("date", endDate)
          .in("student_id", filteredRows.map((row) => row.studentId))
          .order("date", { ascending: true })
          .order("student_id", { ascending: true })
          .range(offset, offset + pageSize - 1);

        if (error) throw error;
        dailyAttendance.push(...(data || []));
        if (!data || data.length < pageSize) break;
      }

      const dailyAttendanceCounts = new Map<string, number>();
      dailyAttendance.forEach((record: DailyAttendanceRecord) => {
        if (record.masuk_status !== "hadir" && record.masuk_status !== "terlambat") return;
        dailyAttendanceCounts.set(
          record.student_id,
          (dailyAttendanceCounts.get(record.student_id) || 0) + 1
        );
      });

      const data = filteredRows.map((r) => ({
        NIS: r.nis,
        Nama: r.name,
        Kelas: r.className,
        "Keterangan Tempat PKL": r.workplaces.join(", "),
        "Total Kehadiran Harian": dailyAttendanceCounts.get(r.studentId) || 0,
        "Total Kehadiran PKL": r.hadir + r.terlambat,
        "Hadir PKL": r.hadir,
        "Terlambat PKL": r.terlambat,
        "Sakit PKL": r.sakit,
        "Izin PKL": r.izin,
        "Libur PKL": r.libur,
        "Alpa PKL": r.alpa,
        "Kehadiran PKL (%)": r.percentage,
      }));

      const worksheet = XLSX.utils.json_to_sheet(data);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Rekap PKL");
      XLSX.writeFile(workbook, `rekap-pkl-${startDate}-${endDate}.xlsx`);
      toast.success("Rekap PKL berhasil diexport.");
    } catch (error) {
      console.error("Export PKL error:", error);
      toast.error("Gagal mengexport rekap PKL.");
    }
    setExporting(false);
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-primary/10 rounded-2xl">
            <FileBarChart className="h-6 w-6 text-primary" />
          </div>
          <div>
            <h1 className="font-heading text-2xl font-bold text-foreground">Rekap Presensi PKL</h1>
            <p className="text-sm text-muted-foreground">
              {rows.length} siswa PKL · {startDate} s.d. {endDate}
            </p>
          </div>
        </div>
        <DashboardNavigationLink
          href="/admin/students"
          className="px-4 py-2.5 rounded-xl bg-muted text-muted-foreground text-sm font-bold cursor-pointer flex items-center gap-2 hover:bg-muted/70"
        >
          <ArrowLeft className="h-4 w-4" />
          Kembali ke Data Siswa
        </DashboardNavigationLink>
      </div>

      {/* Filters */}
      <div className="clay-card p-5 space-y-4">
        <div className="flex flex-col sm:flex-row flex-wrap gap-3 sm:items-end">
          <div className="space-y-2">
            <label className="text-sm font-bold text-foreground">Tanggal Mulai</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="clay-input h-11 px-4 rounded-xl w-full sm:w-44 outline-none"
            />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-bold text-foreground">Tanggal Akhir</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="clay-input h-11 px-4 rounded-xl w-full sm:w-44 outline-none"
            />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-bold text-foreground">Kelas</label>
            <select
              value={selectedClass}
              onChange={(e) => setSelectedClass(e.target.value)}
              className="clay-input h-11 px-4 rounded-xl w-full sm:w-44 outline-none cursor-pointer"
            >
              <option value="all">Semua Kelas</option>
              {classes.map((classOption) => (
                <option key={classOption.id} value={classOption.id}>{classOption.name}</option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <label className="text-sm font-bold text-foreground">Status</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="clay-input h-11 px-4 rounded-xl w-full sm:w-40 outline-none cursor-pointer"
            >
              <option value="all">Semua Status</option>
              {STATUS_META.map((s) => (
                <option key={s.key} value={s.key}>{s.label}</option>
              ))}
            </select>
          </div>
          <div className="space-y-2 flex-1 min-w-[180px]">
            <label className="text-sm font-bold text-foreground">Cari Siswa</label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama / NIS siswa..."
                className="clay-input w-full h-11 pl-10 pr-9 rounded-xl text-sm outline-none"
              />
              {search !== "" && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Hapus pencarian"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={exportExcel}
            disabled={exporting || filteredRows.length === 0}
            className="clay-button px-4 h-11 text-white text-sm font-bold rounded-xl cursor-pointer flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Export Excel
          </button>
        </div>

        {/* Summary */}
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
          {STATUS_META.map((item) => (
            <div key={item.key} className={`clay-card p-4 text-center border-2 ${item.color}`}>
              <p className="text-2xl font-bold">{totals[item.key]}</p>
              <p className="text-xs font-semibold mt-1">{item.label}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="clay-card overflow-hidden">
        <div className="px-6 py-4 border-b border-border/50 flex items-center gap-2">
          <Briefcase className="h-5 w-5 text-primary" />
          <h2 className="font-heading font-bold text-foreground">Rekap per Siswa PKL</h2>
        </div>

        {loading ? (
          <div className="p-5">
            <SkeletonTable rows={8} cols={11} />
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
            <table className="w-full">
              <thead className="sticky top-0 bg-white z-10">
                <tr className="border-b border-border/50">
                  <th className="px-4 py-3 text-center text-xs font-bold text-muted-foreground uppercase whitespace-nowrap">NIS</th>
                  <th className="px-4 py-3 text-left text-xs font-bold text-muted-foreground uppercase">Nama</th>
                  <th className="px-4 py-3 text-left text-xs font-bold text-muted-foreground uppercase whitespace-nowrap">Kelas</th>
                  <th className="px-4 py-3 text-left text-xs font-bold text-muted-foreground uppercase">Keterangan Tempat PKL</th>
                  {STATUS_META.map((s) => (
                    <th key={s.key} className="px-3 py-3 text-center text-xs font-bold text-muted-foreground uppercase whitespace-nowrap">{s.label}</th>
                  ))}
                  <th className="px-3 py-3 text-center text-xs font-bold text-muted-foreground uppercase whitespace-nowrap">%</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((row) => (
                  <tr
                    key={row.studentId}
                    onClick={() => setDetailStudentId(row.studentId)}
                    className="border-b border-border/50 last:border-0 hover:bg-muted/30 transition-colors duration-150 cursor-pointer"
                  >
                    <td className="px-4 py-3 font-mono text-sm whitespace-nowrap">{row.nis}</td>
                    <td className="px-4 py-3 font-medium">{row.name}</td>
                    <td className="px-4 py-3 text-sm text-muted-foreground whitespace-nowrap">{row.className || "-"}</td>
                    <td className="px-4 py-3 text-sm text-muted-foreground">{row.workplaces.join(", ")}</td>
                    <td className="px-3 py-3 text-center text-sm">{row.hadir}</td>
                    <td className="px-3 py-3 text-center text-sm">{row.terlambat}</td>
                    <td className="px-3 py-3 text-center text-sm">{row.sakit}</td>
                    <td className="px-3 py-3 text-center text-sm">{row.izin}</td>
                    <td className="px-3 py-3 text-center text-sm">{row.libur}</td>
                    <td className="px-3 py-3 text-center text-sm">{row.alpa}</td>
                    <td className="px-3 py-3 text-center">
                      <span className={`clay-badge px-2 py-0.5 text-xs font-bold ${
                        row.total === 0
                          ? "bg-muted text-muted-foreground"
                          : row.percentage >= 80
                            ? "bg-success/10 text-success"
                            : row.percentage >= 50
                              ? "bg-warning/10 text-warning"
                              : "bg-destructive/10 text-destructive"
                      }`}>
                        {row.total === 0 ? "-" : `${row.percentage}%`}
                      </span>
                    </td>
                  </tr>
                ))}

                {filteredRows.length === 0 && (
                  <tr>
                    <td colSpan={11} className="text-center py-10 text-muted-foreground">
                      {rows.length === 0
                        ? "Belum ada siswa yang terdaftar PKL."
                        : "Tidak ada data yang cocok dengan filter."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Detail dialog */}
      <Dialog
        open={!!detailStudentId}
        onOpenChange={(open) => { if (!open) setDetailStudentId(null); }}
      >
        <DialogContent className="sm:max-w-[640px] clay-card border-0 p-0">
          <div className="p-5">
            <DialogHeader>
              <DialogTitle className="font-heading text-lg font-bold">Detail Presensi PKL</DialogTitle>
            </DialogHeader>
            {detailStudent && (
              <p className="text-sm text-muted-foreground mt-1">
                <span className="font-bold text-foreground">{detailStudent.name}</span> · {detailStudent.nis}
                {detailStudent.className ? ` · ${detailStudent.className}` : ""}
                {detailStudent.workplaces.length > 0 ? ` · ${detailStudent.workplaces.join(", ")}` : ""}
              </p>
            )}

            <div className="mt-4 max-h-[55vh] overflow-y-auto rounded-xl border border-border/60">
              <table className="w-full">
                <thead className="sticky top-0 bg-white">
                  <tr className="border-b border-border/50">
                    <th className="px-3 py-2 text-left text-[11px] font-bold text-muted-foreground uppercase">Tanggal</th>
                    <th className="px-3 py-2 text-center text-[11px] font-bold text-muted-foreground uppercase">Status</th>
                    <th className="px-3 py-2 text-left text-[11px] font-bold text-muted-foreground uppercase">Keterangan</th>
                    <th className="px-3 py-2 text-center text-[11px] font-bold text-muted-foreground uppercase">Masuk</th>
                    <th className="px-3 py-2 text-center text-[11px] font-bold text-muted-foreground uppercase">Pulang</th>
                    <th className="px-3 py-2 text-center text-[11px] font-bold text-muted-foreground uppercase">Lokasi</th>
                  </tr>
                </thead>
                <tbody>
                  {detailRecords.map((record) => (
                    <tr key={`${record.student_id}-${record.date}`} className="border-b border-border/50 last:border-0">
                      <td className="px-3 py-2 text-sm whitespace-nowrap">{record.date}</td>
                      <td className="px-3 py-2 text-center text-sm whitespace-nowrap">
                        {statusLabel(record.masuk_status)}
                      </td>
                      <td className="px-3 py-2 text-sm text-muted-foreground">
                        {getAttendanceReason(record.log)}
                      </td>
                      <td className="px-3 py-2 text-center text-sm whitespace-nowrap">
                        {record.masuk_time ? formatTime(record.masuk_time) : "-"}
                      </td>
                      <td className="px-3 py-2 text-center text-sm whitespace-nowrap">
                        {record.pulang_time ? formatTime(record.pulang_time) : "-"}
                      </td>
                      <td className="px-3 py-2 text-center whitespace-nowrap">
                        {record.location_lat !== null && record.location_lng !== null ? (
                          <a
                            href={`https://www.google.com/maps?q=${record.location_lat},${record.location_lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline"
                          >
                            <MapPin className="h-3.5 w-3.5" /> Lihat
                          </a>
                        ) : (
                          <span className="text-xs text-muted-foreground">-</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {detailRecords.length === 0 && (
                    <tr>
                      <td colSpan={6} className="text-center py-8 text-sm text-muted-foreground">
                        Belum ada presensi pada rentang tanggal ini.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end mt-4">
              <button
                type="button"
                onClick={() => setDetailStudentId(null)}
                className="px-4 py-2 rounded-xl bg-muted text-foreground text-sm font-bold cursor-pointer hover:bg-muted/70"
              >
                Tutup
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
