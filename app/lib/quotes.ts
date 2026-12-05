"use client";
import { DeleteCommand, PutCommand, ScanCommand } from "@aws-sdk/lib-dynamodb";
import { getClient } from "./dynamodb";
import { TABLES } from "./tables";

export type QuoteStatus = "draft" | "accepted" | "rejected" | "expired";
export const QUOTE_STATUSES: QuoteStatus[] = ["draft", "accepted", "rejected", "expired"];

/** Language the printed quote is written in. */
export type QuoteLanguage = "es-MX" | "en-US";

export type QuoteLine = { description: string; quantity: number; unitPrice: number };

/**
 * A private-services quotation. Fields follow the Word template
 * (deliverables/Plantilla_Cotizacion_Servicios_Privados_Coral.docx).
 * Dates are YYYY-MM-DD, times HH:mm. Money is MXN.
 */
export type Quote = {
  id: string;
  createdAt: string;
  updatedAt: string;
  /** "COT-0001". */
  number: string;
  status: QuoteStatus;
  language: QuoteLanguage;
  date: string;
  validUntil: string;
  advisor: string;
  // Event data
  clientName: string;
  eventType: string;
  eventDate: string;
  startTime: string;
  endTime: string;
  location: string;
  guests: number;
  // Services
  lines: QuoteLine[];
  /** Fraction, 0.16 = 16% IVA. */
  taxRate: number;
  /** Optional. Fixed amount taken off the subtotal before IVA; 0 means no discount. */
  discount: number;
  // Scope
  includes: string;
  excludes: string;
  // Commercial conditions
  depositPercent: number;
  /** Date by which the balance must be paid. */
  balanceDueDate: string;
  paymentMethod: string;
  bankDetails: string;
  cancellationPolicy: string;
};

export type QuoteInput = Omit<Quote, "id" | "createdAt" | "updatedAt">;

export const DEFAULT_TAX_RATE = 0.16;

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function lineAmount(line: QuoteLine): number {
  return round2((line.quantity || 0) * (line.unitPrice || 0));
}

/** Discount is applied before IVA, so IVA is charged on what the client actually pays for. */
export function quoteTotals(q: Pick<Quote, "lines" | "taxRate" | "discount" | "depositPercent">) {
  const subtotal = round2(q.lines.reduce((sum, l) => sum + lineAmount(l), 0));
  const discount = Math.min(Math.max(q.discount || 0, 0), subtotal);
  const tax = round2((subtotal - discount) * (q.taxRate || 0));
  const total = round2(subtotal - discount + tax);
  const deposit = round2(total * ((q.depositPercent || 0) / 100));
  return { subtotal, discount, tax, total, deposit, balance: round2(total - deposit) };
}

export function todayStr(): string {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(y, m - 1, d + days);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** Next "COT-0001" style number, one above the highest existing one. */
export function nextQuoteNumber(existing: Pick<Quote, "number">[]): string {
  const max = existing.reduce((acc, q) => {
    const n = parseInt(q.number.replace(/\D/g, ""), 10);
    return Number.isFinite(n) && n > acc ? n : acc;
  }, 0);
  return `COT-${String(max + 1).padStart(4, "0")}`;
}

export function emptyQuote(existing: Pick<Quote, "number">[], language: QuoteLanguage, advisor = ""): QuoteInput {
  const date = todayStr();
  return {
    number: nextQuoteNumber(existing),
    status: "draft",
    language,
    date,
    validUntil: addDays(date, 15),
    advisor,
    clientName: "",
    eventType: "",
    eventDate: "",
    startTime: "",
    endTime: "",
    location: "",
    guests: 0,
    lines: [{ description: "", quantity: 1, unitPrice: 0 }],
    taxRate: DEFAULT_TAX_RATE,
    discount: 0,
    includes: "",
    excludes: "",
    depositPercent: 50,
    balanceDueDate: "",
    paymentMethod: "",
    bankDetails: "",
    cancellationPolicy: "",
  };
}

export async function fetchQuotes(): Promise<Quote[]> {
  const docClient = await getClient();
  const items: Quote[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const result = await docClient.send(new ScanCommand({ TableName: TABLES.quotes, ExclusiveStartKey: startKey }));
    items.push(...((result.Items || []) as Quote[]));
    startKey = result.LastEvaluatedKey;
  } while (startKey);
  return items.sort((a, b) => b.number.localeCompare(a.number));
}

export async function createQuote(input: QuoteInput): Promise<Quote> {
  const now = new Date().toISOString();
  const record: Quote = { id: `quote-${Date.now()}`, createdAt: now, updatedAt: now, ...input };
  await (await getClient()).send(new PutCommand({ TableName: TABLES.quotes, Item: record }));
  return record;
}

export async function updateQuote(quote: Quote): Promise<void> {
  await (await getClient()).send(
    new PutCommand({
      TableName: TABLES.quotes,
      Item: { ...quote, updatedAt: new Date().toISOString() },
      ConditionExpression: "attribute_exists(id)",
    })
  );
}

export async function deleteQuote(id: string): Promise<void> {
  await (await getClient()).send(new DeleteCommand({ TableName: TABLES.quotes, Key: { id } }));
}
