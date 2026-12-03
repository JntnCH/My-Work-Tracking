import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Banknote, RefreshCw } from "lucide-react";
import type { WorkLog } from "@/lib/work-log";
import { calculateDebtDeduction, calculateNetPay, grossPayForLogs } from "@/lib/payroll";
import { confirmPayrollRun, fetchPayrollDebts } from "@/lib/payroll.functions";

type Debt = { id: string; creditor: string; description: string; principal: number; outstanding: number };
type Selection = { enabled: boolean; type: "fixed" | "percentage"; value: number };

function money(value: number) {
  return `฿${Math.round(value).toLocaleString("th-TH")}`;
}

export function PayrollPanel({ logs }: { logs: WorkLog[] }) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
  const [startDate, setStartDate] = useState(today.slice(0, 8) + "01");
  const [endDate, setEndDate] = useState(today);
  const [debts, setDebts] = useState<Debt[]>([]);
  const [selections, setSelections] = useState<Record<string, Selection>>({});
  const [existingDeductions, setExistingDeductions] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [pendingPayrollId, setPendingPayrollId] = useState<string | null>(null);

  const completedLogs = useMemo(
    () => logs.filter((log) => log.checkOutTime && log.date >= startDate && log.date <= endDate),
    [logs, startDate, endDate],
  );
  const grossPay = useMemo(() => grossPayForLogs(logs, startDate, endDate), [logs, startDate, endDate]);
  const deductions = useMemo(() => debts.flatMap((debt) => {
    const selection = selections[debt.id];
    if (!selection?.enabled) return [];
    const amount = calculateDebtDeduction(grossPay, debt.outstanding, selection.type, selection.value);
    return [{ debtId: debt.id, creditor: debt.creditor || debt.description || debt.id, outstanding: debt.outstanding, type: selection.type, value: selection.value, amount }];
  }), [debts, selections, grossPay]);
  const debtTotal = deductions.reduce((sum, item) => sum + item.amount, 0);
  const netPay = calculateNetPay(grossPay, existingDeductions, debtTotal);

  async function loadDebts() {
    setLoading(true);
    setError("");
    try {
      const result = await fetchPayrollDebts();
      setDebts(result.data || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "โหลดข้อมูลหนี้ไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadDebts(); }, []);

  function updateSelection(id: string, patch: Partial<Selection>) {
    setSelections((current) => ({
      ...current,
      [id]: { enabled: false, type: "fixed", value: 0, ...current[id], ...patch },
    }));
  }

  async function submitPayroll() {
    if (!completedLogs.length) return setError("ไม่มีรายการทำงานที่ Check-out แล้วในช่วงวันที่นี้");
    if (!deductions.length || debtTotal <= 0) return setError("เลือกหนี้และกำหนดยอดหักชำระก่อน");
    if (debtTotal + existingDeductions > grossPay) return setError("ยอดหักรวมเกินรายได้รวม");
    if (!window.confirm(`ยืนยันหักชำระหนี้ ${money(debtTotal)} จากรายได้รวม ${money(grossPay)} หรือไม่?`)) return;
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const payrollId = pendingPayrollId || crypto.randomUUID();
      setPendingPayrollId(payrollId);
      await confirmPayrollRun({
        data: {
          payrollId, startDate, endDate, grossPay, existingDeductions,
          repayments: deductions.map((item) => ({
            debtId: item.debtId,
            amount: item.amount,
            deductionType: item.type,
            rate: item.value,
          })),
        },
      });
      setPendingPayrollId(null);
      setSuccess(`บันทึกการหักชำระ ${money(debtTotal)} สำเร็จ`);
      await loadDebts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "บันทึกรอบค่าแรงไม่สำเร็จ");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4">
      <div className="surface-card space-y-4 p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <div><h2 className="text-lg font-extrabold">คำนวณค่าแรงและหักชำระหนี้</h2><p className="text-xs text-muted-foreground">เลือกช่วงวันที่ใหม่ได้ทุกรอบจ่าย</p></div>
          <button onClick={() => void loadDebts()} disabled={loading} className="rounded-xl border border-border p-2"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /></button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1 text-xs font-semibold">เริ่มวันที่<input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-full rounded-xl border border-border bg-background p-2 text-sm" /></label>
          <label className="space-y-1 text-xs font-semibold">ถึงวันที่<input type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} className="w-full rounded-xl border border-border bg-background p-2 text-sm" /></label>
        </div>
        <label className="block space-y-1 text-xs font-semibold">รายการหักเดิม (ไม่รวมหนี้)<input type="number" min="0" value={existingDeductions} onChange={(e) => setExistingDeductions(Math.max(0, Number(e.target.value) || 0))} className="w-full rounded-xl border border-border bg-background p-2 text-sm" /></label>
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl bg-muted/60 p-3"><p className="text-xs text-muted-foreground">รายได้รวม (Gross)</p><p className="text-xl font-black">{money(grossPay)}</p><p className="text-[11px] text-muted-foreground">{completedLogs.length} วันทำงาน</p></div>
          <div className="rounded-xl bg-muted/60 p-3"><p className="text-xs text-muted-foreground">รับสุทธิหลังหัก</p><p className="text-xl font-black">{money(netPay)}</p><p className="text-[11px] text-muted-foreground">หักหนี้ {money(debtTotal)}</p></div>
        </div>
      </div>

      <div className="surface-card space-y-3 p-4 sm:p-5">
        <div className="flex items-center gap-2"><Banknote className="h-5 w-5 text-primary" /><h3 className="font-bold">เลือกหนี้ที่จะหักในรอบนี้</h3></div>
        {loading ? <p className="text-sm text-muted-foreground">กำลังโหลดรายการหนี้…</p> : debts.length === 0 ? <p className="text-sm text-muted-foreground">ไม่พบหนี้คงเหลือ ตรวจสอบแท็บ Debts ในสเปรดชีตหนี้</p> : debts.map((debt) => {
          const selection = selections[debt.id] || { enabled: false, type: "fixed" as const, value: 0 };
          const amount = calculateDebtDeduction(grossPay, debt.outstanding, selection.type, selection.value);
          return <div key={debt.id} className="rounded-xl border border-border p-3 space-y-2">
            <label className="flex items-start gap-2"><input type="checkbox" checked={selection.enabled} onChange={(e) => updateSelection(debt.id, { enabled: e.target.checked })} className="mt-1" /><span className="min-w-0 flex-1"><span className="block text-sm font-bold">{debt.creditor || debt.description || debt.id}</span><span className="text-xs text-muted-foreground">คงเหลือ {money(debt.outstanding)}</span></span></label>
            {selection.enabled && <div className="grid grid-cols-2 gap-2">
              <select value={selection.type} onChange={(e) => updateSelection(debt.id, { type: e.target.value as Selection["type"] })} className="rounded-lg border border-border bg-background p-2 text-sm"><option value="fixed">จำนวนเงินคงที่</option><option value="percentage">เปอร์เซ็นต์ของ Gross</option></select>
              <input type="number" min="0" max={selection.type === "percentage" ? 100 : debt.outstanding} step="0.01" value={selection.value} onChange={(e) => updateSelection(debt.id, { value: Math.max(0, Number(e.target.value) || 0) })} className="rounded-lg border border-border bg-background p-2 text-sm" />
              <p className="col-span-2 text-right text-sm font-bold">หักรอบนี้ {money(amount)}</p>
            </div>}
          </div>;
        })}
      </div>

      {error && <p className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"><AlertCircle className="h-4 w-4 shrink-0" />{error}</p>}
      {success && <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm text-emerald-700">{success}</p>}
      <button onClick={() => void submitPayroll()} disabled={saving || loading || !deductions.length} className="w-full rounded-xl bg-primary px-4 py-3 font-bold text-primary-foreground disabled:opacity-50">{saving ? "กำลังบันทึก…" : "ยืนยันรอบค่าแรงและบันทึกการหักหนี้"}</button>
    </section>
  );
}
