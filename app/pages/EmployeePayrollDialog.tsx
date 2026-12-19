"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "../i18n/LanguageProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Printer, Save, ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import {
  Employee,
  PayrollReceipt,
  PayrollReceiptInput,
  ReceiptPayMethod,
  PayrollLineItem,
  getPayrollReceipt,
  savePayrollReceipt,
  markPayrollReceiptsPrinted,
  payrollReceiptId,
} from "../lib/dynamodb";
import {
  addDays,
  formatLongDate,
  formatMXN,
  isSaturday,
  round2,
  saturdayOnOrAfter,
  toDateStr,
  weekStartOf,
  workingDaysInRange,
} from "../lib/payroll";
import { PayrollReceiptsPrint } from "./PayrollReceiptsPrint";

type Values = {
  extraHours: string;
  daysWorked: string;
  restDaysPaid: string;
  paymentMethod: ReceiptPayMethod;
  paymentMethodOther: string;
  otherPay: Row[];
  deductions: Row[];
};
/** One amount + description line under Otros Pagos or Descuentos. */
type Row = { amount: string; note: string };
const emptyRow = (): Row => ({ amount: "", note: "" });
const EMPTY: Values = { extraHours: "", daysWorked: "", restDaysPaid: "0", paymentMethod: "cash", paymentMethodOther: "", otherPay: [emptyRow()], deductions: [emptyRow()] };
/** Rows to edit for a saved receipt: the itemised list, or the single legacy amount + note. */
function rowsFrom(items: PayrollLineItem[] | undefined, total: number, note: string): Row[] {
  if (items?.length) return items.map((i) => ({ amount: String(i.amount), note: i.note }));
  return total > 0 ? [{ amount: String(total), note }] : [emptyRow()];
}
/** Rows that carry data, as saved line items. */
function itemsOf(rows: Row[]): PayrollLineItem[] {
  return rows
    .map((r) => ({ amount: amount(r.amount), note: r.note.trim() }))
    .filter((i) => i.amount > 0 || i.note);
}
/** Single text for the printed receipt: the description, or "desc ($amount)" per line when there are several. */
function joinNotes(items: PayrollLineItem[]): string {
  const used = items.filter((i) => i.amount > 0);
  if (used.length <= 1) return used[0]?.note ?? "";
  return used.map((i) => `${i.note} (${formatMXN(i.amount)})`).join("; ");
}

function amount(v: string): number {
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? round2(n) : 0;
}

/** Weekly pay receipt for one employee: Otros Pagos and Descuentos, each with a required description. */
export function EmployeePayrollDialog({
  employee,
  onClose,
}: {
  employee: Employee | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [weekEnd, setWeekEnd] = useState(() => saturdayOnOrAfter());
  const [weekStart, setWeekStart] = useState(() => weekStartOf(saturdayOnOrAfter()));
  const [values, setValues] = useState<Values>(EMPTY);
  const [salary, setSalary] = useState(0);
  const [loadedFor, setLoadedFor] = useState("");
  const [existing, setExisting] = useState<PayrollReceipt | null>(null);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [printList, setPrintList] = useState<PayrollReceipt[] | null>(null);

  const employeeId = employee?.id;
  const employeeSalary = employee?.weeklySalary ?? 0;
  const employeeMethod: ReceiptPayMethod = employee?.paymentMethod ?? "cash";
  const loadKey = employeeId ? `${employeeId}|${weekStart}|${weekEnd}` : "";

  // Load the saved receipt for this employee + week, or start from defaults.
  useEffect(() => {
    if (!employeeId) return;
    let cancelled = false;
    getPayrollReceipt(employeeId, weekStart, weekEnd)
      .catch((err) => {
        console.error("Failed to load payroll receipt:", err);
        return null;
      })
      .then((r) => {
        if (cancelled) return;
        setExisting(r);
        setSalary(r ? r.weeklySalary : employeeSalary);
        setValues(
          r
            ? {
                extraHours: r.extraHours ? String(r.extraHours) : "",
                daysWorked: r.daysWorked !== workingDaysInRange(weekStart, weekEnd) ? String(r.daysWorked) : "",
                restDaysPaid: String(r.restDaysPaid ?? 0),
                paymentMethod: r.paymentMethod,
                paymentMethodOther: r.paymentMethodOther ?? "",
                otherPay: rowsFrom(r.otherPayItems, r.otherPay, r.otherPayNote ?? ""),
                deductions: rowsFrom(r.deductionItems, r.deductions, r.deductionsNote ?? ""),
              }
            : { ...EMPTY, paymentMethod: employeeMethod }
        );
        setTouched(false);
        setMessage("");
        setLoadedFor(`${employeeId}|${weekStart}|${weekEnd}`);
      });
    return () => {
      cancelled = true;
    };
  }, [employeeId, weekStart, weekEnd, employeeSalary, employeeMethod]);

  const otherPayItems = itemsOf(values.otherPay);
  const deductionItems = itemsOf(values.deductions);
  const otherPay = round2(otherPayItems.reduce((sum, i) => sum + i.amount, 0));
  const deductions = round2(deductionItems.reduce((sum, i) => sum + i.amount, 0));
  const extraHours = amount(values.extraHours);
  const extraPay = round2((salary / 40) * 2 * extraHours);
  const net = Math.max(0, round2(salary + extraPay + otherPay - deductions));
  const otherPayMissing = otherPayItems.some((i) => i.amount > 0 && !i.note);
  const deductionsMissing = deductionItems.some((i) => i.amount > 0 && !i.note);
  const ready = loadedFor === loadKey && !!employee;
  const methodMissing = values.paymentMethod === "other" && values.paymentMethodOther.trim() === "";
  const invalid = otherPayMissing || deductionsMissing || methodMissing;
  const defaultDays = workingDaysInRange(weekStart, weekEnd);
  const daysWorked = values.daysWorked === "" ? defaultDays : Math.min(7, amount(values.daysWorked));
  const invalidRange = weekStart > weekEnd;

  const set = (patch: Partial<Values>) => setValues((v) => ({ ...v, ...patch }));

  function buildInput(emp: Employee): PayrollReceiptInput {
    return {
      employeeId: emp.id,
      weekEnd,
      weekStart,
      folio: `RP-${weekEnd.replace(/-/g, "")}-${emp.id.slice(-4)}`,
      employeeName: emp.fullName,
      position: emp.position,
      curp: emp.curp,
      rfc: emp.rfc,
      nss: emp.nss,
      paymentMethod: values.paymentMethod,
      paymentMethodOther: values.paymentMethod === "other" ? values.paymentMethodOther.trim() : "",
      weeklySalary: salary,
      extraHours,
      extraPay,
      daysWorked,
      restDaysPaid: Math.min(7, amount(values.restDaysPaid)),
      otherPay,
      otherPayNote: joinNotes(otherPayItems),
      otherPayItems,
      deductions,
      deductionsNote: joinNotes(deductionItems),
      deductionItems,
      net,
    };
  }

  async function save(): Promise<PayrollReceipt | null> {
    setTouched(true);
    if (!employee || invalid) return null;
    setBusy(true);
    setMessage("");
    try {
      const saved = await savePayrollReceipt(buildInput(employee), existing?.printedAt);
      setExisting(saved);
      return saved;
    } catch (err) {
      console.error("Failed to save payroll receipt:", err);
      setMessage(t("employees.saveError"));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function handleSave() {
    if (await save()) setMessage(t("employees.payrollSaved"));
  }

  /** Step 1: show the filled-in receipt without saving anything. */
  function handlePreview() {
    setTouched(true);
    if (!employee || invalid) return;
    setPrintList([
      {
        ...buildInput(employee),
        id: payrollReceiptId(employee.id, weekStart, weekEnd),
        updatedAt: new Date().toISOString(),
      },
    ]);
  }

  /** Step 2 (from the preview): save, then let the preview open the print dialog. */
  async function confirmFromPreview(): Promise<boolean> {
    const saved = await save();
    if (!saved) return false;
    setPrintList([saved]);
    return true;
  }

  function handleOpenChange(open: boolean) {
    if (open) return;
    setLoadedFor("");
    setExisting(null);
    setMessage("");
    onClose();
  }

  const numClass = "text-right";
  function renderRows(field: "otherPay" | "deductions", label: string, missing: boolean) {
    const rows = values[field];
    const update = (i: number, patch: Partial<Row>) => set({ [field]: rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
    return (
      <fieldset className="grid gap-2 rounded-lg border border-[var(--line)] p-3">
        <legend className="px-1 text-sm font-medium">{label}</legend>
        {rows.map((row, i) => (
          <div key={i} className="grid grid-cols-[130px_minmax(0,1fr)_auto] items-center gap-2">
            <Input
              type="number"
              min={0}
              step="0.01"
              className={numClass}
              placeholder="0.00"
              aria-label={label}
              value={row.amount}
              onChange={(e) => update(i, { amount: e.target.value })}
            />
            <Input
              placeholder={t("employees.descriptionRequired")}
              aria-label={t("employees.description")}
              aria-invalid={touched && missing && amount(row.amount) > 0 && row.note.trim() === ""}
              value={row.note}
              onChange={(e) => update(i, { note: e.target.value })}
            />
            {rows.length > 1 ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t("employees.remove")}
                onClick={() => set({ [field]: rows.filter((_, j) => j !== i) })}
              >
                <X />
              </Button>
            ) : (
              <span className="size-7" />
            )}
          </div>
        ))}
        {touched && missing && <p className="text-xs text-[#E48664]">{t("employees.descriptionNeeded")}</p>}
        <div>
          <Button type="button" variant="outline" size="sm" onClick={() => set({ [field]: [...rows, emptyRow()] })}>
            <Plus data-icon="inline-start" />
            {t("employees.addRow")}
          </Button>
        </div>
      </fieldset>
    );
  }

  return (
    <>
      <Dialog open={!!employee && !printList} onOpenChange={handleOpenChange}>
        <DialogContent className="sm:max-w-xl grid-cols-[minmax(0,1fr)] max-h-[90vh] overflow-y-auto overflow-x-hidden">
          <DialogHeader>
            <DialogTitle>{t("employees.payrollOf", { name: employee?.fullName ?? "" })}</DialogTitle>
          </DialogHeader>

          <div className="grid min-w-0 gap-4 py-2 [&_.grid>*]:min-w-0">
            {isSaturday() && weekEnd === toDateStr(new Date()) && (
              <div className="rounded-lg border border-[#E48664] bg-[#E48664]/10 px-3 py-2 text-sm">
                <strong>{t("employees.paydayTitle")}</strong>
              </div>
            )}

            <div className="flex items-end gap-2" style={{ flexDirection: "row" }}>
              <Button variant="outline" size="icon" onClick={() => { setWeekStart(addDays(weekStart, -7)); setWeekEnd(addDays(weekEnd, -7)); }} aria-label={t("employees.prevWeek")}>
                <ChevronLeft />
              </Button>
              <div className="grid flex-1 grid-cols-2 gap-2">
                <div className="grid gap-1">
                <Label>{t("employees.payPeriodStart")}</Label>
                <Input
                  type="date"
                  value={weekStart}
                  onChange={(e) => e.target.value && setWeekStart(e.target.value)}
                />
                </div>
                <div className="grid gap-1">
                <Label>{t("employees.payPeriodEnd")}</Label>
                <Input type="date" value={weekEnd} onChange={(e) => e.target.value && setWeekEnd(e.target.value)} />
                </div>
              </div>
              <Button variant="outline" size="icon" onClick={() => { setWeekStart(addDays(weekStart, 7)); setWeekEnd(addDays(weekEnd, 7)); }} aria-label={t("employees.nextWeek")}>
                <ChevronRight />
              </Button>
            </div>
            <p className="-mt-2 text-xs text-[var(--text-muted)]">
              {formatLongDate(weekStart)} – {formatLongDate(weekEnd)}
              {existing?.printedAt && <> · {t("employees.printed")}</>}
            </p>
            {invalidRange && <p className="-mt-2 text-xs text-[#E48664]">{t("employees.invalidPayPeriod")}</p>}

            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label>{t("employees.weeklySalary")}</Label>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  className={numClass}
                  value={salary}
                  onChange={(e) => setSalary(amount(e.target.value))}
                />
              </div>
              <div className="grid gap-2">
                <Label>{t("employees.daysWorked")}</Label>
                <Input
                  type="number"
                  min={0}
                  max={7}
                  step="0.5"
                  className={numClass}
                  value={values.daysWorked === "" ? defaultDays : values.daysWorked}
                  onChange={(e) => set({ daysWorked: e.target.value === String(defaultDays) ? "" : e.target.value })}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label>{t("employees.extraHours")}</Label>
                <Input
                  type="number"
                  min={0}
                  step="0.25"
                  className={numClass}
                  value={values.extraHours}
                  onChange={(e) => set({ extraHours: e.target.value })}
                />
              </div>
              <div className="grid gap-2">
                <Label>{t("employees.extraPay")}</Label>
                <Input className={numClass} value={formatMXN(extraPay)} readOnly />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label>{t("employees.restDaysPaid")}</Label>
                <Input
                  type="number"
                  min={0}
                  max={7}
                  step="0.5"
                  className={numClass}
                  value={values.restDaysPaid}
                  onChange={(e) => set({ restDaysPaid: e.target.value })}
                />
              </div>
              <div className="grid gap-2">
                <Label>{t("employees.paymentMethod")}</Label>
                <select
                  className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                  value={values.paymentMethod}
                  onChange={(e) => set({ paymentMethod: e.target.value as ReceiptPayMethod })}
                >
                  <option value="cash">{t("employees.pay_cash")}</option>
                  <option value="transfer">{t("employees.pay_transfer")}</option>
                  <option value="other">{t("employees.pay_other")}</option>
                </select>
              </div>
            </div>
            {values.paymentMethod === "other" && (
              <div className="grid gap-2">
                <Input
                  placeholder={t("employees.descriptionRequired")}
                  aria-label={t("employees.pay_other")}
                  aria-invalid={touched && methodMissing}
                  value={values.paymentMethodOther}
                  onChange={(e) => set({ paymentMethodOther: e.target.value })}
                />
                {touched && methodMissing && <p className="text-xs text-[#E48664]">{t("employees.descriptionNeeded")}</p>}
              </div>
            )}

            {renderRows("otherPay", t("employees.otherPay"), otherPayMissing)}
            {renderRows("deductions", t("employees.deductionsLabel"), deductionsMissing)}
            <div className="flex items-center justify-between rounded-lg bg-[var(--table-head)] px-3 py-2">
              <span className="font-semibold">{t("employees.net")}</span>
              <span className="text-lg font-semibold">{formatMXN(net)}</span>
            </div>
            {message && <p className="text-sm">{message}</p>}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => handleOpenChange(false)}>{t("employees.cancel")}</Button>
            <Button variant="outline" onClick={handleSave} disabled={busy || !ready || invalidRange}>
              <Save data-icon="inline-start" />
              {t("employees.save")}
            </Button>
            <Button onClick={handlePreview} disabled={busy || !ready || invalidRange}>
              <Printer data-icon="inline-start" />
              {t("employees.saveAndPrint")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {printList && (
        <PayrollReceiptsPrint
          receipts={printList}
          onClose={() => setPrintList(null)}
          onConfirm={confirmFromPreview}
          onPrinted={async () => {
            try {
              await markPayrollReceiptsPrinted(printList.map((r) => payrollReceiptId(r.employeeId, r.weekStart, r.weekEnd)));
              setExisting((e) => (e ? { ...e, printedAt: new Date().toISOString() } : e));
            } catch (err) {
              console.error("Failed to mark receipt printed:", err);
            }
          }}
        />
      )}
    </>
  );
}
