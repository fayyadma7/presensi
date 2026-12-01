"use client";

import { useEffect, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { fetchHolidays, getHolidayName } from "@/lib/holidays";
import { isSchoolDay, isWeekend, formatDateLocal } from "@/lib/helpers";
import { getCurrentPosition, getGPSErrorMessage, isWithinSchool } from "@/lib/geofencing";
import { getDeviceFingerprint } from "@/lib/device";
import { CheckCircle, Clock, Calendar, Loader2, MapPin, MapPinOff, CalendarOff, HeartPulse, FileText, AlertCircle, IdCard, RefreshCw, Briefcase } from "lucide-react";
import { toast } from "sonner";
import BarcodeDisplay from "@/components/BarcodeDisplay";
import { Skeleton, SkeletonCard, SkeletonTable } from "@/components/skeleton";

interface StudentInfo {
  name: string;
  nis: string;
  className: string;
}

interface Settings {
  morning_start: string;
  late_threshold: string;
  afternoon_start: string;
  afternoon_end: string;
  auto_late: string;
  geofence_radius: string;
  school_lat: string;
  school_lng: string;
}

interface TodayRecord {
  masuk_status: string | null;
  late_status: string | null;
  masuk_time: string | null;
  pulang_status: string | null;
  pulang_time: string | null;
  created_at: string;
}

interface PklTodayRecord {
  masuk_status: string | null;
  masuk_time: string | null;
  pulang_status: string | null;
  pulang_time: string | null;
}

interface HistoryRecord {
  date: string;
  masuk_status: string | null;
  late_status: string | null;
  masuk_time: string | null;
  pulang_status: string | null;
  pulang_time: string | null;
  location_lat: number | null;
  location_lng: number | null;
}

function PresensiSkeleton() {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Skeleton className="h-12 w-12 rounded-2xl" />
        <Skeleton className="h-8 w-48" />
      </div>
      <SkeletonCard />
      <div className="clay-card p-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
        <Skeleton className="h-10 w-full rounded-2xl mb-6" />
        <SkeletonTable rows={1} cols={4} />
      </div>
      <SkeletonTable rows={3} cols={6} />
    </div>
  );
}

export default function SiswaPresensiPage() {
  const supabase = createClient();
  const { userId } = useAuth();
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [studentInfo, setStudentInfo] = useState<StudentInfo | null>(null);
  const [todayRecord, setTodayRecord] = useState<TodayRecord | null>(null);
  const [result, setResult] = useState<{ success: boolean; message: string } | null>(null);
  const [gpsStatus, setGpsStatus] = useState<"checking" | "valid" | "invalid" | "unavailable" | "timeout" | "denied" | "weak">("checking");
  const [cachedPosition, setCachedPosition] = useState<{ lat: number; lng: number } | null>(null);
  const [holidays, setHolidays] = useState<string[]>([]);
  const [todayIsSchoolDay, setTodayIsSchoolDay] = useState<boolean>(true);
  const [holidayName, setHolidayName] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick(t => t + 1), 30000);
    return () => clearInterval(id);
  }, []);

  const [confirmAction, setConfirmAction] = useState<
    "masuk" | "pulang" | "sakit" | "izin" | "pkl-masuk" | "pkl-pulang" | "pkl-sakit" | "pkl-izin" | "pkl-libur" | null
  >(null);
  const [notes, setNotes] = useState("");
  const [markingMasuk, setMarkingMasuk] = useState(false);
  const [markingPulang, setMarkingPulang] = useState(false);
  const [markingSakit, setMarkingSakit] = useState(false);
  const [markingIzin, setMarkingIzin] = useState(false);

  // Presensi PKL (khusus kelas XII) — GPS wajib, tanpa batas area sekolah.
  const [pklToday, setPklToday] = useState<PklTodayRecord | null>(null);
  const [markingPkl, setMarkingPkl] = useState<"hadir" | "sakit" | "izin" | "libur" | null>(null);
  const [markingPklPulang, setMarkingPklPulang] = useState(false);

  const fetchGPS = useCallback(async () => {
    setGpsStatus("checking");
    const result = await getCurrentPosition();
    if (result.success) {
      setCachedPosition({ lat: result.lat, lng: result.lng });
      setGpsStatus("valid");
    } else {
      setGpsStatus(result.error);
    }
  }, []);

  async function initPage() {
    if (!userId) return;

    const todayDate = new Date();
    const today = formatDateLocal(todayDate);
    const currentYear = todayDate.getFullYear();

    const [studentResult, settingsResult, existingResult, pklResult, fetchedHolidays] = await Promise.all([
      supabase.from("students").select("nis, name, classes(name)").eq("id", userId).maybeSingle(),
      supabase.from("settings").select("key, value"),
      supabase.from("attendance").select("masuk_status, late_status, masuk_time, pulang_status, pulang_time, created_at").eq("student_id", userId).eq("date", today).maybeSingle(),
      supabase.from("pkl_attendance").select("masuk_status, masuk_time, pulang_status, pulang_time").eq("student_id", userId).eq("date", today).maybeSingle(),
      fetchHolidays(currentYear),
    ]);

    const { data: student } = studentResult;
    let className = "";
    if (student) {
      className = Array.isArray(student.classes)
        ? student.classes[0]?.name || ""
        : (student.classes as { name: string })?.name || "";
      setStudentInfo({
        name: student.name,
        nis: student.nis,
        className,
      });
    }

    const { data: pklRecord } = pklResult;
    setPklToday(pklRecord || null);

    const { data: settingsData } = settingsResult;
    if (settingsData) {
      const map: Record<string, string> = {};
      settingsData.forEach((s: { key: string; value: string }) => (map[s.key] = s.value));
      if (!map.geofence_radius) map.geofence_radius = "100";
      if (!map.school_lat) map.school_lat = "-7.4212";
      if (!map.school_lng) map.school_lng = "109.4418";
      setSettings(map as unknown as Settings);
    }

    const { data: existing } = existingResult;
    setTodayRecord(existing || null);

    setHolidays(fetchedHolidays);

    const isTodaySchoolDay = isSchoolDay(today, fetchedHolidays);
    setTodayIsSchoolDay(isTodaySchoolDay);

    if (!isTodaySchoolDay) {
      const name = await getHolidayName(today);
      setHolidayName(name);
      // Kelas XII tetap bisa presensi PKL pada hari libur sekolah, jadi GPS
      // jangan dimatikan untuk mereka.
      if (!className.trim().toUpperCase().startsWith("XII")) {
        setGpsStatus("unavailable");
      }
    }

    setLoading(false);
  }

  useEffect(() => {
    if (userId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch initial data on mount
      initPage();
      fetchGPS();
    }
  }, [userId]);

  function getTimeFromSettings(timeStr: string): string {
    return timeStr?.substring(0, 5) || "";
  }

  function getCurrentTimeWindow(): { type: "berangkat" | "pulang" | null; isLate: boolean; message: string; autoPulang?: boolean } {
    if (!settings) return { type: null, isLate: false, message: "" };

    const now = new Date();
    const currentTime = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

    const morningStart = getTimeFromSettings(settings.morning_start);
    const lateThreshold = getTimeFromSettings(settings.late_threshold);
    const afternoonStart = getTimeFromSettings(settings.afternoon_start);
    const afternoonEnd = getTimeFromSettings(settings.afternoon_end);

    if (currentTime >= morningStart && currentTime < afternoonStart) {
      const isLate = settings.auto_late === "true" && currentTime > lateThreshold;
      return {
        type: "berangkat",
        isLate,
        message: isLate ? "Anda terlambat! Segera presensi masuk." : "Waktu presensi MASUK",
      };
    }

    if (currentTime >= afternoonStart && currentTime <= afternoonEnd) {
      return {
        type: "pulang",
        isLate: false,
        message: "Waktu presensi PULANG",
      };
    }

    if (currentTime > afternoonEnd) {
      return {
        type: null,
        isLate: false,
        message: "Waktu presensi pulang sudah berakhir",
        autoPulang: true,
      };
    }

    return {
      type: null,
      isLate: false,
      message: "Di luar jam presensi (Sakit/Izin tetap bisa dicatat)",
    };
  }

  const hasMasuk = todayRecord?.masuk_status === "hadir" || todayRecord?.masuk_status === "terlambat";
  const hasPulang = todayRecord?.pulang_status != null;
  const hasAnyAttendance = todayRecord != null;
  const currentStatus = todayRecord?.masuk_status || "";
  const isSakitOrIzin = currentStatus === "sakit" || currentStatus === "izin";

  // History pagination state
  const [historyRecords, setHistoryRecords] = useState<HistoryRecord[]>([]);
  const [totalHistory, setTotalHistory] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  const timeWindow = getCurrentTimeWindow();
  const isMasukTime = timeWindow.type === "berangkat";
  const isPulangTime = timeWindow.type === "pulang";

  const nowHHMM = (() => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  })();
  const isBeforeHours = settings ? nowHHMM < settings.morning_start : false;
  const isAfterHours = settings ? nowHHMM > settings.afternoon_end : false;
  const timeDisabled = todayIsSchoolDay && (isBeforeHours || isAfterHours);
  const timeDisabledReason = isBeforeHours ? "Belum jam masuk" : isAfterHours ? "Jam pulang sudah berakhir" : "";
  const geofenceValid = cachedPosition && settings
    ? isWithinSchool(cachedPosition.lat, cachedPosition.lng, parseFloat(settings.school_lat), parseFloat(settings.school_lng), parseInt(settings.geofence_radius, 10))
    : false;

  // PKL hanya untuk kelas XII. GPS wajib aktif, tetapi tidak harus di area sekolah.
  const isPklStudent = (studentInfo?.className || "").trim().toUpperCase().startsWith("XII");
  const showDailyStudentActions = studentInfo !== null && !isPklStudent;
  const showStudentPklActions = isPklStudent;
  const isWeekendDay = isWeekend(formatDateLocal(new Date()));
  const pklGpsReady = gpsStatus === "valid" && cachedPosition !== null;
  const hasPklEntry = !!pklToday?.masuk_status;
  const canPklCheckout = pklToday?.masuk_status === "hadir" || pklToday?.masuk_status === "terlambat";
  const hasPklCheckout = pklToday?.pulang_status === "pulang";

  // Fetch paginated history
  const fetchHistory = useCallback(async () => {
    if (!userId) return;
    const from = (currentPage - 1) * pageSize;
    const to = from + pageSize - 1;
    const { data, count, error } = await supabase
      .from("attendance")
      .select("date, masuk_status, late_status, masuk_time, pulang_status, pulang_time, location_lat, location_lng", { count: "exact" })
      .eq("student_id", userId)
      .order("date", { ascending: false })
      .range(from, to);
    if (error) {
      console.error("Fetch history error:", error);
      return;
    }
    setHistoryRecords(data || []);
    setTotalHistory(count || 0);
  }, [supabase, userId, currentPage]);

  // Fetch history when page changes
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- refetch history when page changes
    fetchHistory();
  }, [fetchHistory]);

  const handleSubmit = useCallback(async (type: "masuk" | "pulang" | "sakit" | "izin", alasan?: string) => {
    if (!navigator.onLine) {
      const message = "Tidak ada koneksi internet. Presensi belum tercatat. Sambungkan internet lalu coba kembali.";
      setResult({ success: false, message });
      toast.error(message);
      return;
    }

    if (!todayIsSchoolDay) {
      setResult({ success: false, message: "Hari ini hari libur. Presensi tidak tersedia." });
      return;
    }

    if (timeDisabled) {
      setResult({ success: false, message: timeDisabledReason || "Di luar jam presensi." });
      toast.warning(timeDisabledReason || "Di luar jam presensi.");
      return;
    }

    // Block if GPS not available
    const gpsError = gpsStatus === "unavailable" ? "GPS belum aktif. Aktifkan GPS di perangkat Anda."
      : (gpsStatus === "timeout" || gpsStatus === "weak") ? "Sinyal GPS lemah. Coba di luar ruangan."
      : gpsStatus === "denied" ? "Izinkan akses lokasi di pengaturan browser."
      : null;
    if (gpsError) {
      setResult({ success: false, message: gpsError });
      toast.warning(gpsError);
      return;
    }

    // Check geofence for masuk & pulang (must be in school area)
    if ((type === "masuk" || type === "pulang") && !geofenceValid) {
      setResult({ success: false, message: "Anda berada di luar area sekolah. Maju ke area sekolah untuk presensi." });
      toast.error("Anda berada di luar area sekolah.");
      return;
    }

    setSubmitting(true);
    setResult(null);

    if (type === "masuk") setMarkingMasuk(true);
    else if (type === "pulang") setMarkingPulang(true);
    else if (type === "sakit") setMarkingSakit(true);
    else if (type === "izin") setMarkingIzin(true);

    const requestController = new AbortController();
    const requestTimeout = window.setTimeout(() => requestController.abort(), 20000);

    try {
      if (!userId) {
        setResult({ success: false, message: "Session expired. Silakan login ulang." });
        toast.error("Session expired. Silakan login ulang.");
        return;
      }

      const today = formatDateLocal();
      let dbStatus: "hadir" | "terlambat" | "sakit" | "izin" = "hadir";
      let lateStatus: string | null = null;

      if (type === "masuk") {
        if (!isMasukTime) {
          setResult({ success: false, message: "Bukan jam presensi masuk." });
          return;
        }
        dbStatus = "hadir";
        if (timeWindow.isLate) lateStatus = "terlambat";
      } else if (type === "pulang") {
        if (!isPulangTime) {
          setResult({ success: false, message: "Bukan jam presensi pulang." });
          return;
        }
        dbStatus = "hadir";
      } else if (type === "sakit") {
        dbStatus = "sakit";
      } else if (type === "izin") {
        dbStatus = "izin";
      }

      // Check duplicate and fetch existing record id in one query
      const { data: existingRec, error: existingError } = await supabase
        .from("attendance")
        .select("id, masuk_status, pulang_status")
        .eq("student_id", userId)
        .eq("date", today)
        .abortSignal(requestController.signal)
        .maybeSingle();
      if (existingError) throw existingError;

      if (type === "masuk") {
        if (existingRec?.masuk_status) {
          setResult({ success: false, message: "Anda sudah melakukan presensi masuk hari ini." });
          toast.info("Anda sudah melakukan presensi masuk hari ini.");
          return;
        }
      } else if (type === "pulang") {
        if (existingRec?.pulang_status) {
          setResult({ success: false, message: "Anda sudah melakukan presensi pulang hari ini." });
          toast.info("Anda sudah melakukan presensi pulang hari ini.");
          return;
        }
      } else {
        // sakit/izin
        if (existingRec?.masuk_status) {
          setResult({ success: false, message: "Anda sudah melakukan presensi hari ini." });
          toast.info("Anda sudah melakukan presensi hari ini.");
          return;
        }
      }

      const lat = cachedPosition?.lat ?? null;
      const lng = cachedPosition?.lng ?? null;

      let error;
      const nowISO = new Date().toISOString();
      if (existingRec) {
        // Update existing row
        const updatePayload: Record<string, unknown> = {};
        if (type === "pulang") {
          updatePayload.pulang_status = "pulang";
          updatePayload.pulang_time = nowISO;
        } else if (type === "masuk") {
          updatePayload.masuk_status = "hadir";
          updatePayload.masuk_time = nowISO;
          updatePayload.late_status = lateStatus;
        } else {
          updatePayload.masuk_status = dbStatus;
          updatePayload.masuk_time = nowISO;
        }
        if (alasan) updatePayload.notes = alasan;
        updatePayload.location_lat = lat;
        updatePayload.location_lng = lng;

        const result = await supabase
          .from("attendance")
          .update(updatePayload)
          .eq("id", existingRec.id)
          .abortSignal(requestController.signal);
        error = result.error;
      } else {
        // Insert new row
        const insertPayload: Record<string, unknown> = {
          student_id: userId,
          date: today,
        };
        if (type === "pulang") {
          insertPayload.pulang_status = "pulang";
          insertPayload.pulang_time = nowISO;
        } else if (type === "masuk") {
          insertPayload.masuk_status = "hadir";
          insertPayload.masuk_time = nowISO;
          insertPayload.late_status = lateStatus;
        } else {
          insertPayload.masuk_status = dbStatus;
          insertPayload.masuk_time = nowISO;
        }
        if (alasan) insertPayload.notes = alasan;
        insertPayload.location_lat = lat;
        insertPayload.location_lng = lng;

        const result = await supabase
          .from("attendance")
          .insert(insertPayload)
          .abortSignal(requestController.signal);
        error = result.error;
      }

      if (error) {
        console.error("Insert/update attendance error:", error);
        setResult({ success: false, message: "Gagal mencatat presensi." });
        toast.error("Gagal mencatat presensi.");
        return;
      }

      // Log harian hanya mencatat presensi masuk, bukan event pulang.
      if (type !== "pulang") {
        try {
          const logEntry = {
            action: type === "masuk" ? (lateStatus === "terlambat" ? "terlambat" : "hadir") : type,
            source: "Mandiri",
            time: nowISO,
          };
          await supabase.rpc("append_attendance_log", {
            p_student_id: userId,
            p_date: today,
            p_log_entry: logEntry,
          });
        } catch (e) {
          console.warn("Attendance log append skipped (best-effort):", e);
        }
      }

      // Refresh today's record
      const { data: updated, error: verificationError } = await supabase
        .from("attendance")
        .select("masuk_status, late_status, masuk_time, pulang_status, pulang_time, created_at")
        .eq("student_id", userId)
        .eq("date", today)
        .abortSignal(requestController.signal)
        .maybeSingle();
      const isRecorded = type === "pulang"
        ? updated?.pulang_status === "pulang"
        : updated?.masuk_status === dbStatus;
      if (verificationError || !isRecorded) {
        console.error("Attendance verification error:", verificationError);
        const message = "Presensi belum dapat dikonfirmasi tersimpan. Periksa koneksi dan cek riwayat sebelum mencoba lagi.";
        setResult({ success: false, message });
        toast.error(message);
        return;
      }
      setTodayRecord(updated || null);

      // Refresh history paginasi
      fetchHistory();

      const label = type === "masuk" ? "masuk" : type;
      setResult({ success: true, message: `Presensi ${label} berhasil dicatat!` });
      toast.success(`Presensi ${label} berhasil dicatat!`);
    } catch (error) {
      console.error("Attendance submission failed:", error);
      const message = requestController.signal.aborted || !navigator.onLine || error instanceof TypeError
        ? "Koneksi internet bermasalah. Presensi belum tercatat. Periksa sinyal lalu coba kembali."
        : "Presensi gagal dicatat. Silakan coba kembali dan pastikan koneksi stabil.";
      setResult({ success: false, message });
      toast.error(message);
    } finally {
      window.clearTimeout(requestTimeout);
      setSubmitting(false);
      if (type === "masuk") setMarkingMasuk(false);
      else if (type === "pulang") setMarkingPulang(false);
      else if (type === "sakit") setMarkingSakit(false);
      else if (type === "izin") setMarkingIzin(false);
    }
  }, [supabase, cachedPosition, todayRecord, todayIsSchoolDay, gpsStatus, userId, timeWindow, isMasukTime, isPulangTime, geofenceValid, timeDisabled, timeDisabledReason, fetchHistory]);

  const handlePklSubmit = useCallback(async (
    status: "hadir" | "sakit" | "izin" | "libur",
    reason?: string
  ) => {
    if (!userId) {
      toast.error("Sesi berakhir. Silakan login ulang.");
      return;
    }

    if (!navigator.onLine) {
      toast.error("Tidak ada koneksi internet. Presensi PKL belum tercatat.");
      return;
    }

    if (!pklGpsReady) {
      toast.warning("GPS belum aktif. Aktifkan lokasi untuk presensi PKL.");
      return;
    }

    if ((status === "sakit" || status === "izin") && !reason?.trim()) {
      toast.error("Alasan sakit/izin PKL wajib diisi.");
      return;
    }

    if (pklToday?.masuk_status) {
      toast.info("Presensi PKL hari ini sudah tercatat.");
      return;
    }

    setMarkingPkl(status);
    try {
      const today = formatDateLocal();
      const nowISO = new Date().toISOString();
      const fingerprint = await getDeviceFingerprint();

      const { error } = await supabase.from("pkl_attendance").upsert(
        {
          student_id: userId,
          teacher_id: null,
          date: today,
          masuk_status: status,
          masuk_time: nowISO,
          device_fingerprint: fingerprint,
          location_lat: cachedPosition?.lat ?? null,
          location_lng: cachedPosition?.lng ?? null,
          recorded_by: "siswa",
          ...(reason ? {
            log: [{
              action: status,
              reason: reason.trim(),
              time: nowISO,
              source: "Siswa",
            }],
          } : {}),
        },
        { onConflict: "student_id,date", ignoreDuplicates: true }
      );
      if (error) throw error;

      const { data: saved } = await supabase
        .from("pkl_attendance")
        .select("masuk_status, masuk_time, pulang_status, pulang_time")
        .eq("student_id", userId)
        .eq("date", today)
        .maybeSingle();

      setPklToday(saved || null);

      if (!saved?.masuk_status) {
        toast.error("Presensi PKL belum dapat dikonfirmasi. Silakan coba lagi.");
        return;
      }

      if (saved.masuk_status !== status) {
        toast.info("Presensi PKL hari ini sudah tercatat oleh guru.");
        return;
      }

      const successMessage: Record<typeof status, string> = {
        hadir: "Presensi masuk PKL berhasil dicatat!",
        sakit: "Presensi sakit PKL berhasil dicatat.",
        izin: "Presensi izin PKL berhasil dicatat.",
        libur: "Libur PKL hari ini tercatat.",
      };
      toast.success(successMessage[status]);
    } catch (err) {
      console.error("PKL submission failed:", err);
      toast.error("Presensi PKL gagal dicatat. Silakan coba kembali.");
    } finally {
      setMarkingPkl(null);
    }
  }, [supabase, userId, pklGpsReady, pklToday, cachedPosition]);

  const handlePklPulang = useCallback(async () => {
    if (!userId) {
      toast.error("Sesi berakhir. Silakan login ulang.");
      return;
    }

    if (!navigator.onLine) {
      toast.error("Tidak ada koneksi internet. Presensi pulang PKL belum tercatat.");
      return;
    }

    if (!pklGpsReady) {
      toast.warning("GPS belum aktif. Aktifkan lokasi untuk presensi pulang PKL.");
      return;
    }

    if (!canPklCheckout) {
      toast.error("Presensi pulang hanya tersedia setelah presensi masuk PKL berhasil.");
      return;
    }

    if (hasPklCheckout) {
      toast.info("Presensi pulang PKL hari ini sudah tercatat.");
      return;
    }

    setMarkingPklPulang(true);
    try {
      const today = formatDateLocal();
      const nowISO = new Date().toISOString();
      const fingerprint = await getDeviceFingerprint();
      const { data: saved, error } = await supabase
        .from("pkl_attendance")
        .update({
          pulang_status: "pulang",
          pulang_time: nowISO,
          device_fingerprint: fingerprint,
          location_lat: cachedPosition?.lat ?? null,
          location_lng: cachedPosition?.lng ?? null,
        })
        .eq("student_id", userId)
        .eq("date", today)
        .in("masuk_status", ["hadir", "terlambat"])
        .is("pulang_status", null)
        .select("masuk_status, masuk_time, pulang_status, pulang_time")
        .maybeSingle();

      if (error) throw error;

      if (!saved?.pulang_status) {
        const { data: current, error: refreshError } = await supabase
          .from("pkl_attendance")
          .select("masuk_status, masuk_time, pulang_status, pulang_time")
          .eq("student_id", userId)
          .eq("date", today)
          .maybeSingle();
        if (refreshError) throw refreshError;

        setPklToday(current || null);
        if (current?.pulang_status === "pulang") {
          toast.info("Presensi pulang PKL hari ini sudah tercatat.");
        } else {
          toast.error("Presensi pulang PKL belum dapat dikonfirmasi. Silakan coba lagi.");
        }
        return;
      }

      setPklToday(saved);
      toast.success("Presensi pulang PKL berhasil dicatat!");
    } catch (err) {
      console.error("PKL checkout failed:", err);
      toast.error("Presensi pulang PKL gagal dicatat. Silakan coba kembali.");
    } finally {
      setMarkingPklPulang(false);
    }
  }, [supabase, userId, pklGpsReady, canPklCheckout, hasPklCheckout, cachedPosition]);

  return (
    <>
      <div className="space-y-6">
      <div className="flex items-center gap-3">
        <div className="p-3 bg-indigo-100 rounded-2xl">
          <Calendar className="h-6 w-6 text-indigo-600" />
        </div>
        <h1 className="text-2xl font-bold text-gray-900">Presensi Siswa</h1>
      </div>

      {!todayIsSchoolDay && !(isPklStudent && isWeekendDay) && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-center gap-3">
          <CalendarOff className="h-5 w-5 text-amber-600" />
          <div>
            <p className="font-semibold text-amber-800">Hari libur</p>
            <p className="text-sm text-amber-700">
              {holidayName || "Hari ini hari libur (Sabtu/Minggu)"}
              {isPklStudent
                ? " - Presensi sekolah tidak tersedia, presensi PKL tetap dapat dilakukan"
                : " - Presensi tidak tersedia"}
            </p>
          </div>
        </div>
      )}

      {/* Barcode Display */}
      {studentInfo && (
        <div className="bg-white rounded-2xl shadow-sm p-6">
          <div className="text-center mb-4">
            <p className="text-sm font-bold text-muted-foreground">Barcode Presensi Anda</p>
            <p className="text-xs text-muted-foreground">Tunjukkan ke guru untuk scan kehadiran</p>
          </div>
          <BarcodeDisplay 
            nis={studentInfo.nis} 
            name={studentInfo.name} 
            className={studentInfo.className}
            size="large" 
            showInfo 
          />
        </div>
      )}

      <div className="bg-white rounded-2xl shadow-sm p-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          <div className="bg-white rounded-2xl shadow-sm p-5">
            <p className="text-sm font-bold text-gray-500">Nama</p>
            <p className="text-xl font-bold text-gray-900">{studentInfo?.name || "-"}</p>
          </div>
          <div className="bg-white rounded-2xl shadow-sm p-5">
            <p className="text-sm font-bold text-gray-500">NIS</p>
            <p className="text-xl font-bold text-gray-900 font-mono">{studentInfo?.nis || "-"}</p>
          </div>
          <div className="bg-white rounded-2xl shadow-sm p-5">
            <p className="text-sm font-bold text-gray-500">Kelas</p>
            <p className="text-xl font-bold text-gray-900">{studentInfo?.className || "-"}</p>
          </div>
        </div>

        <div className="bg-white rounded-2xl shadow-sm px-4 py-3 mb-6">
          <div className="flex items-center gap-2 text-sm">
            {gpsStatus === "checking" && (
              <>
                <MapPin className="h-4 w-4 animate-pulse text-gray-400" />
                <span className="text-gray-500">Memuat lokasi...</span>
              </>
            )}
            {gpsStatus === "valid" && (
              <>
                {geofenceValid ? (
                  <>
                    <MapPin className="h-4 w-4 text-green-600" />
                    <span className="text-green-600 font-medium">Di area sekolah</span>
                  </>
                ) : (
                  <>
                    <MapPinOff className="h-4 w-4 text-red-500" />
                    <span className="text-red-500 font-medium">Di luar area sekolah</span>
                  </>
                )}
              </>
            )}
            {(gpsStatus === "timeout" || gpsStatus === "weak") && (
              <>
                <MapPinOff className="h-4 w-4 text-amber-600" />
                <span className="text-amber-600 font-medium">Sinyal GPS lemah</span>
              </>
            )}
            {gpsStatus === "denied" && (
              <>
                <MapPinOff className="h-4 w-4 text-red-500" />
                <span className="text-red-500 font-medium">Izin lokasi ditolak</span>
              </>
            )}
            {gpsStatus === "unavailable" && (
              <>
                <MapPinOff className="h-4 w-4 text-gray-400" />
                <span className="text-gray-500">GPS tidak tersedia</span>
              </>
            )}
            {(gpsStatus === "unavailable" || gpsStatus === "timeout" || gpsStatus === "weak" || gpsStatus === "denied" || (gpsStatus === "valid" && !geofenceValid)) && (
              <button
                onClick={fetchGPS}
                className="ml-auto flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-600 text-xs font-bold hover:bg-indigo-100 transition-colors cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Coba Lagi
              </button>
            )}
          </div>
          {(gpsStatus === "timeout" || gpsStatus === "weak" || gpsStatus === "denied" || gpsStatus === "unavailable" || (gpsStatus === "valid" && !geofenceValid)) && (
            <p className="text-xs text-gray-500 mt-1 ml-6">
              {gpsStatus === "valid" && !geofenceValid
                ? `Anda berada di luar area sekolah (radius ${settings?.geofence_radius || "100"}m)`
                : getGPSErrorMessage(gpsStatus as "unavailable" | "timeout" | "denied" | "weak")}
            </p>
          )}
        </div>

        <div className="bg-white rounded-2xl shadow-sm p-6">
          <div className="flex items-center gap-2 mb-4">
            <Clock className="h-5 w-5 text-indigo-600" />
            <h2 className="font-bold text-gray-900">
              {isPklStudent ? "Presensi PKL Hari Ini" : "Presensi Hari Ini"}
            </h2>
          </div>

          {/* Status PKL hari ini (khusus kelas XII) */}
          {isPklStudent && pklToday?.masuk_status && (
            <div className="mb-4 p-4 bg-indigo-50 rounded-2xl">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Briefcase className="h-4 w-4 text-indigo-600" />
                <span className="text-gray-500 font-medium">PKL:</span>
                <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-semibold ${
                  pklToday.masuk_status === "hadir" ? "bg-green-100 text-green-600" :
                  pklToday.masuk_status === "terlambat" ? "bg-amber-100 text-amber-600" :
                  pklToday.masuk_status === "sakit" ? "bg-blue-100 text-blue-600" :
                  pklToday.masuk_status === "izin" ? "bg-purple-100 text-purple-600" :
                  pklToday.masuk_status === "libur" ? "bg-gray-200 text-gray-600" :
                  "bg-red-100 text-red-600"
                }`}>
                  {pklToday.masuk_status === "hadir" ? "Hadir" :
                   pklToday.masuk_status === "terlambat" ? "Terlambat" :
                   pklToday.masuk_status === "sakit" ? "Sakit" :
                   pklToday.masuk_status === "izin" ? "Izin" :
                   pklToday.masuk_status === "libur" ? "Libur" : "Alpa"}
                </span>
                {pklToday.masuk_time && (
                  <span className="text-gray-500">
                    {new Date(pklToday.masuk_time).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                  </span>
                )}
                <span className="text-gray-500">Presensi PKL hari ini sudah tercatat.</span>
                {pklToday.pulang_status === "pulang" && (
                  <span className="text-green-700 font-medium">
                    Pulang PKL tercatat
                    {pklToday.pulang_time && ` pukul ${new Date(pklToday.pulang_time).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}`}
                  </span>
                )}
              </div>
            </div>
          )}

          {!isPklStudent && todayRecord ? (
            <div className="mb-4 p-4 bg-gray-50 rounded-2xl">
              <div className="flex flex-wrap gap-4 text-sm">
                {todayRecord.masuk_status && (
                  <div className="flex items-center gap-2">
                    <span className="text-gray-500 font-medium">Masuk:</span>
                    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-semibold ${
                        todayRecord.masuk_status === "hadir" && todayRecord.late_status === "terlambat" ? "bg-amber-100 text-amber-600" :
                        todayRecord.masuk_status === "hadir" ? "bg-green-100 text-green-600" :
                        todayRecord.masuk_status === "sakit" ? "bg-blue-100 text-blue-600" :
                        todayRecord.masuk_status === "izin" ? "bg-purple-100 text-purple-600" :
                        todayRecord.masuk_status === "dispen" ? "bg-sky-100 text-sky-600" :
                        "bg-red-100 text-red-600"
                      }`}>
                      {todayRecord.masuk_status === "hadir" && todayRecord.late_status === "terlambat" ? "Terlambat" :
                       todayRecord.masuk_status === "hadir" ? "Hadir" :
                       todayRecord.masuk_status === "sakit" ? "Sakit" :
                       todayRecord.masuk_status === "izin" ? "Izin" :
                       todayRecord.masuk_status === "dispen" ? "Dispen" : "Alpa"}
                    </span>
                    {todayRecord.masuk_time && (
                      <span className="text-gray-500">
                        {new Date(todayRecord.masuk_time).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    )}
                  </div>
                )}
                {todayRecord.pulang_status && (
                  <div className="flex items-center gap-2">
                    <span className="text-gray-500 font-medium">Pulang:</span>
                    <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-semibold bg-green-100 text-green-600">
                      Pulang
                    </span>
                    {todayRecord.pulang_time && (
                      <span className="text-gray-500">
                        {new Date(todayRecord.pulang_time).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : !isPklStudent ? (
            <div className="mb-4 p-4 bg-gray-50 rounded-2xl text-center">
              <p className="text-gray-500 text-sm">Presensi harian belum tercatat hari ini</p>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-3">
            {showDailyStudentActions && (
              <>
            {/* Presensi Masuk */}
            {isMasukTime && !todayRecord?.masuk_status && (
              <button
                onClick={() => { setConfirmAction("masuk"); setNotes(""); }}
                disabled={submitting || markingMasuk || gpsStatus === "unavailable" || (gpsStatus === "timeout" || gpsStatus === "weak") || gpsStatus === "denied" || !geofenceValid || timeDisabled}
                title={timeDisabled ? timeDisabledReason : !geofenceValid ? "Anda di luar area sekolah" : gpsStatus === "unavailable" || (gpsStatus === "timeout" || gpsStatus === "weak") || gpsStatus === "denied" ? "Aktifkan GPS" : ""}
                className={`flex items-center gap-2 px-6 py-3 rounded-2xl font-bold text-sm ${
                  submitting || markingMasuk
                    ? "bg-green-300 text-white cursor-wait"
                    : timeDisabled || !geofenceValid
                      ? "bg-gray-100 text-gray-400 cursor-not-allowed opacity-50"
                      : gpsStatus === "unavailable" || (gpsStatus === "timeout" || gpsStatus === "weak") || gpsStatus === "denied"
                        ? "bg-gray-100 text-gray-400 cursor-not-allowed opacity-50"
                        : "bg-green-100 text-green-600 cursor-pointer"
                }`}
              >
                {markingMasuk ? (
                  <div className="h-5 w-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <CheckCircle className="h-5 w-5" />
                )}
                {markingMasuk ? "Memproses..." : "Presensi Masuk"}
              </button>
            )}

            {/* Presensi Pulang */}
            {isPulangTime && hasMasuk && !hasPulang && (
              <button
                onClick={() => setConfirmAction("pulang")}
                disabled={submitting || markingPulang || timeDisabled}
                title={timeDisabled ? timeDisabledReason : ""}
                className={`flex items-center gap-2 px-6 py-3 rounded-2xl font-bold text-sm ${
                  submitting || markingPulang
                    ? "bg-amber-300 text-white cursor-wait"
                    : timeDisabled
                      ? "bg-gray-100 text-gray-400 cursor-not-allowed opacity-50"
                      : "bg-amber-100 text-amber-600 cursor-pointer"
                }`}
              >
                {markingPulang ? (
                  <div className="h-5 w-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <Clock className="h-5 w-5" />
                )}
                {markingPulang ? "Memproses..." : "Presensi Pulang"}
              </button>
            )}

            {/* Sakit */}
            {!hasAnyAttendance && (
              <button
                onClick={() => { setConfirmAction("sakit"); setNotes(""); }}
                disabled={submitting || markingSakit || gpsStatus === "unavailable" || (gpsStatus === "timeout" || gpsStatus === "weak") || gpsStatus === "denied" || timeDisabled}
                title={timeDisabled ? timeDisabledReason : gpsStatus === "unavailable" || (gpsStatus === "timeout" || gpsStatus === "weak") || gpsStatus === "denied" ? "Aktifkan GPS" : ""}
                className={`flex items-center gap-2 px-6 py-3 rounded-2xl font-bold text-sm ${
                  submitting || markingSakit
                    ? "bg-blue-300 text-white cursor-wait"
                    : timeDisabled
                      ? "bg-gray-100 text-gray-400 cursor-not-allowed opacity-50"
                      : gpsStatus === "unavailable" || (gpsStatus === "timeout" || gpsStatus === "weak") || gpsStatus === "denied"
                        ? "bg-gray-100 text-gray-400 cursor-not-allowed opacity-50"
                        : "bg-blue-100 text-blue-600 cursor-pointer"
                }`}
              >
                {markingSakit ? (
                  <div className="h-5 w-5 border-2 border-blue-300 border-t-blue-600 rounded-full animate-spin" />
                ) : (
                  <HeartPulse className="h-5 w-5" />
                )}
                {markingSakit ? "Memproses..." : "Sakit"}
              </button>
            )}

            {/* Izin */}
            {!hasAnyAttendance && (
              <button
                onClick={() => { setConfirmAction("izin"); setNotes(""); }}
                disabled={submitting || markingIzin || gpsStatus === "unavailable" || (gpsStatus === "timeout" || gpsStatus === "weak") || gpsStatus === "denied" || timeDisabled}
                title={timeDisabled ? timeDisabledReason : gpsStatus === "unavailable" || (gpsStatus === "timeout" || gpsStatus === "weak") || gpsStatus === "denied" ? "Aktifkan GPS" : ""}
                className={`flex items-center gap-2 px-6 py-3 rounded-2xl font-bold text-sm ${
                  submitting || markingIzin
                    ? "bg-purple-300 text-white cursor-wait"
                    : timeDisabled
                      ? "bg-gray-100 text-gray-400 cursor-not-allowed opacity-50"
                      : gpsStatus === "unavailable" || (gpsStatus === "timeout" || gpsStatus === "weak") || gpsStatus === "denied"
                        ? "bg-gray-100 text-gray-400 cursor-not-allowed opacity-50"
                        : "bg-purple-100 text-purple-600 cursor-pointer"
                }`}
              >
                {markingIzin ? (
                  <div className="h-5 w-5 border-2 border-purple-300 border-t-purple-600 rounded-full animate-spin" />
                ) : (
                  <FileText className="h-5 w-5" />
                )}
                {markingIzin ? "Memproses..." : "Izin"}
              </button>
            )}

            {/* After afternoon_end, has masuk but no pulang */}
            {hasMasuk && !hasPulang && timeWindow.autoPulang && (
              <button disabled className="flex items-center gap-2 px-6 py-3 rounded-2xl font-bold text-sm bg-gray-100 text-gray-500 cursor-not-allowed">
                <Clock className="h-5 w-5" />
                Waktu Presensi Pulang Telah Berakhir
              </button>
            )}

            {/* Status sudah presensi masuk */}
            {todayRecord?.masuk_status && !isSakitOrIzin && (
              <button disabled className="flex items-center gap-2 px-6 py-3 rounded-2xl font-bold text-sm bg-green-100 text-green-600 cursor-not-allowed">
                <CheckCircle className="h-5 w-5" />
                {todayRecord.masuk_status === "alpa" ? "Sudah Presensi" : "Sudah Presensi Masuk"}
              </button>
            )}
            {/* Status sudah presensi pulang */}
            {hasPulang && (
              <button disabled className="flex items-center gap-2 px-6 py-3 rounded-2xl font-bold text-sm bg-green-100 text-green-600 cursor-not-allowed">
                <CheckCircle className="h-5 w-5" />
                Sudah Presensi Pulang
              </button>
            )}
            {isSakitOrIzin && (
              <button disabled className="flex items-center gap-2 px-6 py-3 rounded-2xl font-bold text-sm bg-blue-100 text-blue-600 cursor-not-allowed">
                <CheckCircle className="h-5 w-5" />
                Sudah Presensi {currentStatus === "sakit" ? "Sakit" : "Izin"}
              </button>
            )}
              </>
            )}

            {/* Presensi PKL (khusus kelas XII) — GPS wajib, tanpa cek area sekolah */}
            {isPklStudent && showStudentPklActions && !hasPklEntry && (
              <>
                <button
                  onClick={() => setConfirmAction("pkl-masuk")}
                  disabled={!pklGpsReady || markingPkl !== null}
                  title={!pklGpsReady ? "Aktifkan GPS untuk presensi PKL" : ""}
                  className={`flex items-center gap-2 px-6 py-3 rounded-2xl font-bold text-sm ${
                    !pklGpsReady || markingPkl !== null
                      ? "bg-gray-100 text-gray-400 cursor-not-allowed opacity-50"
                      : "bg-indigo-100 text-indigo-600 cursor-pointer"
                  }`}
                >
                  {markingPkl === "hadir" ? (
                    <div className="h-5 w-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    <Briefcase className="h-5 w-5" />
                  )}
                  {markingPkl === "hadir" ? "Memproses..." : "Presensi Masuk PKL"}
                </button>

                <button
                  onClick={() => { setConfirmAction("pkl-sakit"); setNotes(""); }}
                  disabled={!pklGpsReady || markingPkl !== null}
                  title={!pklGpsReady ? "Aktifkan GPS untuk presensi PKL" : ""}
                  className={`flex items-center gap-2 px-6 py-3 rounded-2xl font-bold text-sm ${
                    !pklGpsReady || markingPkl !== null
                      ? "bg-gray-100 text-gray-400 cursor-not-allowed opacity-50"
                      : "bg-blue-100 text-blue-600 cursor-pointer"
                  }`}
                >
                  {markingPkl === "sakit" ? (
                    <div className="h-5 w-5 border-2 border-blue-300 border-t-blue-600 rounded-full animate-spin" />
                  ) : (
                    <HeartPulse className="h-5 w-5" />
                  )}
                  {markingPkl === "sakit" ? "Memproses..." : "Sakit PKL"}
                </button>

                <button
                  onClick={() => { setConfirmAction("pkl-izin"); setNotes(""); }}
                  disabled={!pklGpsReady || markingPkl !== null}
                  title={!pklGpsReady ? "Aktifkan GPS untuk presensi PKL" : ""}
                  className={`flex items-center gap-2 px-6 py-3 rounded-2xl font-bold text-sm ${
                    !pklGpsReady || markingPkl !== null
                      ? "bg-gray-100 text-gray-400 cursor-not-allowed opacity-50"
                      : "bg-purple-100 text-purple-600 cursor-pointer"
                  }`}
                >
                  {markingPkl === "izin" ? (
                    <div className="h-5 w-5 border-2 border-purple-300 border-t-purple-600 rounded-full animate-spin" />
                  ) : (
                    <FileText className="h-5 w-5" />
                  )}
                  {markingPkl === "izin" ? "Memproses..." : "Izin PKL"}
                </button>

                <button
                  onClick={() => setConfirmAction("pkl-libur")}
                  disabled={!pklGpsReady || markingPkl !== null}
                  title={!pklGpsReady ? "Aktifkan GPS untuk presensi PKL" : ""}
                  className={`flex items-center gap-2 px-6 py-3 rounded-2xl font-bold text-sm ${
                    !pklGpsReady || markingPkl !== null
                      ? "bg-gray-100 text-gray-400 cursor-not-allowed opacity-50"
                      : "bg-white text-gray-600 cursor-pointer border border-gray-200"
                  }`}
                >
                  {markingPkl === "libur" ? (
                    <div className="h-5 w-5 border-2 border-gray-300 border-t-gray-600 rounded-full animate-spin" />
                  ) : (
                    <CalendarOff className="h-5 w-5" />
                  )}
                  {markingPkl === "libur" ? "Memproses..." : "Libur PKL"}
                </button>
              </>
            )}

            {isPklStudent && showStudentPklActions && canPklCheckout && !hasPklCheckout && (
              <button
                onClick={() => setConfirmAction("pkl-pulang")}
                disabled={!pklGpsReady || markingPklPulang}
                title={!pklGpsReady ? "Aktifkan GPS untuk presensi pulang PKL" : ""}
                className={`flex items-center gap-2 px-6 py-3 rounded-2xl font-bold text-sm ${
                  !pklGpsReady || markingPklPulang
                    ? "bg-gray-100 text-gray-400 cursor-not-allowed opacity-50"
                    : "bg-green-100 text-green-700 cursor-pointer"
                }`}
              >
                {markingPklPulang ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Clock className="h-5 w-5" />
                )}
                {markingPklPulang ? "Memproses..." : "Presensi Pulang PKL"}
              </button>
            )}
          </div>

          {showDailyStudentActions && !isMasukTime && !isPulangTime && !hasAnyAttendance && !hasPklEntry && (
            <p className="mt-3 text-sm text-amber-600 flex items-center gap-2">
              <AlertCircle className="h-4 w-4" />
              {timeDisabled ? timeDisabledReason : (timeWindow.message || "Di luar jam presensi masuk/pulang. Sakit/Izin tetap bisa dicatat.")}
            </p>
          )}
        </div>
      </div>

      {/* History */}
      <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200">
          <div className="flex items-center gap-2">
            <Clock className="h-5 w-5 text-indigo-600" />
            <h2 className="font-bold text-gray-900">Riwayat Kehadiran</h2>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-gray-200">
                <th className="px-4 py-3 text-center text-xs font-bold text-gray-500 uppercase">Tanggal</th>
                <th className="px-4 py-3 text-center text-xs font-bold text-gray-500 uppercase">Waktu Masuk</th>
                <th className="px-4 py-3 text-center text-xs font-bold text-gray-500 uppercase">Status Masuk</th>
                <th className="px-4 py-3 text-center text-xs font-bold text-gray-500 uppercase">Waktu Pulang</th>
                <th className="px-4 py-3 text-center text-xs font-bold text-gray-500 uppercase">Status Pulang</th>
                <th className="px-4 py-3 text-center text-xs font-bold text-gray-500 uppercase">Lokasi</th>
              </tr>
            </thead>
            <tbody>
              {historyRecords.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-center py-8 text-gray-500">
                    Belum ada riwayat kehadiran
                  </td>
                </tr>
              )}
              {historyRecords.map((att) => (
                <tr key={att.date} className="border-b border-gray-200 last:border-0 hover:bg-gray-50">
                  <td className="px-4 py-3 text-sm text-center whitespace-nowrap">
                    {att.date && new Date(att.date + "T00:00:00").toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
                  </td>
                  <td className="px-4 py-3 text-sm text-center whitespace-nowrap">
                    {att.masuk_time ? new Date(att.masuk_time).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }) : "-"}
                  </td>
                  <td className="px-4 py-3 text-center">
                    {att.masuk_status ? (
                      <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-semibold ${
                          att.masuk_status === "hadir" && att.late_status === "terlambat" ? "bg-amber-100 text-amber-600" :
                          att.masuk_status === "hadir" ? "bg-green-100 text-green-600" :
                          att.masuk_status === "sakit" ? "bg-blue-100 text-blue-600" :
                          att.masuk_status === "izin" ? "bg-purple-100 text-purple-600" :
                          "bg-red-100 text-red-600"}`}>
                        {att.masuk_status === "hadir" && att.late_status === "terlambat" ? "Terlambat" :
                         att.masuk_status === "hadir" ? "Hadir" :
                         att.masuk_status === "sakit" ? "Sakit" :
                         att.masuk_status === "izin" ? "Izin" : "Alpa"}
                      </span>
                    ) : (
                      <span className="text-gray-400">-</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-sm text-center whitespace-nowrap">
                    {att.pulang_time ? new Date(att.pulang_time).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }) : "-"}
                  </td>
                  <td className="px-4 py-3 text-center">
                    {att.pulang_status ? (
                      <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-semibold bg-green-100 text-green-600">
                        Pulang
                      </span>
                    ) : (
                      <span className="text-gray-400">-</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-sm">
                    {att.location_lat && att.location_lng ? (
                      <a
                        href={`https://www.google.com/maps?q=${att.location_lat},${att.location_lng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-indigo-600 hover:underline flex items-center gap-1"
                      >
                        <MapPin className="h-3.5 w-3.5" />
                        Lihat Lokasi
                      </a>
                    ) : (
                      <span className="text-gray-400">-</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* Pagination */}
        {totalHistory > pageSize && (
          <div className="px-6 py-4 border-t border-gray-200">
            <div className="flex items-center justify-between">
              <p className="text-sm text-gray-500">
                Menampilkan {(currentPage - 1) * pageSize + 1} - {Math.min(currentPage * pageSize, totalHistory)} dari {totalHistory} data
              </p>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  disabled={currentPage === 1}
                  className="px-3 py-1.5 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  ‹ Prev
                </button>
                <div className="flex items-center gap-1">
                  {Array.from({ length: Math.min(5, Math.ceil(totalHistory / pageSize)) }, (_, i) => {
                    let pageNum: number;
                    const totalPages = Math.ceil(totalHistory / pageSize);
                    if (totalPages <= 5) {
                      pageNum = i + 1;
                    } else if (currentPage <= 3) {
                      pageNum = i + 1;
                    } else if (currentPage >= totalPages - 2) {
                      pageNum = totalPages - 4 + i;
                    } else {
                      pageNum = currentPage - 2 + i;
                    }
                    return (
                      <button
                        key={pageNum}
                        onClick={() => setCurrentPage(pageNum)}
                        className={`w-8 h-8 rounded-lg text-sm font-medium flex items-center justify-center ${
                          currentPage === pageNum
                            ? "bg-indigo-600 text-white"
                            : "text-gray-700 hover:bg-gray-100"
                        }`}
                      >
                        {pageNum}
                      </button>
                    );
                  })}
                </div>
                <button
                  onClick={() => setCurrentPage(p => Math.min(Math.ceil(totalHistory / pageSize), p + 1))}
                  disabled={currentPage === Math.ceil(totalHistory / pageSize)}
                  className="px-3 py-1.5 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Next ›
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Confirmation Modal */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm mx-4 p-6">
            <h3 className="text-lg font-bold text-gray-900 mb-2">
              {confirmAction === "masuk" ? "Presensi Masuk?" : 
               confirmAction === "pulang" ? "Presensi Pulang?" : 
               confirmAction === "sakit" ? "Presensi Sakit?" : 
               confirmAction === "izin" ? "Presensi Izin?" :
               confirmAction === "pkl-masuk" ? "Presensi Masuk PKL?" :
               confirmAction === "pkl-pulang" ? "Presensi Pulang PKL?" :
               confirmAction === "pkl-sakit" ? "Presensi Sakit PKL?" :
               confirmAction === "pkl-izin" ? "Presensi Izin PKL?" :
               confirmAction === "pkl-libur" ? "Libur PKL?" : ""}
            </h3>
            <p className="text-sm text-gray-500 mb-4">
              {confirmAction === "masuk" && (timeWindow.isLate ? "Anda terlambat. Konfirmasi presensi masuk?" : "Konfirmasi presensi masuk hari ini?")}
              {confirmAction === "pulang" && "Konfirmasi presensi pulang hari ini?"}
              {(confirmAction === "sakit" || confirmAction === "izin") && "Pastikan GPS aktif. Lokasi Anda akan dicatat untuk verifikasi guru."}
              {confirmAction === "pkl-masuk" && "Konfirmasi presensi masuk PKL hari ini? Lokasi Anda akan dicatat."}
              {confirmAction === "pkl-pulang" && "Konfirmasi presensi pulang PKL hari ini? Lokasi Anda akan dicatat."}
              {(confirmAction === "pkl-sakit" || confirmAction === "pkl-izin") && "Tuliskan alasan dan konfirmasi presensi PKL. Lokasi Anda akan dicatat."}
              {confirmAction === "pkl-libur" && "Konfirmasi bahwa tempat PKL Anda libur hari ini? Hari ini tidak akan dihitung alpa."}
            </p>
            {(confirmAction === "sakit" || confirmAction === "izin" || confirmAction === "pkl-sakit" || confirmAction === "pkl-izin") && (
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={
                  confirmAction === "pkl-sakit" || confirmAction === "pkl-izin"
                    ? "Tuliskan alasan Sakit/Izin PKL (wajib diisi)..."
                    : "Tuliskan alasan (wajib diisi)..."
                }
                className="clay-input w-full rounded-xl p-3 text-sm min-h-[80px] mb-4"
              />
            )}
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => setConfirmAction(null)}
                className="px-4 py-2 rounded-xl text-sm font-bold text-gray-500 hover:bg-gray-100 cursor-pointer"
              >
                Batal
              </button>
              <button
                onClick={() => {
                  if (confirmAction === "masuk") handleSubmit("masuk");
                  else if (confirmAction === "pulang") handleSubmit("pulang");
                  else if (confirmAction === "sakit") handleSubmit("sakit", notes.trim());
                  else if (confirmAction === "izin") handleSubmit("izin", notes.trim());
                  else if (confirmAction === "pkl-masuk") handlePklSubmit("hadir");
                  else if (confirmAction === "pkl-pulang") handlePklPulang();
                  else if (confirmAction === "pkl-sakit") handlePklSubmit("sakit", notes.trim());
                  else if (confirmAction === "pkl-izin") handlePklSubmit("izin", notes.trim());
                  else if (confirmAction === "pkl-libur") handlePklSubmit("libur");
                  setConfirmAction(null);
                }}
                disabled={
                  (confirmAction === "sakit" || confirmAction === "izin" || confirmAction === "pkl-sakit" || confirmAction === "pkl-izin")
                  && notes.trim() === ""
                }
                className={`font-bold text-sm px-4 py-2 rounded-xl ${
                  (confirmAction === "sakit" || confirmAction === "izin" || confirmAction === "pkl-sakit" || confirmAction === "pkl-izin")
                  && notes.trim() === ""
                    ? "bg-gray-300 text-gray-500 cursor-not-allowed"
                    : "bg-indigo-600 text-white cursor-pointer"
                }`}
              >
                Ya, {confirmAction === "masuk" ? "Presensi Masuk" : confirmAction === "pulang" ? "Presensi Pulang" : confirmAction === "sakit" ? "Presensi Sakit" : confirmAction === "izin" ? "Presensi Izin" : confirmAction === "pkl-masuk" ? "Presensi Masuk PKL" : confirmAction === "pkl-pulang" ? "Presensi Pulang PKL" : confirmAction === "pkl-sakit" ? "Presensi Sakit PKL" : confirmAction === "pkl-izin" ? "Presensi Izin PKL" : "Libur PKL"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
    </>
  );
}
