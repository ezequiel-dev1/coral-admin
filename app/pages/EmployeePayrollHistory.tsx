"use client";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "../i18n/LanguageProvider";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Eye, Plus } from "lucide-react";
import { Employee, PayrollReceipt, fetchEmployeePayrollReceipts } from "../lib/dynamodb";
import { formatMXN, parseDateStr, saturdayOnOrAfter, weekStartOf } from "../lib/payroll";
import { EmployeePayrollDialog } from "./EmployeePayrollDialog";
function shortDate(dateStr: string): string {
  return parseDateStr(dateStr).toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric" });
}
/** Past weekly pay receipts for one employee, with a way to open any week or add the current one. */
export function EmployeePayrollHistory({ employee }: { employee: Employee }) {
  const { t } = useTranslation();
  const [receipts, setReceipts] = useState<PayrollReceipt[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<{ weekStart: string; weekEnd: string } | null>(null);
  const load = useCallback(async () => {
    try {
      setReceipts(await fetchEmployeePayrollReceipts(employee.id));
      setFailed(false);
    } catch (err) {
      console.error("Failed to fetch payroll history:", err);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [employee.id]);
  useEffect(() => {
    load();
  }, [load]);
  const currentEnd = saturdayOnOrAfter();
  const methodLabel = (r: PayrollReceipt) =>
    r.paymentMethod === "other" && r.paymentMethodOther ? r.paymentMethodOther : t(`employees.pay_${r.paymentMethod}`);
  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">{t("employees.payHistory")}</span>
        <Button type="button" size="sm" onClick={() => setOpen({ weekStart: weekStartOf(currentEnd), weekEnd: currentEnd })}>
          <Plus data-icon="inline-start" />
          {t("employees.addPayment")}
        </Button>
      </div>
      {failed ? (
        <p className="text-sm text-[#E48664]">{t("employees.payHistoryError")}</p>
      ) : loading ? (
        <p className="text-sm text-[var(--text-muted)]">…</p>
      ) : receipts.length === 0 ? (
        <p className="text-sm text-[var(--text-muted)]">{t("employees.noPayments")}</p>
      ) : (
        <div className="max-h-72 overflow-auto rounded-lg border border-[var(--line)]">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("employees.payPeriod")}</TableHead>
                <TableHead className="text-right">{t("employees.daysWorked")}</TableHead>
                <TableHead className="text-right">{t("employees.extraPayShort")}</TableHead>
                <TableHead className="text-right">{t("employees.otherPayShort")}</TableHead>
                <TableHead className="text-right">{t("employees.deductionsShort")}</TableHead>
                <TableHead className="text-right">{t("employees.net")}</TableHead>
                <TableHead>{t("employees.paymentMethod")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {receipts.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap">
                    {shortDate(r.weekStart)} – {shortDate(r.weekEnd)}
                    {r.printedAt && <span className="ml-1 text-xs text-[var(--text-muted)]">· {t("employees.printed")}</span>}
                  </TableCell>
                  <TableCell className="text-right">{r.daysWorked}</TableCell>
                  <TableCell className="text-right">{formatMXN(r.extraPay ?? 0)}</TableCell>
                  <TableCell className="text-right">{formatMXN(r.otherPay)}</TableCell>
                  <TableCell className="text-right">{formatMXN(r.deductions)}</TableCell>
                  <TableCell className="text-right font-medium">{formatMXN(r.net)}</TableCell>
                  <TableCell>{methodLabel(r)}</TableCell>
                  <TableCell>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => setOpen({ weekStart: r.weekStart, weekEnd: r.weekEnd })}
                      aria-label={t("employees.openPayment")}
                      title={t("employees.openPayment")}
                    >
                      <Eye />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <EmployeePayrollDialog employee={open ? employee : null} initialWeek={open ?? undefined} onClose={() => setOpen(null)} onSaved={load} />
    </div>
  );
}
