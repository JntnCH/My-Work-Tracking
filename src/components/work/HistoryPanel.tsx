import { useMemo, useRef, useState } from "react";
import {
  Check,
  CloudDownload,
  CloudUpload,
  Download,
  FileSpreadsheet,
  MapPin,
  Pencil,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  type WorkLog,
  type WageType,
  BREAK_OPTIONS,
  DEFAULT_SEED_LOGS,
  OT_OPTIONS,
  WAGE_TYPE_OPTIONS,
  actualWorkHours,
  buildCSV,
  calculatePayroll,
  formatTHB,
  formatThaiDateTime,
  fromLocalInput,
  gpsFromText,
  gpsText,
  parseCSVToLogs,
  taskCount,
  toLocalInput,
} from "@/lib/work-log";

type Props = {
  logs: WorkLog[];
  syncing: boolean;
  pendingCount: number;
  categories: string[];
  onDelete: (id: string) => void;
  onSync: () => void;
  onPull: () => void;
  onUpdate: (id: string, patch: Partial<WorkLog>) => void;
  onImport?: (logs: WorkLog[]) => void;
};

type Draft = {
  inAt: string;
  outAt: string;
  workType: string;
  locationName: string;
  wageType: WageType;
  dailyRate: string;
  otType: string;
  breakHours: string;
  travelCost: string;
  foodCost: string;
  otherIncome: string;
  otherDeductions: string;
  gpsIn: string;
  gpsOut: string;
  tasks: string;
};

const emptyDraft: Draft = {
  inAt: "",
  outAt: "",
  workType: "",
  locationName: "",
  wageType: "daily",
  dailyRate: "",
  otType: "1.5",
  breakHours: "1",
  travelCost: "",
  foodCost: "",
  otherIncome: "",
  otherDeductions: "",
  gpsIn: "",
  gpsOut: "",
  tasks: "",
};

const toNum = (v: string) => {
  const n = Number(String(v).replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

const TH_MONTHS = [
  "มกราคม",
  "กุมภาพันธ์",
  "มีนาคม",
  "เมษายน",
  "พฤษภาคม",
  "มิถุนายน",
  "กรกฎาคม",
  "สิงหาคม",
  "กันยายน",
  "ตุลาคม",
  "พฤศจิกายน",
  "ธันวาคม",
];

/** "2026-08" -> "สิงหาคม 2026" */
const monthLabel = (key: string) => {
  const [y, m] = key.split("-");
  const name = TH_MONTHS[Number(m) - 1] ?? m;
  return `${name} ${y}`;
};

const datePart = (v: string) => v.split("T")[0] ?? "";
const timePart = (v: string) => v.split("T")[1] ?? "";
const joinDT = (date: string, time: string) => (date && time ? `${date}T${time}` : "");

export function HistoryPanel({
  logs,
  syncing,
  pendingCount,
  categories,
  onDelete,
  onSync,
  onPull,
  onUpdate,
  onImport,
}: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const [month, setMonth] = useState("all");
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [taskSelection, setTaskSelection] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = evt.target?.result;
      if (typeof text === "string") {
        const parsed = parseCSVToLogs(text);
        if (parsed.length === 0) {
          toast.error("ไม่พบข้อมูลที่ถูกต้องในไฟล์ CSV");
          return;
        }
        onImport?.(parsed);
      }
    };
    reader.readAsText(file);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const loadSeedLogs = () => {
    onImport?.(DEFAULT_SEED_LOGS);
  };

  const startEdit = (log: WorkLog) => {
    setEditing(log.id);
    setTaskSelection("");
    const wageType: WageType =
      log.wageType || (log.dailyRate < 100 && log.workingHours <= 1 ? "per_job" : "daily");
    setDraft({
      inAt: toLocalInput(log.checkInTime),
      outAt: toLocalInput(log.checkOutTime),
      workType: log.workType ?? "",
      locationName: log.locationName ?? "",
      wageType,
      dailyRate: log.dailyRate !== undefined && log.dailyRate !== null ? String(log.dailyRate) : "",
      otType: String(log.otType ?? 1.5),
      breakHours: String(log.breakHours ?? (wageType === "per_job" ? 0 : 1)),
      travelCost: log.travelCost ? String(log.travelCost) : "",
      foodCost: log.foodCost ? String(log.foodCost) : "",
      otherIncome: log.otherIncome ? String(log.otherIncome) : "",
      otherDeductions: log.otherDeductions ? String(log.otherDeductions) : "",
      gpsIn: gpsText(log.checkInGPS) === "-" ? "" : gpsText(log.checkInGPS),
      gpsOut: gpsText(log.checkOutGPS) === "-" ? "" : gpsText(log.checkOutGPS),
      tasks: (log.tasks ?? []).join("\n"),
    });
  };

  const taskItems = draft.tasks
    .split("\n")
    .map((task) => task.trim())
    .filter(Boolean);
  const taskOptions = [...new Set([...categories.filter(Boolean), ...taskItems])];

  const addTask = () => {
    const task = taskSelection.trim();
    if (!task) return;
    setDraft({ ...draft, tasks: [...taskItems, task].join("\n") });
    setTaskSelection("");
  };

  const removeTask = (index: number) => {
    setDraft({
      ...draft,
      tasks: taskItems.filter((_, taskIndex) => taskIndex !== index).join("\n"),
    });
  };

  const saveEdit = (id: string) => {
    const inISO = fromLocalInput(draft.inAt);
    const outISO = fromLocalInput(draft.outAt);
    if (!inISO || !outISO) return;
    const dailyRate = toNum(draft.dailyRate);
    const otType = draft.otType !== "" && draft.otType !== undefined ? toNum(draft.otType) : 0;
    const breakHours =
      draft.breakHours !== "" && draft.breakHours !== undefined
        ? toNum(draft.breakHours)
        : draft.wageType === "per_job"
          ? 0
          : 1;
    const travelCost = toNum(draft.travelCost);
    const foodCost = toNum(draft.foodCost);
    const otherIncome = toNum(draft.otherIncome);
    const otherDeductions = toNum(draft.otherDeductions);
    const payroll = calculatePayroll(inISO, outISO, {
      dailyRate,
      wageType: draft.wageType,
      otType,
      breakHours,
      travelCost,
      foodCost,
      otherIncome,
      otherDeductions,
    });

    onUpdate(id, {
      checkInTime: inISO,
      checkOutTime: outISO,
      workType: draft.workType.trim(),
      locationName: draft.locationName.trim(),
      wageType: draft.wageType,
      dailyRate,
      otType,
      breakHours,
      travelCost,
      foodCost,
      otherIncome,
      otherDeductions,
      ...payroll,
      checkInGPS: gpsFromText(draft.gpsIn),
      checkOutGPS: gpsFromText(draft.gpsOut),
      tasks: taskItems,
    });
    setEditing(null);
  };

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "synced" | "pending">("all");

  /** Month keys (YYYY-MM) present in the history, newest first. */
  const months = useMemo(() => {
    const set = new Set<string>();
    for (const l of logs) {
      const key = String(l.checkInTime ?? "").slice(0, 7);
      if (key) set.add(key);
    }
    return [...set].sort().reverse();
  }, [logs]);

  const visibleLogs = useMemo(() => {
    let list =
      month === "all" ? logs : logs.filter((l) => String(l.checkInTime ?? "").startsWith(month));
    if (statusFilter === "synced") {
      list = list.filter((l) => !!l.syncedAt);
    } else if (statusFilter === "pending") {
      list = list.filter((l) => !l.syncedAt);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter(
        (l) =>
          l.workType.toLowerCase().includes(q) ||
          l.locationName.toLowerCase().includes(q) ||
          (l.tasks ?? []).some((t) => t.toLowerCase().includes(q)),
      );
    }
    return list;
  }, [logs, month, statusFilter, searchQuery]);

  const exportCSV = () => {
    const blob = new Blob(["\uFEFF" + buildCSV(visibleLogs)], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `work-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* 3D Clay Header & Action Toolbar */}
      <div className="clay-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-foreground">ประวัติการทำงาน</h2>
            <p className="text-xs text-muted-foreground">
              แสดง {visibleLogs.length} จาก {logs.length} รายการ · รอซิงก์ {pendingCount} รายการ
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="เลือกเดือน"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="clay-input text-xs py-2 px-3 font-semibold"
            >
              <option value="all">ทุกเดือน · {logs.length} รายการ</option>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)} ·{" "}
                  {logs.filter((l) => String(l.checkInTime ?? "").startsWith(m)).length} รายการ
                </option>
              ))}
            </select>
            <button
              onClick={onSync}
              disabled={syncing}
              className="clay-btn-purple px-4 py-2 text-xs"
            >
              <CloudUpload className="h-4 w-4 text-violet-600 dark:text-violet-300" />{" "}
              {syncing ? "กำลังซิงก์…" : "ส่งขึ้นชีต"}
            </button>
            <button onClick={onPull} disabled={syncing} className="clay-btn-mint px-4 py-2 text-xs">
              <CloudDownload className="h-4 w-4 text-emerald-600 dark:text-emerald-300" /> ดึงจากชีต
            </button>
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileUpload}
              accept=".csv,text/csv"
              className="hidden"
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              className="clay-btn-white px-3.5 py-2 text-xs"
              title="นำเข้าไฟล์ CSV ประวัติการทำงาน"
            >
              <Upload className="h-4 w-4 text-sky-600 dark:text-sky-400" /> นำเข้า CSV
            </button>
            <button
              onClick={exportCSV}
              disabled={logs.length === 0}
              className="clay-btn-white px-3.5 py-2 text-xs"
            >
              <Download className="h-4 w-4 text-indigo-600 dark:text-indigo-400" /> CSV
            </button>
          </div>
        </div>

        {/* 3D Clay Search Bar & Filter Badges */}
        <div className="mt-4 flex flex-col sm:flex-row items-center gap-3 pt-3 border-t border-border/40">
          <div className="relative w-full sm:flex-1">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหาชื่องาน, สถานที่, รายการที่ทำ…"
              className="clay-search-bar w-full text-xs sm:text-sm pl-4 pr-9 py-2.5 focus:outline-none"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex w-full sm:w-auto items-center gap-1.5 overflow-x-auto">
            <button
              onClick={() => setStatusFilter("all")}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition-all ${
                statusFilter === "all"
                  ? "clay-btn-blue text-[#0A2944] dark:text-white"
                  : "bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              ทั้งหมด
            </button>
            <button
              onClick={() => setStatusFilter("synced")}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition-all ${
                statusFilter === "synced"
                  ? "clay-btn-mint text-[#0C4335] dark:text-[#7EE0C2]"
                  : "bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              ● ซิงก์แล้ว
            </button>
            <button
              onClick={() => setStatusFilter("pending")}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition-all ${
                statusFilter === "pending"
                  ? "clay-btn-peach text-[#5C2B10] dark:text-[#FFA590]"
                  : "bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              ● รอซิงก์
            </button>
          </div>
        </div>
      </div>

      {logs.length === 0 && (
        <div className="clay-card flex flex-col sm:flex-row items-center justify-between gap-3 p-4 border-dashed border-2 border-primary/30">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-emerald-500 dark:text-emerald-400" />
            <span className="text-xs font-medium">
              มีชุดข้อมูลบันทึกงานเดือนสิงหาคม 2026 (18 รายการ) พร้อมใช้งาน
            </span>
          </div>
          <button onClick={loadSeedLogs} className="clay-btn-purple px-4 py-2 text-xs">
            <Upload className="h-3.5 w-3.5 text-sky-600 dark:text-sky-300" /> โหลดชุดข้อมูล 18
            รายการ
          </button>
        </div>
      )}

      {visibleLogs.length === 0 ? (
        <div className="clay-card p-10 text-center text-sm text-muted-foreground">
          {logs.length === 0 ? "ยังไม่มีประวัติการทำงาน" : "ไม่มีรายการในเดือนที่เลือก"}
        </div>
      ) : (
        <div className="space-y-3" data-testid="logs-container">
          {visibleLogs.map((log) => (
            <article key={log.id} className="clay-card overflow-hidden p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-bold text-base text-foreground">{log.workType}</h3>
                    <span className="clay-badge-archived text-[10px] px-2.5 py-0.5">
                      {taskCount(log)} งาน
                    </span>
                    <span className="rounded-full bg-primary/10 border border-primary/25 text-primary text-[10px] font-bold px-2.5 py-0.5 shadow-2xs">
                      {log.wageType === "per_job" || (log.dailyRate < 100 && (log.workingHours || 0) <= 1)
                        ? `📌 เหมาต่องาน ฿${log.dailyRate || log.baseWage}`
                        : log.wageType === "hourly"
                          ? `⏱️ ฿${log.dailyRate || Math.round((log.baseWage / (log.workingHours || 1)))}/ชม.`
                          : `📅 ฿${log.dailyRate || 500}/วัน`}
                    </span>
                    {log.syncedAt ? (
                      <span className="clay-badge-active text-[10px] px-2.5 py-0.5">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#10B981] shadow-xs" />
                        <span>ซิงก์แล้ว</span>
                      </span>
                    ) : (
                      <span className="clay-badge-pending text-[10px] px-2.5 py-0.5">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#F59E0B] shadow-xs" />
                        <span>รอซิงก์</span>
                      </span>
                    )}
                  </div>
                  <p className="mt-1 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                    <MapPin className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400" />{" "}
                    {log.locationName}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground/80">
                    {formatThaiDateTime(log.checkInTime)} → {formatThaiDateTime(log.checkOutTime)}
                  </p>
                </div>
                <div className="text-right">
                  <div className="text-xl font-extrabold text-[#0C4335] dark:text-[#7EE0C2]">
                    {formatTHB(log.netIncome)}
                  </div>
                  <div className="mt-2 flex items-center justify-end gap-2">
                    {editing === log.id ? (
                      <>
                        <button
                          onClick={() => saveEdit(log.id)}
                          className="clay-btn-mint px-3 py-1 text-xs"
                        >
                          <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-300" />{" "}
                          บันทึก
                        </button>
                        <button
                          onClick={() => setEditing(null)}
                          className="clay-btn-white px-3 py-1 text-xs border border-border"
                        >
                          <X className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" /> ยกเลิก
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          onClick={() => startEdit(log)}
                          aria-label={`แก้ไขเวลา ${log.id}`}
                          className="clay-btn-purple px-3 py-1 text-xs"
                        >
                          <Pencil className="h-3.5 w-3.5 text-violet-600 dark:text-violet-300" />{" "}
                          แก้ไข
                        </button>
                        <button
                          onClick={() => onDelete(log.id)}
                          aria-label={`ลบรายการ ${log.id}`}
                          className="clay-btn-white px-3 py-1 text-xs text-destructive border border-destructive/20 hover:bg-destructive/10"
                        >
                          <Trash2 className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400" /> ลบ
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {editing === log.id ? (
                <div className="mt-4 space-y-4 rounded-xl border border-border bg-secondary/40 p-3">
                  <section className="space-y-2">
                    <h4 className="text-xs font-bold text-primary">เวลาเข้างาน</h4>
                    <div className="grid grid-cols-2 gap-2">
                      <Field label="วันที่เข้างาน">
                        <input
                          type="date"
                          aria-label="วันที่เข้างาน"
                          value={datePart(draft.inAt)}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              inAt: joinDT(e.target.value, timePart(draft.inAt)),
                            })
                          }
                          className={inputCls}
                        />
                      </Field>
                      <Field label="เวลาเข้างาน">
                        <input
                          type="time"
                          aria-label="เวลาเข้างาน"
                          value={timePart(draft.inAt)}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              inAt: joinDT(datePart(draft.inAt), e.target.value),
                            })
                          }
                          className={inputCls}
                        />
                      </Field>
                    </div>
                  </section>

                  <section className="space-y-2">
                    <h4 className="text-xs font-bold text-primary">เวลาออกงาน</h4>
                    <div className="grid grid-cols-2 gap-2">
                      <Field label="วันที่ออกงาน">
                        <input
                          type="date"
                          aria-label="วันที่ออกงาน"
                          value={datePart(draft.outAt)}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              outAt: joinDT(e.target.value, timePart(draft.outAt)),
                            })
                          }
                          className={inputCls}
                        />
                      </Field>
                      <Field label="เวลาออกงาน">
                        <input
                          type="time"
                          aria-label="เวลาออกงาน"
                          value={timePart(draft.outAt)}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              outAt: joinDT(datePart(draft.outAt), e.target.value),
                            })
                          }
                          className={inputCls}
                        />
                      </Field>
                    </div>
                  </section>

                  <section className="space-y-2">
                    <h4 className="text-xs font-bold text-primary">งานและสถานที่</h4>
                    <Field label="ประเภทงาน">
                      <select
                        aria-label="ประเภทงาน"
                        value={draft.workType}
                        onChange={(e) => setDraft({ ...draft, workType: e.target.value })}
                        className={inputCls}
                      >
                        {(categories.includes(draft.workType) || !draft.workType
                          ? categories
                          : [draft.workType, ...categories]
                        ).map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="สถานที่">
                      <input
                        aria-label="สถานที่"
                        value={draft.locationName}
                        onChange={(e) => setDraft({ ...draft, locationName: e.target.value })}
                        className={inputCls}
                      />
                    </Field>
                  </section>

                  <section className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-primary">ค่าแรงและเบี้ยเลี้ยง</h4>
                      <span className="text-[11px] font-semibold text-primary">
                        {draft.wageType === "per_job"
                          ? "📌 เหมาต่องาน"
                          : draft.wageType === "hourly"
                            ? "⏱️ รายชั่วโมง"
                            : "📅 รายวัน"}
                      </span>
                    </div>

                    {/* Wage mode selection */}
                    <div className="grid grid-cols-3 gap-1.5 pb-1">
                      {WAGE_TYPE_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => {
                            setDraft({
                              ...draft,
                              wageType: opt.value,
                              breakHours: opt.value === "per_job" ? "0" : draft.breakHours,
                            });
                          }}
                          className={`rounded-lg py-1.5 px-2 text-xs font-bold transition border ${
                            draft.wageType === opt.value
                              ? "border-primary bg-primary/20 text-primary"
                              : "border-border bg-card text-muted-foreground hover:bg-muted"
                          }`}
                        >
                          {opt.shortLabel}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <Field
                        label={
                          draft.wageType === "per_job"
                            ? "ค่าแรงต่องาน (บาท)"
                            : draft.wageType === "hourly"
                              ? "ค่าแรงต่อชั่วโมง (บาท/ชม.)"
                              : "ค่าแรง/วัน (บาท)"
                        }
                      >
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="any"
                          placeholder="0"
                          aria-label="ค่าแรง"
                          value={draft.dailyRate}
                          onChange={(e) => setDraft({ ...draft, dailyRate: e.target.value })}
                          className={inputCls}
                        />
                      </Field>
                      <Field label="ตัวคูณ OT">
                        <select
                          aria-label="ตัวคูณ OT"
                          value={draft.otType}
                          disabled={draft.wageType === "per_job"}
                          onChange={(e) => setDraft({ ...draft, otType: e.target.value })}
                          className={inputCls}
                        >
                          {OT_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="หักเวลาพัก">
                        <select
                          aria-label="หักเวลาพัก"
                          value={draft.breakHours}
                          onChange={(e) => setDraft({ ...draft, breakHours: e.target.value })}
                          className={inputCls}
                        >
                          {BREAK_OPTIONS.map((b) => (
                            <option key={b.value} value={b.value}>
                              {b.label}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="ค่าเดินทาง">
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="any"
                          placeholder="0"
                          aria-label="ค่าเดินทาง"
                          value={draft.travelCost}
                          onChange={(e) => setDraft({ ...draft, travelCost: e.target.value })}
                          className={inputCls}
                        />
                      </Field>
                      <Field label="ค่าอาหาร">
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="any"
                          placeholder="0"
                          aria-label="ค่าอาหาร"
                          value={draft.foodCost}
                          onChange={(e) => setDraft({ ...draft, foodCost: e.target.value })}
                          className={inputCls}
                        />
                      </Field>
                      <Field label="รายรับอื่น">
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="any"
                          placeholder="0"
                          aria-label="รายรับอื่น"
                          value={draft.otherIncome}
                          onChange={(e) => setDraft({ ...draft, otherIncome: e.target.value })}
                          className={inputCls}
                        />
                      </Field>
                      <Field label="รายการหัก">
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="any"
                          placeholder="0"
                          aria-label="รายการหัก"
                          value={draft.otherDeductions}
                          onChange={(e) => setDraft({ ...draft, otherDeductions: e.target.value })}
                          className={inputCls}
                        />
                      </Field>
                    </div>
                  </section>

                  <section className="space-y-2">
                    <h4 className="text-xs font-bold text-primary">พิกัด</h4>
                    <div className="grid grid-cols-2 gap-2">
                      <Field label="พิกัดเข้า (lat, lng)">
                        <input
                          aria-label="พิกัดเข้า"
                          value={draft.gpsIn}
                          placeholder="13.7563, 100.5018"
                          onChange={(e) => setDraft({ ...draft, gpsIn: e.target.value })}
                          className={inputCls}
                        />
                      </Field>
                      <Field label="พิกัดออก (lat, lng)">
                        <input
                          aria-label="พิกัดออก"
                          value={draft.gpsOut}
                          placeholder="13.7563, 100.5018"
                          onChange={(e) => setDraft({ ...draft, gpsOut: e.target.value })}
                          className={inputCls}
                        />
                      </Field>
                    </div>
                  </section>

                  <section className="space-y-2">
                    <h4 className="text-xs font-bold text-primary">รายการงานที่ทำเสร็จ</h4>
                    <Field label="เลือกจากประเภทงาน">
                      <div className="flex gap-2">
                        <select
                          aria-label="เลือกประเภทงานที่ทำเสร็จ"
                          value={taskSelection}
                          onChange={(e) => setTaskSelection(e.target.value)}
                          className={`${inputCls} flex-1`}
                        >
                          <option value="">เลือกประเภทงาน</option>
                          {taskOptions.map((task) => (
                            <option key={task} value={task}>
                              {task}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={addTask}
                          disabled={!taskSelection}
                          className="rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          เพิ่ม
                        </button>
                      </div>
                    </Field>
                    {taskItems.length > 0 ? (
                      <ol className="space-y-1.5 rounded-lg border border-border bg-card p-2 text-sm">
                        {taskItems.map((task, index) => (
                          <li
                            key={`${task}-${index}`}
                            className="flex items-center justify-between gap-2 rounded-md border border-border/70 px-2 py-1.5"
                          >
                            <span className="min-w-0 truncate">
                              <span className="mr-2 text-xs font-bold text-muted-foreground">
                                {index + 1}.
                              </span>
                              {task}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeTask(index)}
                              aria-label={`ลบรายการงาน ${task}`}
                              className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-destructive hover:bg-destructive/10"
                            >
                              ลบ
                            </button>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        ยังไม่มีรายการงาน — เลือกประเภทงานแล้วกดเพิ่ม
                      </p>
                    )}
                  </section>

                  <div className="flex gap-2 pt-1">
                    <button
                      onClick={() => saveEdit(log.id)}
                      className="flex-1 rounded-lg bg-primary py-2 text-xs font-medium text-primary-foreground"
                    >
                      บันทึกการแก้ไข
                    </button>
                    <button
                      onClick={() => setEditing(null)}
                      className="flex-1 rounded-lg border border-border py-2 text-xs font-medium"
                    >
                      ยกเลิก
                    </button>
                  </div>
                </div>
              ) : null}

              <dl className="mt-3 grid grid-cols-2 gap-2 border-t border-border pt-3 text-xs md:grid-cols-4">
                <Cell
                  label="ชั่วโมงทำงานจริง"
                  value={`${actualWorkHours(log.grossHours ?? 0, log.breakHours, log.wageType)} ชม.`}
                />
                <Cell label="ชั่วโมงปกติ" value={`${log.workingHours} ชม.`} />
                <Cell label={`OT x${log.otType}`} value={`${log.otHours} ชม.`} />
                <Cell label="ค่าแรง+OT" value={formatTHB(log.baseWage + log.otIncome)} />
                <Cell
                  label="เบี้ยเลี้ยง/หัก"
                  value={`${formatTHB(log.travelCost + log.foodCost + log.otherIncome)} / ${formatTHB(log.otherDeductions)}`}
                />
                <Cell label="พิกัดเข้า" value={gpsText(log.checkInGPS)} />
                <Cell label="พิกัดออก" value={gpsText(log.checkOutGPS)} />
              </dl>

              {(log.tasks ?? []).length > 0 ? (
                <ol className="mt-3 list-decimal space-y-0.5 border-t border-border pt-3 pl-5 text-xs text-muted-foreground">
                  {(log.tasks ?? []).map((t, i) => (
                    <li key={`${t}-${i}`}>{t}</li>
                  ))}
                </ol>
              ) : null}

              {log.checkInPhoto || log.checkOutPhoto ? (
                <div className="mt-3 flex gap-2">
                  {log.checkInPhoto ? (
                    <img
                      src={log.checkInPhoto}
                      alt="หลักฐาน Check-in"
                      className="h-16 w-16 rounded-lg object-cover"
                    />
                  ) : null}
                  {log.checkOutPhoto ? (
                    <img
                      src={log.checkOutPhoto}
                      alt="หลักฐาน Check-out"
                      className="h-16 w-16 rounded-lg object-cover"
                    />
                  ) : null}
                </div>
              ) : null}
            </article>
          ))}
        </div>
      )}
      <datalist id="history-work-types">
        {categories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
    </div>
  );
}

function Cell({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[10px] text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}

const inputCls = "w-full rounded-lg border border-input bg-secondary p-1.5 text-xs";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-0.5 block text-[10px] text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}
