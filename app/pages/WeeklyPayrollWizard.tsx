"use client";
import { useMemo, useState } from "react";
import { useTranslation } from "../i18n/LanguageProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ChevronLeft, ChevronRight, Printer, SkipForward } from "lucide-react";
import { Employee, PayrollReceipt, markPayrollReceiptsPrinted } from "../lib/dynamodb";
import { formatMXN, round2 } from "../lib/payroll";
import { PayrollFormFields, PayrollWeek, usePayrollForm } from "./PayrollForm";
import { PayrollReceiptsPrint } from "./PayrollReceiptsPrint";
/** Pages printed for each employee: one for the employee, one for the company. */
const COPIES = 2;
type Result = PayrollReceipt | "skipped";
/** One employee's pay form inside the wizard. Remounted for every employee, so each gets fresh state. */
function WizardStep({
  employee,
  index,
  total,
  initialWeek,
  onBack,
  onSkip,
  onSaved,
}: {
  employee: Employee;
  index: number;
  total: number;
  initialWeek?: PayrollWeek;
  onBack: () => void;
  onSkip: (week: PayrollWeek) => void;
  onSaved: (receipt: PayrollReceipt) => void;
}) {
  const { t } = useTranslation();
  const form = usePayrollForm(employee, initialWeek);
  const last = index === total - 1;
  const disabled = form.busy || !form.ready || form.invalidRange;
  async function handleNext() {
    const saved = await form.save();
    if (saved) onSaved(saved);
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("employees.payrollOf", { name: employee.fullName })}</DialogTitle>
        <p className="text-xs text-[var(--text-muted)]">{t("employees.wizardStep", { n: String(index + 1), total: String(total) })}</p>
        <div className="h-1.5 overflow-hidden rounded-full bg-[var(--line)]" aria-hidden>
          <div className="h-full bg-[#E48664] transition-all" style={{ width: `${((index + 1) / total) * 100}%` }} />
        </div>
      </DialogHeader>
      {form.existing && (
        <p className="rounded-lg border border-[#E48664] bg-[#E48664]/10 px-3 py-2 text-xs">{t("employees.wizardExisting")}</p>
      )}
      <PayrollFormFields form={form} />
      <DialogFooter>
        <Button variant="outline" onClick={onBack} disabled={index === 0 || form.busy}>
          <ChevronLeft data-icon="inline-start" />
          {t("employees.wizardBack")}
        </Button>
        <Button variant="outline" onClick={() => onSkip({ weekStart: form.weekStart, weekEnd: form.weekEnd })} disabled={form.busy}>
          <SkipForward data-icon="inline-start" />
          {t("employees.wizardSkip")}
        </Button>
        <Button onClick={handleNext} disabled={disabled}>
          {last ? t("employees.wizardFinish") : t("employees.wizardNext")}
          <ChevronRight data-icon="inline-end" />
        </Button>
      </DialogFooter>
    </>
  );
}
/**
 * Weekly payroll for every active employee, one after another. Each step saves that
 * employee's receipt (so it shows in their Weekly Pay tab); the last screen prints
 * all saved receipts in one document, two copies each.
 */
export function WeeklyPayrollWizard({ open, employees, onClose }: { open: boolean; employees: Employee[]; onClose: () => void }) {
  if (!open) return null;
  return <WizardBody employees={employees} onClose={onClose} />;
}
function WizardBody({ employees, onClose }: { employees: Employee[]; onClose: () => void }) {
  const { t } = useTranslation();
  // Fixed when the wizard opens, so the list does not shift while receipts are saved.
  const steps = useMemo(() => employees.filter((e) => e.active).sort((a, b) => a.fullName.localeCompare(b.fullName)), [employees]);
  const [index, setIndex] = useState(0);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [lastWeek, setLastWeek] = useState<PayrollWeek | undefined>(undefined);
  const [printList, setPrintList] = useState<PayrollReceipt[] | null>(null);
  /** True while fixing one employee from the summary, so saving returns to the summary. */
  const [fromSummary, setFromSummary] = useState(false);
  const current = steps[index];
  const saved = steps.flatMap((e) => (typeof results[e.id] === "object" ? [results[e.id] as PayrollReceipt] : []));
  const totalNet = round2(saved.reduce((sum, r) => sum + r.net, 0));
  function weekOf(employee: Employee): PayrollWeek | undefined {
    const r = results[employee.id];
    return typeof r === "object" ? { weekStart: r.weekStart, weekEnd: r.weekEnd } : lastWeek;
  }
  function advance(employee: Employee, result: Result, week: PayrollWeek) {
    setResults((r) => ({ ...r, [employee.id]: result }));
    setLastWeek(week);
    setIndex((i) => (fromSummary ? steps.length : i + 1));
    setFromSummary(false);
  }
  return (
    <>
      <Dialog open={!printList} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="sm:max-w-xl grid-cols-[minmax(0,1fr)] max-h-[90vh] overflow-y-auto overflow-x-hidden">
          {steps.length === 0 ? (
            <>
              <DialogHeader>
                <DialogTitle>{t("employees.weeklyPayroll")}</DialogTitle>
              </DialogHeader>
              <p className="text-sm">{t("employees.wizardEmpty")}</p>
              <DialogFooter>
                <Button variant="outline" onClick={onClose}>{t("employees.close")}</Button>
              </DialogFooter>
            </>
          ) : current ? (
            <WizardStep
              key={current.id}
              employee={current}
              index={index}
              total={steps.length}
              initialWeek={weekOf(current)}
              onBack={() => setIndex((i) => Math.max(0, i - 1))}
              onSkip={(week) => advance(current, "skipped", week)}
              onSaved={(receipt) => advance(current, receipt, { weekStart: receipt.weekStart, weekEnd: receipt.weekEnd })}
            />
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>{t("employees.wizardSummary")}</DialogTitle>
              </DialogHeader>
              <ul className="grid gap-1 text-sm">
                {steps.map((e, i) => {
                  const r = results[e.id];
                  return (
                    <li key={e.id} className="flex items-center gap-2 border-b border-[var(--line)] py-1.5">
                      <span className="min-w-0 flex-1 truncate">{e.fullName}</span>
                      {typeof r === "object" ? (
                        <span className="font-medium">{formatMXN(r.net)}</span>
                      ) : (
                        <span className="text-xs text-[var(--text-muted)]">{t("employees.wizardSkipped")}</span>
                      )}
                      <Button variant="ghost" size="sm" onClick={() => { setFromSummary(true); setIndex(i); }}>{t("employees.wizardEdit")}</Button>
                    </li>
                  );
                })}
              </ul>
              <div className="flex items-center justify-between rounded-lg bg-[var(--table-head)] px-3 py-2">
                <span className="font-semibold">{t("employees.wizardTotal")}</span>
                <span className="text-lg font-semibold">{formatMXN(totalNet)}</span>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setIndex(steps.length - 1)}>
                  <ChevronLeft data-icon="inline-start" />
                  {t("employees.wizardBack")}
                </Button>
                <Button variant="outline" onClick={onClose}>{t("employees.close")}</Button>
                <Button onClick={() => setPrintList(saved)} disabled={saved.length === 0}>
                  <Printer data-icon="inline-start" />
                  {t("employees.wizardPrint", { copies: String(COPIES) })}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
      {printList && (
        <PayrollReceiptsPrint
          receipts={printList}
          copies={COPIES}
          confirmLabel="Imprimir"
          onClose={() => setPrintList(null)}
          onConfirm={async () => true}
          onPrinted={async () => {
            try {
              await markPayrollReceiptsPrinted(printList.map((r) => r.id));
              const printedAt = new Date().toISOString();
              setResults((prev) =>
                Object.fromEntries(Object.entries(prev).map(([id, r]) => [id, typeof r === "object" ? { ...r, printedAt } : r]))
              );
            } catch (err) {
              console.error("Failed to mark receipts printed:", err);
            }
          }}
        />
      )}
    </>
  );
}
