import type { WorkLog } from "@/lib/work-log";

export type DebtDeduction = {
  debtId: string;
  creditor: string;
  outstanding: number;
  type: "fixed" | "percentage";
  value: number;
  amount: number;
};

export function grossPayForLogs(logs: WorkLog[], startDate: string, endDate: string) {
  return logs
    .filter((log) => log.checkOutTime && log.date >= startDate && log.date <= endDate)
    .reduce(
      (sum, log) =>
        sum +
        (log.baseWage || 0) +
        (log.otIncome || 0) +
        (log.travelCost || 0) +
        (log.foodCost || 0) +
        (log.otherIncome || 0),
      0,
    );
}

export function calculateDebtDeduction(
  grossPay: number,
  outstanding: number,
  type: "fixed" | "percentage",
  value: number,
) {
  const requested = type === "percentage" ? (grossPay * value) / 100 : value;
  return Math.max(0, Math.min(outstanding, Math.round(requested * 100) / 100));
}

export function calculateNetPay(grossPay: number, existingDeductions: number, debtDeductions: number) {
  return Math.max(0, Math.round((grossPay - existingDeductions - debtDeductions) * 100) / 100);
}
