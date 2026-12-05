import type { Employee, EmployeeDocumentType } from "./dynamodb";

/** Documents every employee must have on file. */
const ALWAYS_REQUIRED: EmployeeDocumentType[] = [
  "solicitudEmpleo",
  "ine",
  "curp",
  "constanciaSituacionFiscal",
  "numeroSeguroSocial",
  "actaNacimiento",
  "comprobanteDomicilio",
  "cuentaBanco",
];

const isManager = (position: string) => /gerente|manager/i.test(position ?? "");

/** Required document types the employee has not uploaded yet. */
export function getMissingDocuments(e: Employee): EmployeeDocumentType[] {
  const have = new Set((e.documents ?? []).map((d) => d.type));
  const missing = ALWAYS_REQUIRED.filter((t) => !have.has(t));
  const hasContact =
    have.has("contactosEmergencia") ||
    (e.emergencyContacts ?? []).some((c) => c.name?.trim() && c.phone?.trim());
  if (!hasContact) missing.push("contactosEmergencia");
  // Proof of studies is mandatory for managers only.
  if (isManager(e.position) && !have.has("certificadoEstudios") && !have.has("cedulaProfesional")) {
    missing.push("certificadoEstudios");
  }
  return missing;
}
