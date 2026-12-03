import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const repaymentSchema = z.object({
  debtId: z.string().min(1),
  amount: z.number().positive(),
  deductionType: z.enum(["fixed", "percentage"]),
  rate: z.number().nonnegative(),
});

const payrollSchema = z.object({
  payrollId: z.string().min(8).max(128),
  startDate: z.string(),
  endDate: z.string(),
  grossPay: z.number().nonnegative(),
  existingDeductions: z.number().nonnegative(),
  repayments: z.array(repaymentSchema),
});

function debtApiConfig() {
  const baseUrl = process.env["DEBT_API_BASE_URL"]?.replace(/\/$/, "");
  const apiKey = process.env["WORK_TRACKING_API_KEY"];
  if (!baseUrl || !apiKey) {
    throw new Error("กรุณาตั้งค่า DEBT_API_BASE_URL และ WORK_TRACKING_API_KEY ฝั่ง Server");
  }
  return { baseUrl, apiKey };
}

export const fetchPayrollDebts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const { baseUrl, apiKey } = debtApiConfig();
    const response = await fetch(`${baseUrl}/api/debts`, {
      headers: { "x-work-tracking-api-key": apiKey },
      cache: "no-store",
    });
    if (!response.ok) throw new Error("ไม่สามารถโหลดรายการหนี้ได้");
    return (await response.json()) as {
      success: boolean;
      data: { id: string; creditor: string; description: string; principal: number; outstanding: number }[];
    };
  });

export const confirmPayrollRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => payrollSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { baseUrl, apiKey } = debtApiConfig();
    const supabase = context.supabase;
    const userId = context.userId;
    const debtResponse = await fetch(`${baseUrl}/api/debts`, {
      headers: { "x-work-tracking-api-key": apiKey },
      cache: "no-store",
    });
    if (!debtResponse.ok) throw new Error("ไม่สามารถตรวจสอบยอดหนี้ก่อนบันทึกได้");
    const debtPayload = await debtResponse.json() as {
      data?: { id: string; outstanding: number }[];
    };
    const debtMap = new Map((debtPayload.data || []).map((debt) => [debt.id, debt.outstanding]));
    const seenDebtIds = new Set<string>();
    for (const repayment of data.repayments) {
      if (repayment.deductionType === "percentage" && repayment.rate > 100) throw new Error("เปอร์เซ็นต์หักชำระต้องไม่เกิน 100%");
      if (seenDebtIds.has(repayment.debtId)) throw new Error("ห้ามเลือกหนี้รายการเดิมซ้ำ");
      seenDebtIds.add(repayment.debtId);
      const outstanding = debtMap.get(repayment.debtId);
      if (outstanding === undefined) throw new Error("ไม่พบหนี้ที่เลือกหรือหนี้ถูกปิดแล้ว");
      const expected = Math.min(
        outstanding,
        repayment.deductionType === "percentage"
          ? data.grossPay * repayment.rate / 100
          : repayment.rate,
      );
      if (Math.abs(Math.round(expected * 100) / 100 - repayment.amount) > 0.01) {
        throw new Error("ยอดหักชำระไม่ตรงกับรูปแบบและฐานคำนวณที่เลือก");
      }
    }
    const totalDebtDeductions = data.repayments.reduce((sum, item) => sum + item.amount, 0);
    if (totalDebtDeductions + data.existingDeductions > data.grossPay) {
      throw new Error("ยอดหักรวมเกินรายได้รวม");
    }
    const netPay = Math.max(0, data.grossPay - data.existingDeductions - totalDebtDeductions);

    const { error: insertError } = await supabase.from("payroll_runs").upsert({
      id: data.payrollId,
      user_id: userId,
      start_date: data.startDate,
      end_date: data.endDate,
      gross_pay: data.grossPay,
      existing_deductions: data.existingDeductions,
      debt_deductions: totalDebtDeductions,
      net_pay: netPay,
      deductions: data.repayments,
      status: "processing",
      updated_at: new Date().toISOString(),
    }, { onConflict: "id" });
    if (insertError) throw insertError;

    try {
      for (const repayment of data.repayments) {
        const response = await fetch(`${baseUrl}/api/debts/repayments`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-work-tracking-api-key": apiKey,
          },
          body: JSON.stringify({
            transactionId: `${data.payrollId}_${repayment.debtId}`,
            debtId: repayment.debtId,
            date: data.endDate,
            amount: repayment.amount,
            deductionType: repayment.deductionType,
            rate: repayment.rate,
            grossPay: data.grossPay,
            payrollId: data.payrollId,
            note: `หักชำระจากรอบค่าแรง ${data.startDate} ถึง ${data.endDate}`,
          }),
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({})) as { message?: string };
          throw new Error(body.message || "บันทึกรายการชำระหนี้ไม่สำเร็จ");
        }
      }

      const { error: updateError } = await supabase.from("payroll_runs")
        .update({ status: "completed", updated_at: new Date().toISOString() })
        .eq("id", data.payrollId).eq("user_id", userId);
      if (updateError) throw updateError;
      return { success: true, payrollId: data.payrollId, grossPay: data.grossPay, totalDebtDeductions, netPay };
    } catch (error) {
      await supabase.from("payroll_runs")
        .update({ status: "failed", updated_at: new Date().toISOString() })
        .eq("id", data.payrollId).eq("user_id", userId);
      throw error;
    }
  });
