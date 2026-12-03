/**
 * Best-effort extraction of order details from OCR text of a delivery-platform
 * tablet (Uber Eats, DiDi Food, Rappi). Pure: no I/O. The results prefill an
 * editable form, so a miss is never fatal.
 */
export type PlatformTicketFields = {
  customerName: string;
  /** YYYY-MM-DD, or "" when the screen shows no date. */
  date: string;
  /** HH:mm (24h), or "" when not found. */
  time: string;
  instructions: string;
  allergies: string;
};

const NAME_LABEL = /^(?:cliente|customer|nombre(?: del cliente)?|name|pedido de|order for)\b\s*[:\-]?\s*(.*)$/i;
/**
 * "Notas", "Comentarios" or "Instrucciones" headings, alone or qualified
 * ("Notas del cliente", "Instrucciones de entrega", "Delivery instructions"),
 * with the text after a colon on the same line.
 */
const INSTRUCTION_LABEL = /^(?:(?:delivery|pickup|special) )?(?:notas?|comentarios?|instrucciones|instrucci[oó]n|notes?|comments?|instructions?)(?:\s+(?:del?|para|al|for|from)(?:\s+(?:la|el))?\s+[a-záéíóúñ]+|\s+(?:adicionales|especiales|generales))?\s*(?:[:\-]\s*(.*))?$/i;
/** "Alergias", "Alergias: nueces", "Alergia al cacahuate", "Allergy: peanuts". */
const ALLERGY_LABEL = /^(?:alergias?|allerg(?:y|ies))(?:\s*[:\-]\s*(.*)|\s+(.*))?$/i;
const TIME_CONTEXT = /(?:recibido|hora del pedido|pedido a las|placed|received|ordered)/i;
/** Lines that end an instructions block. */
const STOP_LINE = /^(?:subtotal|total|impuestos?|iva|impoconsumo|descuento|promoci[oó]n|resumen|order summary|aceptar|cancelar|rechazar|marcar|listo|entregado|repartidor|courier|recolecci[oó]n|entrega|preparaci[oó]n|tiempo de|\d+\s*(?:x|art[ií]culos|productos|items))/i;
/** An item row ("1 Veggie Ramen") or a price ("$12.50") means the instructions ended. */
const ITEM_OR_PRICE = /^(?:\d+\s*x?\s+[A-ZÁÉÍÓÚÑ]|[$€£]\s*\d)/;
/** A line in capitals such as "ADDITIONAL TOPPINGS" is the next section label. */
const ALL_CAPS_LABEL = /^[A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ ]{5,}$/;
/** "#A7F2", "No. 384729", "Pedido 48213", "Order #123AB". The token must contain a digit. */
const ORDER_NUMBER = /(?:^|\s)(?:#\s*|(?:pedido|orden|order|no\.?|n[º°]\.?)\s*#?\s*)([A-Z0-9-]{3,12})\b/i;
/** A line that is only an order code, such as Uber's "123AB". */
const ORDER_CODE_LINE = /^#?[A-Z0-9-]{3,12}$/i;
/** Separators tablets put between the name and other details ("Valeria R. · Entrega"). */
const SEGMENT_SPLIT = /\s*[·•|]\s*|\s+-\s+/;
/** Tablet UI words that look like a name but are not one. */
const UI_WORDS = new Set(["pedido", "pedidos", "orden", "order", "nuevo", "nueva", "new", "entrega", "domicilio", "recoger", "llevar", "tienda", "delivery", "deliver", "pickup", "help", "ayuda", "aceptar", "accept", "confirm", "confirmar", "cancelar", "listo", "listos", "ready", "preparación", "preparacion", "preparing", "recibido", "cliente", "customer", "repartidor", "courier", "resumen", "total", "subtotal", "activos", "estimada", "hora"]);
const SHORT_NAME = /^[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?: [A-ZÁÉÍÓÚÑ][a-záéíóúñ]+)?(?: [A-ZÁÉÍÓÚÑ]\.?)$/;

function hasDigit(value: string) { return /\d/.test(value); }

/** True for "María G.", "Andrés P.", "Michelle T.", "Juan Carlos Pérez". */
function looksLikeName(value: string) {
  const v = value.trim();
  if (v.length < 2 || v.length > 40 || hasDigit(v)) return false;
  if (!/^\p{Lu}[\p{L}'.]*(?:\s+\p{L}[\p{L}'.]*){0,3}$/u.test(v)) return false;
  if (v.length > 3 && v === v.toUpperCase()) return false; // section labels such as "NUEVO"
  return !v.toLowerCase().split(/\s+/).some((word) => UI_WORDS.has(word.replace(/\.$/, "")));
}

function firstNameSegment(line: string) {
  return line.split(SEGMENT_SPLIT).map((part) => part.trim()).find(looksLikeName) ?? "";
}

/** Tablets print the customer name beside the order number, on the same line or the next one. */
function nameNearOrderNumber(lines: string[]): string {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const inline = line.match(ORDER_NUMBER);
    const isCode = !inline && ORDER_CODE_LINE.test(line) && hasDigit(line);
    if (!(inline && hasDigit(inline[1])) && !isCode) continue;
    if (inline) {
      const sameLine = firstNameSegment(line.replace(inline[0], " "));
      if (sameLine) return sameLine;
    }
    for (const offset of [1, -1, 2, -2]) {
      const near = lines[i + offset];
      const name = near ? firstNameSegment(near) : "";
      if (name) return name;
    }
  }
  return "";
}

function pad(n: number) { return String(n).padStart(2, "0"); }

export function todayIso(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function parseTime(line: string): string {
  const m = line.match(/\b(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap])?\.?\s*m?\.?/i);
  if (!m) return "";
  let h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59 || h > 23) return "";
  const meridiem = m[3]?.toLowerCase();
  if (meridiem === "p" && h < 12) h += 12;
  if (meridiem === "a" && h === 12) h = 0;
  return `${pad(h)}:${pad(min)}`;
}

function parseDate(line: string): string {
  const iso = line.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) return iso[0];
  const dmy = line.match(/\b(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2}|\d{4})\b/);
  if (!dmy) return "";
  const day = Number(dmy[1]);
  const month = Number(dmy[2]);
  const year = dmy[3].length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return "";
  return `${year}-${pad(month)}-${pad(day)}`;
}

export function extractPlatformTicketFields(text: string, now = new Date()): PlatformTicketFields {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  let customerName = "";
  let date = "";
  let time = "";
  let timeLocked = false;
  const instructions: string[] = [];
  const allergies: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (!customerName) {
      const m = line.match(NAME_LABEL);
      if (m) customerName = (m[1] || lines[i + 1] || "").trim();
    }

    const lineTime = parseTime(line);
    if (lineTime) {
      // A time next to a "received" label beats a stray time such as an ETA.
      const contextual = TIME_CONTEXT.test(line) || TIME_CONTEXT.test(lines[i - 1] ?? "");
      if (contextual && !timeLocked) { time = lineTime; timeLocked = true; }
      else if (!time) time = lineTime;
    }
    const lineDate = parseDate(line);
    if (lineDate && !date) date = lineDate;

    // Strip icons or bullets the OCR reads before a heading.
    const heading = line.replace(/^[^\p{L}]+/u, "");
    const allergyMatch = heading.match(ALLERGY_LABEL);
    const instructionMatch = allergyMatch ? null : heading.match(INSTRUCTION_LABEL);
    if (allergyMatch || instructionMatch) {
      const target = allergyMatch ? allergies : instructions;
      // "Alergias: nueces" keeps "nueces"; "Alergia al cacahuate" keeps the whole line.
      const sameLine = allergyMatch ? (allergyMatch[1] ?? (allergyMatch[2] ? heading : "")) : instructionMatch![1];
      if (sameLine?.trim()) target.push(sameLine.trim());
      for (let j = i + 1; j < lines.length && j <= i + 3; j++) {
        const next = lines[j].replace(/^[^\p{L}]+/u, "");
        if (STOP_LINE.test(next) || ITEM_OR_PRICE.test(lines[j]) || ALL_CAPS_LABEL.test(next) || ALLERGY_LABEL.test(next) || INSTRUCTION_LABEL.test(next) || NAME_LABEL.test(next)) break;
        target.push(lines[j]);
        i = j;
      }
    }
  }

  if (!customerName) customerName = nameNearOrderNumber(lines);
  // Otherwise take the first unlabeled line that looks like "María G.".
  if (!customerName) {
    for (let i = 0; i < lines.length; i++) {
      if (SHORT_NAME.test(lines[i]) && !/repartidor|courier/i.test(lines[i - 1] ?? "")) { customerName = lines[i]; break; }
    }
  }

  return { customerName, date: date || todayIso(now), time, instructions: instructions.join("\n"), allergies: allergies.join("\n") };
}
