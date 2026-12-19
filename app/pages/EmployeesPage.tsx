"use client";

import { useState, useEffect, useMemo } from "react";
import { useTranslation } from "../i18n/LanguageProvider";
import { CoralDataGrid, ColumnDef } from "@/components/ui/data-grid";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { AlertTriangle, Plus, Pencil, Paperclip, Banknote, Eye, ExternalLink, X } from "lucide-react";
import {
  fetchEmployees,
  createEmployee,
  ensureBadgeIds,
  updateEmployee,
  Employee,
  EmployeeInput,
  EmployeeDocument,
  EmployeeDocumentType,
  EmergencyContact,
} from "../lib/dynamodb";
import { uploadEmployeeDocument, getObjectUrl } from "../lib/receipts";
import { formatMXN, toDateStr } from "../lib/payroll";
import { MEXICO_BANKS, emptyBankAccount, bankFromClabe, bankAccountError } from "../lib/bankAccount";
import { getMissingDocuments } from "../lib/employeeDocs";
import { EmployeeDocumentsViewer } from "./EmployeeDocumentsViewer";
import { EmployeePayrollHistory } from "./EmployeePayrollHistory";
import { EmployeeBadge } from "./EmployeeBadge";
import { WeeklyPayrollWizard } from "./WeeklyPayrollWizard";
import { EmployeePhotoField } from "./EmployeePhotoField";

const DOC_TYPES: EmployeeDocumentType[] = [
  "actaNacimiento",
  "cedulaProfesional",
  "certificadoEstudios",
  "comprobanteDomicilio",
  "constanciaSituacionFiscal",
  "contactosEmergencia",
  "curp",
  "ine",
  "manifestacionActividadAdicional",
  "numeroSeguroSocial",
  "solicitudEmpleo",
];

type EmployeeTab = "general" | "contacts" | "documents" | "payroll" | "badge";
const EMPLOYEE_TABS: { key: EmployeeTab; label: string }[] = [
  { key: "general", label: "employees.tabGeneral" },
  { key: "contacts", label: "employees.tabContacts" },
  { key: "documents", label: "employees.tabDocuments" },
  { key: "payroll", label: "employees.tabPayroll" },
  { key: "badge", label: "employees.tabBadge" },
];
const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function emptyForm(): EmployeeInput {
  return {
    fullName: "",
    employeeNumber: "",
    position: "",
    phone: "",
    email: "",
    address: "",
    emergencyContacts: [],
    curp: "",
    rfc: "",
    nss: "",
    hireDate: toDateStr(new Date()),
    weeklySalary: 0,
    paymentMethod: "cash",
    bankAccount: emptyBankAccount(),
    active: true,
    notes: "",
    documents: [],
  };
}

type PendingDoc = { file: File; type: EmployeeDocumentType };

function num(v: string): number {
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function EmployeesPage() {
  const { t } = useTranslation();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);

  const [showModal, setShowModal] = useState(false);
  const [dialogTab, setDialogTab] = useState<EmployeeTab>("general");
  /** The dialog opens read-only for existing employees; "Edit" unlocks it. */
  const [readOnly, setReadOnly] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [form, setForm] = useState<EmployeeInput>(emptyForm());
  const [pending, setPending] = useState<PendingDoc[]>([]);
  const [pendingPhoto, setPendingPhoto] = useState<File | null>(null);
  const [newDocType, setNewDocType] = useState<EmployeeDocumentType>("ine");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [viewing, setViewing] = useState<Employee | null>(null);
  const [missingFor, setMissingFor] = useState<Employee | null>(null);
  const [showAllMissing, setShowAllMissing] = useState(false);
  const [mobileSearch, setMobileSearch] = useState("");

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setLoading(true);
    try {
      setEmployees(await ensureBadgeIds(await fetchEmployees()));
    } catch (err) {
      console.error("Failed to fetch employees:", err);
    } finally {
      setLoading(false);
    }
  }

  function openCreate() {
    setReadOnly(false);
    setEditing(null);
    setForm(emptyForm());
    setPending([]);
    setPendingPhoto(null);
    setError("");
    setDialogTab("general");
    setShowModal(true);
  }

  function openView(e: Employee) {
    setReadOnly(true);
    setEditing(e);
    const { id: _id, createdAt: _createdAt, ...rest } = e;
    void _id;
    void _createdAt;
    setForm({ ...rest, documents: [...(e.documents ?? [])] });
    setPending([]);
    setPendingPhoto(null);
    setError("");
    setDialogTab("general");
    setShowModal(true);
  }

  const bank = form.bankAccount ?? emptyBankAccount();
  const bankError = bankAccountError(bank);
  const employeeNumber = form.employeeNumber ?? "";
  const employeeNumberFormatError = employeeNumber !== "" && !/^\d{4}$/.test(employeeNumber);
  const employeeNumberTaken =
    employeeNumber !== "" && employees.some((e) => e.id !== editing?.id && (e.employeeNumber ?? "") === employeeNumber);
  const canSave =
    form.fullName.trim() !== "" && form.weeklySalary >= 0 && !bankError && !employeeNumberFormatError && !employeeNumberTaken;
  function setBank(patch: Partial<typeof bank>) {
    const next = { ...bank, ...patch };
    if ("number" in patch) {
      next.number = next.number.replace(/\D/g, "");
      // The bank is chosen from the first three digits of the CLABE.
      next.bank = bankFromClabe(next.number) || next.bank;
    }
    set("bankAccount", next);
  }

  async function handleSave() {
    if (!canSave) return;
    setSaving(true);
    setError("");
    try {
      const payload: EmployeeInput = {
        ...form,
        fullName: form.fullName.trim(),
        position: form.position.trim(),
        email: form.email.trim(),
        curp: form.curp.trim().toUpperCase(),
        rfc: form.rfc.trim().toUpperCase(),
        // Drop blank rows left behind by "Add contact".
        emergencyContacts: form.emergencyContacts
          .map((c) => ({ name: c.name.trim(), relationship: c.relationship.trim(), phone: c.phone.trim() }))
          .filter((c) => c.name || c.phone),
      };
      // Save first (to get an id), then upload the staged documents.
      let saved: Employee;
      if (editing) {
        saved = { ...editing, ...payload };
        await updateEmployee(saved);
      } else {
        saved = await createEmployee(payload);
      }
      if (pending.length > 0 || pendingPhoto) {
        const uploaded: EmployeeDocument[] = [];
        for (const p of pending) {
          const key = await uploadEmployeeDocument(saved.id, p.file);
          uploaded.push({
            key,
            name: p.file.name,
            contentType: p.file.type || "application/octet-stream",
            type: p.type,
            uploadedAt: new Date().toISOString(),
          });
        }
        const photoKey = pendingPhoto ? await uploadEmployeeDocument(saved.id, pendingPhoto) : saved.photoKey;
        await updateEmployee({ ...saved, photoKey, documents: [...saved.documents, ...uploaded] });
      }
      setShowModal(false);
      await load();
    } catch (err) {
      console.error("Failed to save employee:", err);
      setError(t("employees.saveError"));
    } finally {
      setSaving(false);
    }

  }

  async function openDocument(doc: EmployeeDocument) {
    try {
      window.open(await getObjectUrl(doc.key), "_blank", "noopener");
    } catch (err) {
      console.error("Failed to open document:", err);
    }
  }

  const columns: ColumnDef<Employee, unknown>[] = useMemo(
    () => [
      {
        id: "actions",
        header: "",
        size: 64,
        enableResizing: false,
        cell: ({ row }) => (
          <div className="flex gap-1">
            <Button
              variant="ghost"
              size="icon-lg"
              onClick={() => openView(row.original)}
              aria-label={t("employees.viewItem")}
              title={t("employees.viewItem")}
            >
              <Eye className="size-5" />
            </Button>
          </div>
        ),
      },
      { accessorKey: "employeeNumber", header: t("employees.employeeNumber"), size: 110, cell: ({ getValue }) => (getValue() as string) || "—" },
      { accessorKey: "fullName", header: t("employees.fullName"), size: 220 },
      { accessorKey: "position", header: t("employees.position"), size: 160, meta: { filterVariant: "checkbox" } },
      {
        accessorKey: "weeklySalary",
        header: t("employees.weeklySalary"),
        size: 140,
        cell: ({ getValue }) => formatMXN(Number(getValue()) || 0),
      },
      {
        accessorKey: "paymentMethod",
        header: t("employees.paymentMethod"),
        size: 130,
        meta: { filterVariant: "checkbox", filterLabel: (v: string) => t(`employees.pay_${v}`) },
        cell: ({ getValue }) => t(`employees.pay_${getValue() as string}`),
      },
      { accessorKey: "phone", header: t("employees.phone"), size: 140 },
      {
        id: "documents",
        header: t("employees.documents"),
        size: 110,
        cell: ({ row }) => {
          const count = row.original.documents?.length ?? 0;
          const missing = getMissingDocuments(row.original);
          return (
            <span className="inline-flex items-center gap-1">
              <Paperclip size={14} />
              {count}
              {missing.length > 0 && (
                <button
                  type="button"
                  className="inline-flex items-center gap-0.5 text-amber-600 hover:text-amber-700 cursor-pointer"
                  onClick={() => setMissingFor(row.original)}
                  aria-label={t("employees.missingDocs")}
                  title={t("employees.missingDocs")}
                >
                  <AlertTriangle size={14} />
                  {missing.length}
                </button>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={count === 0}
                onClick={() => setViewing(row.original)}
                aria-label={t("employees.viewDocuments")}
                title={t("employees.viewDocuments")}
              >
                <Eye />
              </Button>
            </span>
          );
        },
      },
      {
        accessorKey: "active",
        header: t("employees.status"),
        size: 110,
        meta: { filterVariant: "checkbox", filterLabel: (v: string) => t(v === "true" ? "employees.active" : "employees.inactive") },
        cell: ({ getValue }) => (
          <Badge variant={getValue() ? "secondary" : "outline"}>
            {getValue() ? t("employees.active") : t("employees.inactive")}
          </Badge>
        ),
      },
    ],
    [t]
  );

  const set = <K extends keyof EmployeeInput>(k: K, v: EmployeeInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const mobileEmployees = employees.filter((employee) => {
    const query = mobileSearch.trim().toLocaleLowerCase();
    return !query || [employee.fullName, employee.employeeNumber ?? "", employee.badgeId ?? "", employee.position, employee.phone].some((value) => value.toLocaleLowerCase().includes(query));
  });

  return (
    <div className="page">
      <div className="page-header flex items-center justify-between">
        <div>
          <h1>{t("employees.title")}</h1>
          <p className="page-subtitle">{t("employees.subtitle")}</p>
        </div>
        <div className="flex items-center gap-2" style={{ flexDirection: "row" }}>
          <Button variant="outline" onClick={() => setShowAllMissing(true)}>
            <AlertTriangle data-icon="inline-start" />
            {t("employees.missingDocsButton")}
          </Button>
          <Button variant="outline" onClick={() => setWizardOpen(true)}>
            <Banknote data-icon="inline-start" />
            {t("employees.weeklyPayroll")}
          </Button>
          <Button onClick={openCreate}>
            <Plus data-icon="inline-start" />
            {t("employees.addItem")}
          </Button>
        </div>
      </div>

      <div className="employees-desktop-grid">
        <CoralDataGrid
          data={employees}
          columns={columns}
          loading={loading}
          height={650}
          defaultPageSize={100}
          defaultSorting={[{ id: "fullName", desc: false }]}
        />
      </div>

      <section className="employees-mobile-list" aria-label={t("employees.title")}>
        <Input
          type="search"
          value={mobileSearch}
          onChange={(event) => setMobileSearch(event.target.value)}
          placeholder={t("employees.search")}
          aria-label={t("employees.search")}
        />
        {loading ? (
          <p className="employees-mobile-empty">{t("employees.loading")}</p>
        ) : mobileEmployees.length === 0 ? (
          <p className="employees-mobile-empty">{t("employees.noEmployees")}</p>
        ) : (
          <div className="employees-mobile-cards">
            {mobileEmployees.map((employee) => {
              const documentCount = employee.documents?.length ?? 0;
              const missingDocs = getMissingDocuments(employee);
              return (
                <article key={employee.id} className="employee-mobile-card">
                  <div className="employee-mobile-card-head">
                    <div>
                      <h2>{employee.fullName}</h2>
                      <p>{employee.position || t("employees.noPosition")}</p>
                    </div>
                    <Badge variant={employee.active ? "secondary" : "outline"}>
                      {employee.active ? t("employees.active") : t("employees.inactive")}
                    </Badge>
                  </div>
                  <dl className="employee-mobile-details">
                    <div><dt>{t("employees.employeeNumber")}</dt><dd>{employee.employeeNumber || "—"}</dd></div>
                    <div><dt>{t("employees.weeklySalary")}</dt><dd>{formatMXN(employee.weeklySalary)}</dd></div>
                    <div><dt>{t("employees.paymentMethod")}</dt><dd>{t(`employees.pay_${employee.paymentMethod}`)}</dd></div>
                    <div><dt>{t("employees.phone")}</dt><dd>{employee.phone || "—"}</dd></div>
                    <div><dt>{t("employees.documents")}</dt><dd>{documentCount}</dd></div>
                    {missingDocs.length > 0 && (
                      <div
                        className="text-amber-600 cursor-pointer"
                        role="button"
                        tabIndex={0}
                        onClick={() => setMissingFor(employee)}
                        onKeyDown={(e) => e.key === "Enter" && setMissingFor(employee)}
                      >
                        <dt>{t("employees.missingDocs")}</dt>
                        <dd>{missingDocs.length}</dd>
                      </div>
                    )}
                  </dl>
                  <div className="employee-mobile-actions">
                    <Button variant="outline" disabled={documentCount === 0} onClick={() => setViewing(employee)}>
                      <Eye data-icon="inline-start" />
                      {t("employees.viewDocuments")}
                    </Button>
                    <Button variant="outline" onClick={() => openView(employee)}>
                      <Eye data-icon="inline-start" />
                      {t("employees.viewItem")}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>


      <EmployeeDocumentsViewer employee={viewing} onClose={() => setViewing(null)} />


      <Dialog open={!!missingFor} onOpenChange={(o) => !o && setMissingFor(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t("employees.missingDocs")}
              {missingFor ? `: ${missingFor.fullName}` : ""}
            </DialogTitle>
          </DialogHeader>
          <ul className="list-disc pl-5 space-y-1">
            {(missingFor ? getMissingDocuments(missingFor) : []).map((m) => (
              <li key={m}>{t(`employees.doc_${m}`)}</li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>

      <Dialog open={showAllMissing} onOpenChange={setShowAllMissing}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("employees.missingDocsButton")}</DialogTitle>
          </DialogHeader>
          {(() => {
            const rows = employees
              .map((e) => ({ e, missing: getMissingDocuments(e) }))
              .filter((r) => r.missing.length > 0);
            if (rows.length === 0) return <p className="text-sm text-muted-foreground">{t("employees.noMissingDocs")}</p>;
            return (
              <ul className="space-y-4">
                {rows.map(({ e, missing }) => (
                  <li key={e.id}>
                    <div className="flex items-center gap-2 font-medium">
                      {e.fullName}
                      {!e.active && <Badge variant="outline">{t("employees.inactive")}</Badge>}
                    </div>
                    <ul className="list-disc pl-5 text-sm">
                      {missing.map((m) => (
                        <li key={m}>{t(`employees.doc_${m}`)}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            );
          })()}
        </DialogContent>
      </Dialog>
      <WeeklyPayrollWizard open={wizardOpen} employees={employees} onClose={() => setWizardOpen(false)} />
      <Dialog open={showModal} onOpenChange={setShowModal}>
        <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto overflow-x-hidden grid-cols-[minmax(0,1fr)]">
          <DialogHeader>
            <DialogTitle>{!editing ? t("employees.addItem") : readOnly ? t("employees.viewItem") : t("employees.editItem")}</DialogTitle>
          </DialogHeader>
          <div className="grid min-w-0 gap-4 py-2 [&_.grid>*]:min-w-0">
            <fieldset disabled={readOnly} className="grid min-w-0 items-start gap-4 sm:grid-cols-[9rem_minmax(0,1fr)]">
              <EmployeePhotoField
                photoKey={form.photoKey}
                pendingFile={pendingPhoto}
                onChange={(file) => {
                  setPendingPhoto(file);
                  if (!file) set("photoKey", undefined);
                }}
              />
              <div className="grid min-w-0 content-start gap-4">
                <div className="grid grid-cols-4 gap-4">
                  <div className="grid content-start gap-2">
                    <Label>{t("employees.fullName")}</Label>
                    <Input value={form.fullName} onChange={(e) => set("fullName", e.target.value)} />
                  </div>
                  <div className="grid content-start gap-2">
                    <Label>{t("employees.position")}</Label>
                    <Input value={form.position} onChange={(e) => set("position", e.target.value)} />
                  </div>
                  <div className="grid content-start gap-2">
                    <Label>{t("employees.employeeNumber")}</Label>
                    <Input
                      value={employeeNumber}
                      onChange={(e) => set("employeeNumber", e.target.value.replace(/\D/g, "").slice(0, 4))}
                      inputMode="numeric"
                      maxLength={4}
                      placeholder="0000"
                      aria-invalid={employeeNumberFormatError || employeeNumberTaken}
                    />
                    {(employeeNumberFormatError || employeeNumberTaken) && (
                      <p className="text-xs text-destructive">
                        {employeeNumberTaken ? t("employees.employeeNumberTaken") : t("employees.employeeNumberInvalid")}
                      </p>
                    )}
                  </div>
                  <div className="grid content-start gap-2">
                    <Label>{t("employees.status")}</Label>
                    <label className="flex h-8 items-center gap-2 text-sm">
                      <input type="checkbox" checked={form.active} onChange={(e) => set("active", e.target.checked)} />
                      {t("employees.active")}
                    </label>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-4">
                  <div className="grid gap-2">
                    <Label>{t("employees.hireDate")}</Label>
                    <Input type="date" value={form.hireDate} onChange={(e) => set("hireDate", e.target.value)} />
                  </div>
                  <div className="grid gap-2">
                    <Label>{t("employees.weeklySalary")}</Label>
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      value={form.weeklySalary}
                      onChange={(e) => set("weeklySalary", num(e.target.value))}
                    />
                  </div>
                  <div className="grid content-start gap-2">
                    <Label>{t("employees.badgeId")}</Label>
                    <Input
                      value={editing?.badgeId ?? ""}
                      readOnly
                      placeholder={t("employees.badgeIdPending")}
                      className="font-mono"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-4">
                  <div className="grid gap-2">
                    <Label>{t("employees.paymentMethod")}</Label>
                    <select
                      className={selectClass}
                      value={form.paymentMethod}
                      onChange={(e) => set("paymentMethod", e.target.value as Employee["paymentMethod"])}
                    >
                      <option value="cash">{t("employees.pay_cash")}</option>
                      <option value="transfer">{t("employees.pay_transfer")}</option>
                    </select>
                  </div>
                  <div className="grid content-start gap-2">
                    <Label>{t("employees.bank")}</Label>
                    <select className={selectClass} value={bank.bank} onChange={(e) => setBank({ bank: e.target.value })}>
                      <option value="">{t("employees.bankSelect")}</option>
                      {MEXICO_BANKS.map((b) => (
                        <option key={b.prefix} value={b.prefix}>{b.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="grid content-start gap-2">
                    <Label>CLABE</Label>
                    <Input
                      inputMode="numeric"
                      maxLength={18}
                      placeholder={t("employees.clabePlaceholder")}
                      value={bank.number}
                      onChange={(e) => setBank({ number: e.target.value })}
                    />
                  </div>
                </div>
                {bankError && <p className="text-sm text-destructive">{t(`employees.${bankError}`)}</p>}
              </div>
            </fieldset>
            <hr className="border-t border-[var(--line)]" />
            <div role="tablist" className="flex gap-2">
              {EMPLOYEE_TABS.filter((tab) => (tab.key !== "payroll" || editing) && (tab.key !== "badge" || editing?.photoKey)).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={dialogTab === tab.key}
                  onClick={() => setDialogTab(tab.key)}
                  className={`rounded-lg border px-4 py-1.5 text-sm font-medium transition-colors ${
                    dialogTab === tab.key
                      ? "border-ring bg-muted text-foreground"
                      : "border-input text-muted-foreground hover:bg-muted/50"
                  }`}
                >
                  {t(tab.label)}
                </button>
              ))}
            </div>
            {/* All panels share one grid cell so the dialog keeps the height of the tallest tab. */}
            <div className="grid">
            <fieldset disabled={readOnly} role="tabpanel" aria-hidden={dialogTab !== "general"} className={`col-start-1 row-start-1 grid min-w-0 content-start gap-4 ${dialogTab === "general" ? "" : "invisible"}`}>
              <div className="grid grid-cols-3 gap-4">
                <div className="grid gap-2">
                  <Label>CURP</Label>
                  <Input maxLength={18} value={form.curp} onChange={(e) => set("curp", e.target.value)} />
                </div>
                <div className="grid gap-2">
                  <Label>RFC</Label>
                  <Input maxLength={13} value={form.rfc} onChange={(e) => set("rfc", e.target.value)} />
                </div>
                <div className="grid gap-2">
                  <Label>NSS</Label>
                  <Input maxLength={11} value={form.nss} onChange={(e) => set("nss", e.target.value)} />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-4">
                <div className="grid gap-2">
                  <Label>{t("employees.phone")}</Label>
                  <Input type="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} />
                </div>
                <div className="col-span-2 grid gap-2">
                  <Label>{t("employees.email")}</Label>
                  <Input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} />
                </div>
              </div>
              <div className="grid gap-2">
                <Label>{t("employees.address")}</Label>
                <Input value={form.address} onChange={(e) => set("address", e.target.value)} />
              </div>

              <div className="grid gap-2">
                <Label>{t("employees.notes")}</Label>
                <textarea
                  className="w-full min-h-[70px] rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 resize-y"
                  value={form.notes}
                  onChange={(e) => set("notes", e.target.value)}
                />
              </div>
            </fieldset>
            <fieldset disabled={readOnly} role="tabpanel" aria-hidden={dialogTab !== "contacts"} className={`col-start-1 row-start-1 grid min-w-0 content-start gap-4 ${dialogTab === "contacts" ? "" : "invisible"}`}>
              <div className="grid gap-2">
                <div className="flex items-center justify-between">
                  <Label className="mb-0">{t("employees.emergencyContacts")}</Label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => set("emergencyContacts", [...form.emergencyContacts, { name: "", relationship: "", phone: "" }])}
                  >
                    <Plus data-icon="inline-start" />
                    {t("employees.addContact")}
                  </Button>
                </div>
                {form.emergencyContacts.length === 0 && (
                  <p className="text-xs text-[var(--text-muted)]">{t("employees.noContacts")}</p>
                )}
                {form.emergencyContacts.map((c, i) => {
                  const update = (patch: Partial<EmergencyContact>) =>
                    set("emergencyContacts", form.emergencyContacts.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                  return (
                    <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
                      <Input
                        placeholder={t("employees.contactName")}
                        aria-label={t("employees.contactName")}
                        value={c.name}
                        onChange={(e) => update({ name: e.target.value })}
                      />
                      <Input
                        placeholder={t("employees.relationship")}
                        aria-label={t("employees.relationship")}
                        value={c.relationship}
                        onChange={(e) => update({ relationship: e.target.value })}
                      />
                      <Input
                        type="tel"
                        placeholder={t("employees.phone")}
                        aria-label={t("employees.phone")}
                        value={c.phone}
                        onChange={(e) => update({ phone: e.target.value })}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => set("emergencyContacts", form.emergencyContacts.filter((_, j) => j !== i))}
                        aria-label={t("employees.remove")}
                      >
                        <X />
                      </Button>
                    </div>
                  );
                })}
              </div>
            </fieldset>
            <div role="tabpanel" aria-hidden={dialogTab !== "documents"} className={`col-start-1 row-start-1 grid content-start gap-4 ${dialogTab === "documents" ? "" : "invisible"}`}>
              <div className="grid gap-2">
                <Label>{t("employees.documents")}</Label>
                <ul className="grid gap-1 text-sm">
                  {form.documents.map((d) => (
                    <li key={d.key} className="flex items-center gap-2">
                      <Badge variant="secondary" className="shrink-0">{t(`employees.doc_${d.type}`)}</Badge>
                      <span className="min-w-0 flex-1 truncate" title={d.name}>{d.name}</span>
                      <Button variant="ghost" size="icon-sm" className="shrink-0" onClick={() => openDocument(d)} aria-label={t("employees.open")}>
                        <ExternalLink />
                      </Button>
                      {!readOnly && (
                        <Button
                        variant="ghost"
                        size="icon-sm"
                        className="shrink-0"
                        onClick={() => set("documents", form.documents.filter((x) => x.key !== d.key))}
                        aria-label={t("employees.remove")}
                      >
                        <X />
                      </Button>
                      )}
                    </li>
                  ))}
                  {pending.map((p, i) => (
                    <li key={`${p.file.name}-${i}`} className="flex items-center gap-2">
                      <Badge variant="outline" className="shrink-0">{t(`employees.doc_${p.type}`)}</Badge>
                      <span className="min-w-0 flex-1 truncate" title={p.file.name}>{p.file.name}</span>
                      <span className="shrink-0 text-xs text-[var(--text-muted)]">{t("employees.pendingUpload")}</span>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="shrink-0"
                        onClick={() => setPending(pending.filter((_, j) => j !== i))}
                        aria-label={t("employees.remove")}
                      >
                        <X />
                      </Button>
                    </li>
                  ))}
                </ul>
                {!readOnly && (
                <div className="flex items-center gap-2" style={{ flexDirection: "row" }}>
                  <select
                    className={selectClass}
                    style={{ width: "auto" }}
                    value={newDocType}
                    onChange={(e) => setNewDocType(e.target.value as EmployeeDocumentType)}
                    aria-label={t("employees.docType")}
                  >
                    {DOC_TYPES.map((d) => (
                      <option key={d} value={d}>{t(`employees.doc_${d}`)}</option>
                    ))}
                  </select>
                  <Input
                    className="min-w-0 flex-1"
                    type="file"
                    accept="image/*,application/pdf"
                    multiple
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      setPending((p) => [...p, ...files.map((file) => ({ file, type: newDocType }))]);
                      e.target.value = "";
                    }}
                  />
                </div>
                )}
              </div>

            </div>
            {editing?.photoKey && (
              <div role="tabpanel" aria-hidden={dialogTab !== "badge"} className={`col-start-1 row-start-1 grid min-w-0 content-start gap-4 ${dialogTab === "badge" ? "" : "invisible"}`}>
                <EmployeeBadge employee={editing} active={dialogTab === "badge"} />
              </div>
            )}
            {editing && (
              <div role="tabpanel" aria-hidden={dialogTab !== "payroll"} className={`col-start-1 row-start-1 grid min-w-0 content-start gap-4 ${dialogTab === "payroll" ? "" : "invisible"}`}>
                <EmployeePayrollHistory employee={editing} />
              </div>
            )}
            </div>
            {error && <p className="text-sm text-[#E48664]">{error}</p>}
          </div>
          <DialogFooter>
            {readOnly ? (
              <>
                <Button variant="outline" onClick={() => setShowModal(false)}>{t("employees.close")}</Button>
                <Button onClick={() => setReadOnly(false)}>
                  <Pencil data-icon="inline-start" />
                  {t("employees.editItem")}
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" onClick={() => (editing ? openView(editing) : setShowModal(false))}>{t("employees.cancel")}</Button>
                <Button onClick={handleSave} disabled={saving || !canSave}>
                  {saving ? t("employees.saving") : t("employees.save")}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
