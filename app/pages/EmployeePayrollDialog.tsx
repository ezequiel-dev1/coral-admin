"use client";
import { useState } from "react";
import { useTranslation } from "../i18n/LanguageProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Printer, Save } from "lucide-react";
import { Employee, PayrollReceipt, markPayrollReceiptsPrinted, payrollReceiptId } from "../lib/dynamodb";
import { PayrollFormFields, PayrollWeek, usePayrollForm } from "./PayrollForm";
import { PayrollReceiptsPrint } from "./PayrollReceiptsPrint";
/** Weekly pay receipt for one employee: Otros Pagos and Descuentos, each with a required description. */
export function EmployeePayrollDialog({
  employee,
  onClose,
  initialWeek,
  onSaved,
}: {
  employee: Employee | null;
  onClose: () => void;
  /** Pay period to open on. Defaults to the current week. */
  initialWeek?: PayrollWeek;
  /** Called after a receipt is saved or marked printed. */
  onSaved?: () => void;
}) {
  const { t } = useTranslation();
  const form = usePayrollForm(employee, initialWeek, onSaved);
  const [printList, setPrintList] = useState<PayrollReceipt[] | null>(null);
  async function handleSave() {
    if (await form.save()) form.setMessage(t("employees.payrollSaved"));
  }
  /** Step 1: show the filled-in receipt without saving anything. */
  function handlePreview() {
    const receipt = form.preview();
    if (receipt) setPrintList([receipt]);
  }
  /** Step 2 (from the preview): save, then let the preview open the print dialog. */
  async function confirmFromPreview(): Promise<boolean> {
    const saved = await form.save();
    if (!saved) return false;
    setPrintList([saved]);
    return true;
  }
  function handleOpenChange(open: boolean) {
    if (open) return;
    form.reset();
    onClose();
  }
  const disabled = form.busy || !form.ready || form.invalidRange;
  return (
    <>
      <Dialog open={!!employee && !printList} onOpenChange={handleOpenChange}>
        <DialogContent className="sm:max-w-xl grid-cols-[minmax(0,1fr)] max-h-[90vh] overflow-y-auto overflow-x-hidden">
          <DialogHeader>
            <DialogTitle>{t("employees.payrollOf", { name: employee?.fullName ?? "" })}</DialogTitle>
          </DialogHeader>
          <PayrollFormFields form={form} />
          <DialogFooter>
            <Button variant="outline" onClick={() => handleOpenChange(false)}>{t("employees.cancel")}</Button>
            <Button variant="outline" onClick={handleSave} disabled={disabled}>
              <Save data-icon="inline-start" />
              {t("employees.save")}
            </Button>
            <Button onClick={handlePreview} disabled={disabled}>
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
              form.markPrinted();
              onSaved?.();
            } catch (err) {
              console.error("Failed to mark receipt printed:", err);
            }
          }}
        />
      )}
    </>
  );
}
