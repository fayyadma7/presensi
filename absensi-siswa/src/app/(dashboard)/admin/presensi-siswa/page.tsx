"use client";

import { useEffect, useState, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { formatDateLocal, formatDate, getSchoolDaysInRange } from "@/lib/helpers";
import { fetchHolidays } from "@/lib/holidays";
import { ArrowLeft, Download, Filter, FileBarChart, CalendarDays, ChevronDown, BarChart3, Calendar as CalendarIcon, X, Loader2, ArrowUpDown } from "lucide-react";
import { Skeleton, SkeletonCard, SkeletonTable } from "@/components/skeleton";
import { toast } from "sonner";
import * as XLSX from "xlsx";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useNavigationTransition } from "@/contexts/NavigationContext";

const Select = dynamic(() => import("@/components/ui/select").then((m) => m.Select), { ssr: false });
const SelectContent = dynamic(() => import("@/components/ui/select").then((m) => m.SelectContent), { ssr: false });
const SelectItem = dynamic(() => import("@/components/ui/select").then((m) => m.SelectItem), { ssr: false });
const SelectTrigger = dynamic(() => import("@/components/ui/select").then((m) => m.SelectTrigger), { ssr: false });
const SelectValue = dynamic(() => import("@/components/ui/select").then((m) => m.SelectValue), { ssr: false });

interface RecapData {
  student_id: string;
  nis: string;
  name: string;
  className: string;
  hadir: number;
  terlambat: number;
  sakit: number;
  izin: number;
  dispen: number;
  alpa: number;
  hasRecord: boolean;
}

type StudentAttendanceRecord = {
  student_id: string;
  date: string;
  masuk_status: string | null;
};

type AttendanceRecapRecord = StudentAttendanceRecord & {
  late_status: string | null;
};

type AttendanceDetailRecord = AttendanceRecapRecord & {
  notes: string | null;
};

const ATTENDANCE_PAGE_SIZE = 1000;

async function fetchAllPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<T[]> {
  const rows: T[] = [];

  for (let from = 0; ; from += ATTENDANCE_PAGE_SIZE) {
    const { data, error } = await fetchPage(from, from + ATTENDANCE_PAGE_SIZE - 1);
    if (error) throw error;

    const page = data || [];
    rows.push(...page);
    if (page.length < ATTENDANCE_PAGE_SIZE) return rows;
  }
}

function getCompletedSchoolDays(startDate: string, endDate: string, holidays: string[]) {
  const today = formatDateLocal();
  const yesterday = new Date(`${today}T00:00:00`);
  yesterday.setDate(yesterday.getDate() - 1);
  const completedEndDate = endDate < today ? endDate : formatDateLocal(yesterday);

  return startDate > completedEndDate
    ? []
    : getSchoolDaysInRange(startDate, completedEndDate, holidays);
}

function getStudentAlpaCount(
  records: StudentAttendanceRecord[],
  startDate: string,
  endDate: string,
  holidays: string[]
) {
  const recordedDays = new Set(records.map((record) => record.date));
  const missingDays = getCompletedSchoolDays(startDate, endDate, holidays)
    .filter((date) => !recordedDays.has(date)).length;
  const explicitAlpa = records.filter((record) => record.masuk_status === "alpa").length;

  return missingDays + explicitAlpa;
}

const DAILY_LOG_ACTIONS = new Set(["hadir", "terlambat", "sakit", "izin", "dispen", "alpa"]);

function formatLogTime(value: unknown) {
  if (typeof value !== "string") return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
}

function formatDailyAttendanceLog(log: unknown) {
  if (!Array.isArray(log)) return "-";
  const entries = log.filter((entry) => DAILY_LOG_ACTIONS.has(entry?.action));
  if (entries.length === 0) return "-";

  return entries.map((entry) => {
    const action = String(entry.action).charAt(0).toUpperCase() + String(entry.action).slice(1);
    const actor = entry.source === "Mandiri"
      ? "Siswa"
      : entry.source === "Wali Kelas"
        ? `Guru${entry.by ? ` (${entry.by})` : ""}`
        : entry.source === "Scan Barcode"
          ? "Guru (scan barcode)"
          : entry.source || "-";
    const time = formatLogTime(entry.time);
    return `${time ? `${time} — ` : ""}${action} oleh ${actor}`;
  }).join("\n");
}

function formatSubjectAttendanceLog(log: unknown) {
  if (!Array.isArray(log) || log.length === 0) return "-";
  return log.map((entry) => {
    const status = String(entry?.status || "-");
    const label = status.charAt(0).toUpperCase() + status.slice(1);
    const teacher = entry?.teacher_name || "Guru";
    const time = formatLogTime(entry?.time);
    return `${time ? `${time} — ` : ""}${label} oleh ${teacher}`;
  }).join("\n");
}

function PresensiSiswaSkeleton() {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Skeleton className="h-12 w-12 rounded-2xl" />
        <div>
          <Skeleton className="h-8 w-56 mb-1" />
          <Skeleton className="h-4 w-40" />
        </div>
      </div>
      <div className="clay-card p-4">
        <Skeleton className="h-4 w-16 mb-3" />
        <div className="flex flex-col sm:flex-row gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="space-y-2 flex-1">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-10 w-full rounded-xl" />
            </div>
          ))}
        </div>
      </div>
      <SkeletonTable rows={8} cols={9} />
    </div>
  );
}

export default function AdminPresensiSiswaPage() {
  const supabase = createClient();
  const { userId } = useAuth();
  const router = useRouter();
  const { beginNavigation } = useNavigationTransition();
  const [loading, setLoading] = useState(true);
  const [classes, setClasses] = useState<{ id: string; name: string }[]>([]);
  const [selectedClass, setSelectedClass] = useState("all");
  const [startDate, setStartDate] = useState(() =>
    formatDateLocal(new Date(new Date().getFullYear(), new Date().getMonth(), 1))
  );
  const [endDate, setEndDate] = useState(() => formatDateLocal());
  const [recapData, setRecapData] = useState<RecapData[]>([]);
  const [exporting, setExporting] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showMonthForm, setShowMonthForm] = useState(false);
  const [holidays, setHolidays] = useState<string[]>([]);
  const [sortField, setSortField] = useState<"nis" | "name" | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [statusFilter, setStatusFilter] = useState<"all" | "hadir" | "terlambat" | "sakit" | "izin" | "dispen" | "alpa" | "belum_hadir">("all");
  const [monthFrom, setMonthFrom] = useState(new Date().getMonth());
  const [yearFrom, setYearFrom] = useState(new Date().getFullYear());
  const [monthTo, setMonthTo] = useState(new Date().getMonth());
  const [yearTo, setYearTo] = useState(new Date().getFullYear());

  const MONTHS = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember",
  ];

  const selectedClassName =
    selectedClass === "all"
      ? "Semua Kelas"
      : classes.find((c) => c.id === selectedClass)?.name || "Semua Kelas";

  function handleSort(field: "nis" | "name") {
    if (sortField === field) {
      if (sortDir === "asc") setSortDir("desc");
      else {
        setSortField(null);
        setSortDir("asc");
      }
    } else {
      setSortField(field);
      setSortDir("asc");
    }
  }

  const sortedRecapData = [...recapData].sort((a, b) => {
    if (!sortField) return 0;
    const aVal = a[sortField] || "";
    const bVal = b[sortField] || "";
    if (aVal < bVal) return sortDir === "asc" ? -1 : 1;
    if (aVal > bVal) return sortDir === "asc" ? 1 : -1;
    return 0;
  });

  const filteredRecapData = sortedRecapData.filter((r) => {
    switch (statusFilter) {
      case "hadir": return r.hadir > 0 && r.terlambat === 0;
      case "terlambat": return r.terlambat > 0;
      case "sakit": return r.sakit > 0;
      case "izin": return r.izin > 0;
      case "dispen": return r.dispen > 0;
      case "alpa": return r.alpa > 0;
      case "belum_hadir": return !r.hasRecord;
      default: return true;
    }
  });

  async function initPage() {
    const { data } = await supabase.from("classes").select("id, name").order("name");
    setClasses(data || []);
    const holidayDates = await fetchHolidays(new Date().getFullYear());
    setHolidays(holidayDates);
    setLoading(false);
  }

  async function fetchRecap() {
    setLoading(true);
    try {
      let query = supabase
        .from("students")
        .select("id, nis, name, class_id, classes!inner(name)")
        .eq("status", "active");

      if (selectedClass !== "all") {
        query = query.eq("class_id", selectedClass);
      }

      const { data: studentsData, error: studentsError } = await query.order("nis");
      if (studentsError) throw studentsError;

      if (!studentsData || studentsData.length === 0) {
        setRecapData([]);
        return;
      }

      const studentIds = studentsData.map((s: { id: string }) => s.id);
      const attData = await fetchAllPages<AttendanceRecapRecord>((from, to) => supabase
        .from("attendance")
        .select("student_id, date, masuk_status, late_status")
        .gte("date", startDate)
        .lte("date", endDate)
        .in("student_id", studentIds)
        .order("date", { ascending: true })
        .order("student_id", { ascending: true })
        .range(from, to));

      const countMap: Record<string, Record<string, number>> = {};
      attData.forEach((a: { student_id: string; masuk_status: string | null; late_status: string | null }) => {
        if (!countMap[a.student_id]) {
          countMap[a.student_id] = { hadir: 0, terlambat: 0, sakit: 0, izin: 0, dispen: 0, alpa: 0 };
        }
        if (a.masuk_status === 'hadir') {
          countMap[a.student_id].hadir++;
          if (a.late_status === 'terlambat') countMap[a.student_id].terlambat++;
        } else if (a.masuk_status === 'sakit') countMap[a.student_id].sakit++;
        else if (a.masuk_status === 'izin') countMap[a.student_id].izin++;
        else if (a.masuk_status === 'dispen') countMap[a.student_id].dispen++;
        else if (a.masuk_status === 'alpa') countMap[a.student_id].alpa++;
      });

      const classIdMap: Record<string, string> = {};
      for (const cls of classes) {
        classIdMap[cls.id] = cls.name;
      }

      const recap: RecapData[] = studentsData.map(
        (s: {
          id: string;
          nis: string;
          name: string;
          class_id?: string;
          classes: unknown;
        }) => {
          const counts = countMap[s.id] || {
            hadir: 0,
            terlambat: 0,
            sakit: 0,
            izin: 0,
            dispen: 0,
            alpa: 0,
          };

          const studentRecords = attData.filter((a: StudentAttendanceRecord) => a.student_id === s.id);
          const calculatedAlpa = getStudentAlpaCount(studentRecords, startDate, endDate, holidays);

          let resolvedClass = "";
          if (Array.isArray(s.classes) && s.classes.length > 0) {
            resolvedClass = (s.classes[0] as { name: string })?.name || "";
          } else if (
            s.classes &&
            typeof s.classes === "object" &&
            "name" in (s.classes as object)
          ) {
            resolvedClass = (s.classes as { name: string }).name || "";
          }
          if (!resolvedClass && s.class_id && classIdMap[s.class_id]) {
            resolvedClass = classIdMap[s.class_id];
          }

          return {
            student_id: s.id,
            nis: s.nis,
            name: s.name,
            className: resolvedClass,
            ...counts,
            alpa: calculatedAlpa,
            hasRecord: attData.some((a: StudentAttendanceRecord) => a.student_id === s.id),
          };
        }
      );

      setRecapData(recap);
    } catch (error) {
      console.error("Gagal memuat rekap presensi:", error);
      setRecapData([]);
      toast.error("Gagal memuat rekap presensi. Coba lagi.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!userId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch initial data on mount
    initPage();
  }, [userId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- refetch when filters change
    if (userId) fetchRecap();
  }, [selectedClass, startDate, endDate, classes, userId]);

  async function exportHarian() {
    setExporting(true);
    setShowExportMenu(false);
    try {
      const today = formatDateLocal();

      let query = supabase.from("students").select("id, nis, name, class_id, classes!inner(name)").eq("status", "active");
      if (selectedClass !== "all") query = query.eq("class_id", selectedClass);
      const { data: studentsData } = await query.order("nis");
      if (!studentsData) { setExporting(false); return; }

      const studentIds = studentsData.map((s: { id: string }) => s.id);
      if (studentIds.length === 0) { setExporting(false); return; }

      const { data: attData } = await supabase
        .from("attendance")
        .select("student_id, masuk_status, late_status, location_lat, location_lng, log")
        .eq("date", today)
        .in("student_id", studentIds);

      const attMap: Record<string, { status: string; lateStatus: string | null; lat: number | null; lng: number | null; log: unknown }> = {};
      attData?.forEach((a: { student_id: string; masuk_status: string | null; late_status: string | null; location_lat: number | null; location_lng: number | null; log: unknown }) => {
        if (a.masuk_status && !attMap[a.student_id]) {
          attMap[a.student_id] = { status: a.masuk_status, lateStatus: a.late_status, lat: a.location_lat, lng: a.location_lng, log: a.log };
        }
      });

      const { data: subjectAttData } = await supabase
        .from("subject_attendances")
        .select("student_id, log")
        .eq("date", today)
        .in("student_id", studentIds);

      const subjectAttMap: Record<string, string> = {};
      subjectAttData?.forEach((sa: { student_id: string; log: unknown }) => {
        subjectAttMap[sa.student_id] = formatSubjectAttendanceLog(sa.log);
      });

      const classIdMap: Record<string, string> = {};
      for (const cls of classes) { classIdMap[cls.id] = cls.name; }

      const rows = studentsData.map((s: { id: string; nis: string; name: string; class_id?: string; classes: unknown }, i: number) => {
        let className = "";
        if (Array.isArray(s.classes) && s.classes.length > 0) {
          className = (s.classes[0] as { name: string })?.name || "";
        } else if (s.classes && typeof s.classes === "object" && "name" in (s.classes as object)) {
          className = (s.classes as { name: string }).name || "";
        }
        if (!className && s.class_id && classIdMap[s.class_id]) className = classIdMap[s.class_id];

        const att = attMap[s.id];
        let statusKehadiran = "Tidak Hadir";
        let lokasi = "-";
        if (att) {
          const statusMap: Record<string, string> = {
            hadir: "Hadir", terlambat: "Terlambat", sakit: "Sakit", izin: "Izin", dispen: "Dispen", alpa: "Alpa",
          };
          statusKehadiran = att.lateStatus === "terlambat" ? "Terlambat" : statusMap[att.status] || att.status;
          if (att.lat && att.lng) lokasi = `https://www.google.com/maps?q=${att.lat},${att.lng}`;
        }
        return {
          No: i + 1,
          NIS: s.nis,
          Nama: s.name,
          Kelas: className,
          "Status Kehadiran": statusKehadiran,
          "Log Presensi Harian": formatDailyAttendanceLog(att?.log),
          "Log Presensi Mapel": subjectAttMap[s.id] || "-",
          "Detail Lokasi Presensi Masuk": lokasi,
        };
      });

      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(rows);
      ws["!cols"] = [{ wch: 5 }, { wch: 12 }, { wch: 22 }, { wch: 14 }, { wch: 18 }, { wch: 42 }, { wch: 42 }, { wch: 50 }];
      const dailyRange = XLSX.utils.decode_range(ws["!ref"] || "A1");
      for (let row = dailyRange.s.r + 1; row <= dailyRange.e.r; row++) {
        for (const col of [5, 6]) {
          const cell = ws[XLSX.utils.encode_cell({ r: row, c: col })];
          if (cell) cell.s = { alignment: { wrapText: true, vertical: "top" } };
        }
      }
      XLSX.utils.book_append_sheet(wb, ws, "Presensi Harian");
      XLSX.writeFile(wb, `presensi-harian-${today}.xlsx`);
      toast.success("File Excel berhasil diunduh!");
    } catch {
      toast.error("Gagal mengekspor file. Coba lagi.");
    } finally {
      setExporting(false);
    }
  }

  async function exportFilter() {
    setExporting(true);
    setShowExportMenu(false);
    try {
      const filteredRecap = recapData.filter((r) => {
        switch (statusFilter) {
          case "hadir": return r.hadir > 0 && r.terlambat === 0;
          case "terlambat": return r.terlambat > 0;
          case "sakit": return r.sakit > 0;
          case "izin": return r.izin > 0;
          case "dispen": return r.dispen > 0;
          case "alpa": return r.alpa > 0;
          case "belum_hadir": return !r.hasRecord;
          default: return true;
        }
      });
      const studentIds = filteredRecap.map((r) => r.student_id);
      if (studentIds.length === 0) { setExporting(false); return; }

      const attDetail = await fetchAllPages<AttendanceDetailRecord>((from, to) => supabase
        .from("attendance")
        .select("student_id, date, masuk_status, late_status, notes")
        .gte("date", startDate)
        .lte("date", endDate)
        .in("student_id", studentIds)
        .order("date", { ascending: true })
        .order("student_id", { ascending: true })
        .range(from, to));

      const countMap: Record<string, Record<string, number>> = {};
      const notesMap: Record<string, string[]> = {};
      const mapelMap: Record<string, string[]> = {};
      
      const schoolDaysArr = getCompletedSchoolDays(startDate, endDate, holidays);
      
      const presentDaysMap: Record<string, Set<string>> = {};
      filteredRecap.forEach(r => { presentDaysMap[r.student_id] = new Set(); });

      attDetail?.forEach((a: { student_id: string; date: string; masuk_status: string | null; late_status: string | null; notes: string | null }) => {
        if (!countMap[a.student_id]) countMap[a.student_id] = { hadir: 0, terlambat: 0, sakit: 0, izin: 0, dispen: 0, alpa: 0 };
        if (!presentDaysMap[a.student_id]) presentDaysMap[a.student_id] = new Set();
        
        const isPresentOrExcused = ["hadir", "sakit", "izin", "dispen"].includes(a.masuk_status || "");
        if (isPresentOrExcused) {
          presentDaysMap[a.student_id].add(a.date);
        }

        if (a.masuk_status === 'hadir') {
          countMap[a.student_id].hadir++;
          if (a.late_status === 'terlambat') countMap[a.student_id].terlambat++;
        } else if (a.masuk_status === 'sakit') countMap[a.student_id].sakit++;
        else if (a.masuk_status === 'izin') countMap[a.student_id].izin++;
        else if (a.masuk_status === 'dispen') countMap[a.student_id].dispen++;
        else if (a.masuk_status === 'alpa') countMap[a.student_id].alpa++;
        
        if (a.masuk_status === "sakit" || a.masuk_status === "izin" || a.masuk_status === "dispen" || a.masuk_status === "alpa") {
          if (!notesMap[a.student_id]) notesMap[a.student_id] = [];
          const label = a.masuk_status === "sakit" ? "Sakit" : a.masuk_status === "izin" ? "Izin" : a.masuk_status === "dispen" ? "Dispen" : "Alpa";
          const text = a.notes ? `${formatDate(a.date)}: ${label} - ${a.notes}` : `${formatDate(a.date)}: ${label}`;
          notesMap[a.student_id].push(text);
        }
      });

      // Add "Alpa (Tanpa Keterangan)" for school days where the student was not present
      filteredRecap.forEach(r => {
        const pDays = presentDaysMap[r.student_id];
        schoolDaysArr.forEach(sd => {
          if (!pDays || !pDays.has(sd)) {
            // Did not have hadir/sakit/izin/dispen on this school day
            if (!notesMap[r.student_id]) notesMap[r.student_id] = [];
            const hasExplicitAlpa = notesMap[r.student_id].some(note => note.startsWith(formatDate(sd)) && note.includes("Alpa"));
            if (!hasExplicitAlpa) {
              notesMap[r.student_id].push(`${formatDate(sd)}: Alpa`);
            }
          }
        });
        if (notesMap[r.student_id]) {
          notesMap[r.student_id].sort((a, b) => {
            const dateA = a.split(":")[0].trim();
            const dateB = b.split(":")[0].trim();
            return dateA.localeCompare(dateB);
          });
        }
      });

      // Logika pemanggilan subject_attendances telah dihapus sesuai permintaan

      const rows = filteredRecap.map((r, i) => {
        const counts = countMap[r.student_id] || { hadir: 0, terlambat: 0, sakit: 0, izin: 0, dispen: 0, alpa: 0 };
        const studentRecords = (attDetail || []).filter((a: StudentAttendanceRecord) => a.student_id === r.student_id);
        const computedAlpa = getStudentAlpaCount(studentRecords, startDate, endDate, holidays);
        const keterangan = (notesMap[r.student_id] || []).join("\n") || "-";
        return {
          No: i + 1, NIS: r.nis, Nama: r.name, Kelas: r.className,
          Hadir: counts.hadir, Terlambat: counts.terlambat, Sakit: counts.sakit, Izin: counts.izin,
          Dispen: counts.dispen,
          Alpa: computedAlpa,
          "Keterangan Sakit/Izin/Dispen/Alpa": keterangan,
        };
      });

      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(rows);
      ws["!cols"] = [
        { wch: 5 }, { wch: 12 }, { wch: 22 }, { wch: 14 },
        { wch: 8 }, { wch: 10 }, { wch: 8 }, { wch: 8 }, { wch: 8 }, { wch: 8 },
        { wch: 40 }
      ];
      const range = XLSX.utils.decode_range(ws["!ref"] || "A1");
      for (let r = range.s.r + 1; r <= range.e.r; r++) {
        const cell1 = ws[XLSX.utils.encode_cell({ r, c: 10 })];
        if (cell1) cell1.s = { alignment: { wrapText: true, vertical: "top" } };
      }
      XLSX.utils.book_append_sheet(wb, ws, "Rekap Filter");
      XLSX.writeFile(wb, `rekap-presensi-${startDate}-sd-${endDate}.xlsx`);
      toast.success("File rekap berhasil diunduh!");
    } catch (error) {
      console.error("Gagal mengekspor rekap presensi:", error);
      toast.error("Gagal mengekspor file. Coba lagi.");
    } finally {
      setExporting(false);
    }
  }

  async function exportBulanan() {
    setExporting(true);
    setShowMonthForm(false);
    try {
      const studentIds = recapData.map((r) => r.student_id);
      if (studentIds.length === 0) { setExporting(false); return; }

      const monthRangeStart = formatDateLocal(new Date(yearFrom, monthFrom, 1));
      const monthRangeEnd = formatDateLocal(new Date(yearTo, monthTo + 1, 0));

      // Potong rentang bulanan dengan filter tanggal tabel agar misal
      // filter 27 Juli tidak ikut mengekspor 1-26 Juli.
      const rangeStart = monthRangeStart > startDate ? monthRangeStart : startDate;
      const rangeEnd = monthRangeEnd < endDate ? monthRangeEnd : endDate;

      if (rangeStart > rangeEnd) {
        toast.error("Rentang bulan tidak beririsan dengan filter tanggal.");
        setExporting(false);
        return;
      }

      const attDetail = await fetchAllPages<AttendanceDetailRecord>((from, to) => supabase
        .from("attendance")
        .select("student_id, date, masuk_status, late_status, notes")
        .gte("date", rangeStart)
        .lte("date", rangeEnd)
        .in("student_id", studentIds)
        .order("date", { ascending: true })
        .order("student_id", { ascending: true })
        .range(from, to));

      const monthCounts: Record<string, Record<string, { hadir: number; terlambat: number; sakit: number; izin: number; dispen: number; alpa: number }>> = {};
      const monthNotes: Record<string, Record<string, string[]>> = {};
      const monthPresentDays: Record<string, Record<string, Set<string>>> = {};

      attDetail?.forEach((a: { student_id: string; date: string; masuk_status: string | null; late_status: string | null; notes: string | null }) => {
        // attDetail sudah dipotong ke irisan filter, tapi saring lagi per tanggal
        // agar aman dari month-bucketing yang salah.
        if (a.date < startDate || a.date > endDate) return;
        const [yStr, mStr] = a.date.split("-");
        const mKey = `${Number(yStr)}-${Number(mStr) - 1}`;
        const sId = a.student_id;
        if (!monthCounts[sId]) monthCounts[sId] = {};
        if (!monthCounts[sId][mKey]) monthCounts[sId][mKey] = { hadir: 0, terlambat: 0, sakit: 0, izin: 0, dispen: 0, alpa: 0 };
        
        if (!monthPresentDays[sId]) monthPresentDays[sId] = {};
        if (!monthPresentDays[sId][mKey]) monthPresentDays[sId][mKey] = new Set();
        
        const isPresentOrExcused = ["hadir", "sakit", "izin", "dispen"].includes(a.masuk_status || "");
        if (isPresentOrExcused) {
          monthPresentDays[sId][mKey].add(a.date);
        }

        if (a.masuk_status === 'hadir') {
          monthCounts[sId][mKey].hadir++;
          if (a.late_status === 'terlambat') monthCounts[sId][mKey].terlambat++;
        } else if (a.masuk_status === 'sakit') monthCounts[sId][mKey].sakit++;
        else if (a.masuk_status === 'izin') monthCounts[sId][mKey].izin++;
        else if (a.masuk_status === 'dispen') monthCounts[sId][mKey].dispen++;
        else if (a.masuk_status === 'alpa') monthCounts[sId][mKey].alpa++;
        
        if (a.masuk_status === "sakit" || a.masuk_status === "izin" || a.masuk_status === "dispen" || a.masuk_status === "alpa") {
          if (!monthNotes[sId]) monthNotes[sId] = {};
          if (!monthNotes[sId][mKey]) monthNotes[sId][mKey] = [];
          const label = a.masuk_status === "sakit" ? "Sakit" : a.masuk_status === "izin" ? "Izin" : a.masuk_status === "dispen" ? "Dispen" : "Alpa";
          const text = a.notes ? `${formatDate(a.date)}: ${label} - ${a.notes}` : `${formatDate(a.date)}: ${label}`;
          monthNotes[sId][mKey].push(text);
        }
      });

      // Build month keys in range first so we can iterate over them
      const monthKeys: { key: string; label: string; year: number; month: number }[] = [];
      for (let y = yearFrom; y <= yearTo; y++) {
        const mStart = y === yearFrom ? monthFrom : 0;
        const mEnd = y === yearTo ? monthTo : 11;
        for (let m = mStart; m <= mEnd; m++) {
          monthKeys.push({ key: `${y}-${m}`, label: `${MONTHS[m]} ${y}`, year: y, month: m });
        }
      }

      // Pre-compute school days per month for alpa calculation and auto notes.
      // Dipotong ke filter tanggal agar 1-26 Juli tidak ikut dihitung saat filter 27 Juli.
      const monthSchoolDaysArrMap: Record<string, string[]> = {};
      for (const mk of monthKeys) {
        const mStart = formatDateLocal(new Date(mk.year, mk.month, 1));
        const mEnd = formatDateLocal(new Date(mk.year, mk.month + 1, 0));
        const effStart = mStart > startDate ? mStart : startDate;
        const effEnd = mEnd < endDate ? mEnd : endDate;
        const arr = effStart > effEnd ? [] : getCompletedSchoolDays(effStart, effEnd, holidays);
        monthSchoolDaysArrMap[mk.key] = arr;
      }

      // Add "Alpa" auto notes for missing presence
      recapData.forEach(r => {
        monthKeys.forEach(mk => {
          const pDays = monthPresentDays[r.student_id]?.[mk.key];
          const arr = monthSchoolDaysArrMap[mk.key];
          arr.forEach(sd => {
            if (!pDays || !pDays.has(sd)) {
              if (!monthNotes[r.student_id]) monthNotes[r.student_id] = {};
              if (!monthNotes[r.student_id][mk.key]) monthNotes[r.student_id][mk.key] = [];
              const hasExplicitAlpa = monthNotes[r.student_id][mk.key].some(note => note.startsWith(formatDate(sd)) && note.includes("Alpa"));
              if (!hasExplicitAlpa) {
                monthNotes[r.student_id][mk.key].push(`${formatDate(sd)}: Alpa`);
              }
            }
          });
          if (monthNotes[r.student_id]?.[mk.key]) {
            monthNotes[r.student_id][mk.key].sort((a, b) => {
              const dateA = a.split(":")[0].trim();
              const dateB = b.split(":")[0].trim();
              return dateA.localeCompare(dateB);
            });
          }
        });
      });

      // Logika pemanggilan subject_attendances telah dihapus sesuai permintaan
      
      const wb = XLSX.utils.book_new();

      for (const mk of monthKeys) {
      const rows = recapData.map((r, i) => {
          const counts = monthCounts[r.student_id]?.[mk.key] || { hadir: 0, terlambat: 0, sakit: 0, izin: 0, dispen: 0, alpa: 0 };
          const mStart = formatDateLocal(new Date(mk.year, mk.month, 1));
          const mEnd = formatDateLocal(new Date(mk.year, mk.month + 1, 0));
          const effStart = mStart > startDate ? mStart : startDate;
          const effEnd = mEnd < endDate ? mEnd : endDate;
          const studentRecords = (attDetail || []).filter((a: StudentAttendanceRecord) => (
            a.student_id === r.student_id && a.date >= effStart && a.date <= effEnd
          ));
          const ca = effStart > effEnd ? 0 : getStudentAlpaCount(studentRecords, effStart, effEnd, holidays);
          const notes = (monthNotes[r.student_id]?.[mk.key] || []).join("\n") || "-";
          return {
            No: i + 1, NIS: r.nis, Nama: r.name, Kelas: r.className,
            Hadir: counts.hadir, Terlambat: counts.terlambat, Sakit: counts.sakit, Izin: counts.izin,
            Dispen: counts.dispen,
            Alpa: ca,
            "Keterangan Sakit/Izin/Dispen/Alpa": notes,
          };
        });
        const ws = XLSX.utils.json_to_sheet(rows);
        ws["!cols"] = [
          { wch: 5 }, { wch: 12 }, { wch: 22 }, { wch: 14 },
          { wch: 8 }, { wch: 10 }, { wch: 8 }, { wch: 8 }, { wch: 8 }, { wch: 8 },
          { wch: 40 }
        ];
        const range = XLSX.utils.decode_range(ws["!ref"] || "A1");
        for (let r = range.s.r + 1; r <= range.e.r; r++) {
          const cell1 = ws[XLSX.utils.encode_cell({ r, c: 10 })];
          if (cell1) cell1.s = { alignment: { wrapText: true, vertical: "top" } };
        }
        XLSX.utils.book_append_sheet(wb, ws, mk.label);
      }

      // Rekap Tahunan sheet
      const totalCols = 4 + monthKeys.length * 6;
      const headerRow1: (string | number)[][] = [[]];
      const headerRow2: (string | number)[][] = [[]];
      const merges: XLSX.Range[] = [];

      headerRow1[0] = []; headerRow2[0] = [];
      merges.push({ s: { r: 0, c: 0 }, e: { r: 1, c: 0 } });
      merges.push({ s: { r: 0, c: 1 }, e: { r: 1, c: 1 } });
      merges.push({ s: { r: 0, c: 2 }, e: { r: 1, c: 2 } });
      merges.push({ s: { r: 0, c: 3 }, e: { r: 1, c: 3 } });
      headerRow1[0][0] = "No"; headerRow1[0][1] = "NIS"; headerRow1[0][2] = "Nama"; headerRow1[0][3] = "Kelas";
      headerRow2[0][0] = ""; headerRow2[0][1] = ""; headerRow2[0][2] = ""; headerRow2[0][3] = "";

      monthKeys.forEach((mk, mi) => {
        const colStart = 4 + mi * 6;
        headerRow1[0][colStart] = mk.label;
        merges.push({ s: { r: 0, c: colStart }, e: { r: 0, c: colStart + 5 } });
        headerRow2[0][colStart] = "Hadir";
        headerRow2[0][colStart + 1] = "Terlambat";
        headerRow2[0][colStart + 2] = "Sakit";
        headerRow2[0][colStart + 3] = "Izin";
        headerRow2[0][colStart + 4] = "Dispen";
        headerRow2[0][colStart + 5] = "Alpa";
      });

      const dataRows: (string | number)[][] = recapData.map((r, i) => {
        const row: (string | number)[] = [i + 1, r.nis, r.name, r.className];
        monthKeys.forEach((mk) => {
          const counts = monthCounts[r.student_id]?.[mk.key] || { hadir: 0, terlambat: 0, sakit: 0, izin: 0, dispen: 0, alpa: 0 };
          const mStart = formatDateLocal(new Date(mk.year, mk.month, 1));
          const mEnd = formatDateLocal(new Date(mk.year, mk.month + 1, 0));
          const effStart = mStart > startDate ? mStart : startDate;
          const effEnd = mEnd < endDate ? mEnd : endDate;
          const studentRecords = (attDetail || []).filter((a: StudentAttendanceRecord) => (
            a.student_id === r.student_id && a.date >= effStart && a.date <= effEnd
          ));
          const ca = effStart > effEnd ? 0 : getStudentAlpaCount(studentRecords, effStart, effEnd, holidays);
          row.push(counts.hadir, counts.terlambat, counts.sakit, counts.izin, counts.dispen, ca);
        });
        return row;
      });

      const allRows = [...headerRow1, ...headerRow2, ...dataRows];
      const ws = XLSX.utils.aoa_to_sheet(allRows);
      ws["!merges"] = merges;

      const colWidths: { wch: number }[] = [
        { wch: 5 }, { wch: 12 }, { wch: 22 }, { wch: 14 },
      ];
      monthKeys.forEach(() => {
        colWidths.push({ wch: 8 }, { wch: 10 }, { wch: 8 }, { wch: 8 }, { wch: 8 }, { wch: 8 });
      });
      ws["!cols"] = colWidths;
      XLSX.utils.book_append_sheet(wb, ws, "Rekap Tahunan");

      XLSX.writeFile(wb, `rekap-presensi-${MONTHS[monthFrom]}-${yearFrom}-sd-${MONTHS[monthTo]}-${yearTo}.xlsx`);
      toast.success("File rekap bulanan berhasil diunduh!");
    } catch (error) {
      console.error("Gagal mengekspor rekap presensi bulanan:", error);
      toast.error("Gagal mengekspor file. Coba lagi.");
    } finally {
      setExporting(false);
    }
  }

  function getStatusBadge(status: string, count: number) {
    const colors: Record<string, string> = {
      hadir: "text-success font-bold",
      terlambat: "text-warning font-bold",
      sakit: "text-muted-foreground",
      izin: "text-muted-foreground",
      dispen: "text-info font-bold",
      alpa: "text-destructive font-bold",
    };
    return <span className={colors[status] || ""}>{count}</span>;
  }

  return (
    <>
      <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button
          onClick={() => { beginNavigation("/admin/students"); router.push("/admin/students"); }}
          className="p-2.5 hover:bg-muted rounded-xl transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-5 w-5 text-foreground" />
        </button>
        <div className="p-3 bg-primary/10 rounded-2xl">
          <FileBarChart className="h-6 w-6 text-primary" />
        </div>
        <div>
          <h1 className="font-heading text-2xl font-bold text-foreground">
            Rekap Presensi Siswa
          </h1>
          <p className="text-sm text-muted-foreground">
            Laporan kehadiran seluruh siswa
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="clay-card p-4">
        <div className="flex items-center gap-2 mb-3">
          <Filter className="h-4 w-4 text-primary" />
          <span className="text-sm font-bold text-foreground">Filter</span>
        </div>
        <div className="flex flex-col sm:flex-row gap-4">
          <div className="space-y-2.5 flex-1">
            <label className="text-xs font-bold text-muted-foreground">
              Kelas
            </label>
            <Select
              value={selectedClass}
              onValueChange={(v) => setSelectedClass(String(v || "all"))}
            >
              <SelectTrigger className="cursor-pointer clay-input h-10 px-4 rounded-xl border-0">
                <span>{selectedClassName}</span>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="cursor-pointer">
                  Semua Kelas
                </SelectItem>
                {classes.map((c) => (
                  <SelectItem key={c.id} value={c.id} className="cursor-pointer">
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-3">
            <label className="text-xs font-bold text-muted-foreground block mb-1">
              Dari Tanggal
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="clay-input px-4 py-2 rounded-xl outline-none"
            />
          </div>
          <div className="space-y-3">
            <label className="text-xs font-bold text-muted-foreground block mb-1">
              Sampai Tanggal
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="clay-input px-4 py-2 rounded-xl outline-none"
            />
          </div>
          <div className="space-y-2.5">
            <label className="text-xs font-bold text-muted-foreground">
              Status
            </label>
            <Select
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(String(v || "all") as typeof statusFilter)}
            >
              <SelectTrigger className="cursor-pointer clay-input h-10 px-4 rounded-xl border-0">
                <span>
                  {statusFilter === "all" ? "Semua Status" :
                    statusFilter === "hadir" ? "Hadir" :
                    statusFilter === "terlambat" ? "Terlambat" :
                    statusFilter === "sakit" ? "Sakit" :
                    statusFilter === "izin" ? "Izin" :
                    statusFilter === "dispen" ? "Dispen" :
                    statusFilter === "alpa" ? "Alpa" : "Belum Hadir"}
                </span>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="cursor-pointer">Semua Status</SelectItem>
                <SelectItem value="hadir" className="cursor-pointer">Hadir</SelectItem>
                <SelectItem value="terlambat" className="cursor-pointer">Terlambat</SelectItem>
                <SelectItem value="sakit" className="cursor-pointer">Sakit</SelectItem>
                <SelectItem value="izin" className="cursor-pointer">Izin</SelectItem>
                <SelectItem value="dispen" className="cursor-pointer">Dispen</SelectItem>
                <SelectItem value="alpa" className="cursor-pointer">Alpa</SelectItem>
                <SelectItem value="belum_hadir" className="cursor-pointer">Belum Hadir</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Export Buttons */}
        <div className="mt-4 pt-4 border-t border-border/50 flex flex-wrap items-center gap-2">
          <div className="relative">
            <button
              onClick={() => setShowExportMenu(!showExportMenu)}
              disabled={exporting}
              className="clay-button px-4 py-2.5 text-white font-bold text-sm rounded-xl cursor-pointer flex items-center gap-2 whitespace-nowrap disabled:opacity-50"
            >
              {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              {exporting ? "Mengekspor..." : "Export Excel"}
              <ChevronDown className={`h-3 w-3 transition-transform ${showExportMenu ? "rotate-180" : ""}`} />
            </button>
            {showExportMenu && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowExportMenu(false)} />
                <div className="absolute left-0 top-full mt-1 z-50 bg-white border border-border rounded-xl shadow-lg py-1 min-w-[220px]">
                  <button
                    onClick={exportHarian}
                    disabled={exporting}
                    className="w-full px-4 py-2.5 text-sm text-left hover:bg-muted flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <CalendarDays className="h-4 w-4 text-primary" /> Ekspor Harian
                    <span className="text-xs text-muted-foreground ml-auto">Presensi hari ini</span>
                  </button>
                  <button
                    onClick={exportFilter}
                    disabled={exporting}
                    className="w-full px-4 py-2.5 text-sm text-left hover:bg-muted flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <BarChart3 className="h-4 w-4 text-primary" /> Ekspor Hasil Filter
                    <span className="text-xs text-muted-foreground ml-auto">Rekap sesuai tanggal</span>
                  </button>
                  <button
                    onClick={() => { setShowMonthForm(true); setShowExportMenu(false); }}
                    disabled={exporting}
                    className="w-full px-4 py-2.5 text-sm text-left hover:bg-muted flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <CalendarIcon className="h-4 w-4 text-primary" /> Ekspor Bulanan
                    <span className="text-xs text-muted-foreground ml-auto">Multi-sheet per bulan</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="clay-card overflow-hidden">
        <div className="px-6 py-4 border-b border-border/50">
          <h2 className="font-heading font-bold text-foreground">
            Rekap{" "}
            {new Date(startDate).toLocaleDateString("id-ID", {
              day: "numeric",
              month: "long",
              year: "numeric",
            })}{" "}
            -{" "}
            {new Date(endDate).toLocaleDateString("id-ID", {
              day: "numeric",
              month: "long",
              year: "numeric",
            })}
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-border/50">
                <th className="px-4 py-3 text-center text-xs font-bold text-muted-foreground uppercase whitespace-nowrap w-10">
                  No
                </th>
                <th 
                  className="px-4 py-3 text-center text-xs font-bold text-muted-foreground uppercase whitespace-nowrap cursor-pointer hover:bg-muted/50 transition-colors select-none"
                  onClick={() => handleSort("nis")}
                >
                  <div className="flex items-center justify-center gap-1">
                    NIS
                    <ArrowUpDown className={`h-3 w-3 ${sortField === "nis" ? "text-primary" : "opacity-40"}`} />
                  </div>
                </th>
                <th 
                  className="px-4 py-3 text-left text-xs font-bold text-muted-foreground uppercase cursor-pointer hover:bg-muted/50 transition-colors select-none"
                  onClick={() => handleSort("name")}
                >
                  <div className="flex items-center justify-start gap-1">
                    Nama
                    <ArrowUpDown className={`h-3 w-3 ${sortField === "name" ? "text-primary" : "opacity-40"}`} />
                  </div>
                </th>
                <th className="px-4 py-3 text-center text-xs font-bold text-muted-foreground uppercase whitespace-nowrap">
                  Kelas
                </th>
                <th className="px-4 py-3 text-center text-xs font-bold text-muted-foreground uppercase whitespace-nowrap">
                  Hadir
                </th>
                <th className="px-4 py-3 text-center text-xs font-bold text-muted-foreground uppercase whitespace-nowrap">
                  Terlambat
                </th>
                <th className="px-4 py-3 text-center text-xs font-bold text-muted-foreground uppercase whitespace-nowrap">
                  Sakit
                </th>
                <th className="px-4 py-3 text-center text-xs font-bold text-muted-foreground uppercase whitespace-nowrap">
                  Izin
                </th>
                <th className="px-4 py-3 text-center text-xs font-bold text-muted-foreground uppercase whitespace-nowrap">
                  Dispen
                </th>
                <th className="px-4 py-3 text-center text-xs font-bold text-muted-foreground uppercase whitespace-nowrap">
                  Alpa
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredRecapData.map((r, i) => (
                <tr
                  key={r.student_id}
                  className="border-b border-border/50 last:border-0 hover:bg-muted/30 transition-colors duration-150"
                >
                  <td className="px-4 py-3 text-center text-sm text-muted-foreground">
                    {i + 1}
                  </td>
                  <td className="px-4 py-3 font-mono text-center text-sm whitespace-nowrap">
                    {r.nis}
                  </td>
                  <td className="px-4 py-3 font-medium text-left">{r.name}</td>
                  <td className="px-4 py-3 text-center whitespace-nowrap">{r.className}</td>
                  <td className="px-4 py-3 text-center whitespace-nowrap">
                    {getStatusBadge("hadir", r.hadir)}
                  </td>
                  <td className="px-4 py-3 text-center whitespace-nowrap">
                    {getStatusBadge("terlambat", r.terlambat)}
                  </td>
                  <td className="px-4 py-3 text-center whitespace-nowrap">
                    {getStatusBadge("sakit", r.sakit)}
                  </td>
                  <td className="px-4 py-3 text-center whitespace-nowrap">
                    {getStatusBadge("izin", r.izin)}
                  </td>
                  <td className="px-4 py-3 text-center whitespace-nowrap">
                    {getStatusBadge("dispen", r.dispen)}
                  </td>
                  <td className="px-4 py-3 text-center whitespace-nowrap">
                    {getStatusBadge("alpa", r.alpa)}
                  </td>
                </tr>
              ))}
              {filteredRecapData.length === 0 && (
                <tr>
                  <td
                    colSpan={10}
                    className="text-center py-8 text-muted-foreground"
                  >
                    Tidak ada data untuk rentang tanggal dan status ini
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      </div>

      {/* Month Form Modal */}
      {showMonthForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={() => setShowMonthForm(false)}>
          <div className="bg-white rounded-2xl shadow-2xl p-6 w-full max-w-md mx-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-heading font-bold text-foreground text-lg">Pilih Rentang Bulan</h3>
              <button onClick={() => setShowMonthForm(false)} className="p-1 hover:bg-muted rounded-lg cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-4 mb-4">
              <div>
                <label className="text-xs font-bold text-muted-foreground block mb-1">Dari Bulan</label>
                <select
                  value={monthFrom}
                  onChange={(e) => setMonthFrom(Number(e.target.value))}
                  className="clay-input px-3 py-2 text-sm rounded-xl outline-none w-full"
                >
                  {MONTHS.map((m, i) => (<option key={i} value={i}>{m}</option>))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-muted-foreground block mb-1">Tahun</label>
                <select
                  value={yearFrom}
                  onChange={(e) => setYearFrom(Number(e.target.value))}
                  className="clay-input px-3 py-2 text-sm rounded-xl outline-none w-full"
                >
                  {Array.from({ length: 10 }, (_, i) => new Date().getFullYear() - 5 + i).map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-muted-foreground block mb-1">Sampai Bulan</label>
                <select
                  value={monthTo}
                  onChange={(e) => setMonthTo(Number(e.target.value))}
                  className="clay-input px-3 py-2 text-sm rounded-xl outline-none w-full"
                >
                  {MONTHS.map((m, i) => (<option key={i} value={i}>{m}</option>))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-muted-foreground block mb-1">Tahun</label>
                <select
                  value={yearTo}
                  onChange={(e) => setYearTo(Number(e.target.value))}
                  className="clay-input px-3 py-2 text-sm rounded-xl outline-none w-full"
                >
                  {Array.from({ length: 10 }, (_, i) => new Date().getFullYear() - 5 + i).map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setShowMonthForm(false)} className="px-4 py-2 text-sm font-bold rounded-xl bg-muted text-muted-foreground hover:bg-muted/80 cursor-pointer">Batal</button>
              <button onClick={exportBulanan} disabled={exporting} className="clay-button px-4 py-2 text-sm font-bold rounded-xl text-white cursor-pointer disabled:opacity-50">
                {exporting ? "Mengekspor..." : "Export"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
