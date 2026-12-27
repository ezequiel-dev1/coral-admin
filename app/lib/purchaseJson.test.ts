import { describe, expect, it } from "vitest";
import { parsePurchaseJson, purchaseToJsonText } from "./purchaseJson";
describe("purchase JSON", () => {
  it("parses an object and derives missing amounts", () => {
    const r = parsePurchaseJson(
      JSON.stringify({
        date: "2026-12-26",
        store: "Don Timo",
        items: [
          { description: "Tapa 2 oz", category: "disposables", quantity: 6, unitPrice: 18 },
          { description: "Bolsa", category: "nope", total: "95" },
          { description: "", total: 5 },
        ],
      }),
    );
    expect(r).toEqual({
      ok: true,
      data: {
        date: "2026-12-26",
        store: "Don Timo",
        items: [
          { description: "Tapa 2 oz", category: "disposables", quantity: "6", unitPrice: "18.00", total: "108.00", notes: "" },
          { description: "Bolsa", category: "other", quantity: "1", unitPrice: "95.00", total: "95.00", notes: "" },
        ],
      },
    });
  });
  it("accepts a bare array and leaves date and store untouched", () => {
    const r = parsePurchaseJson('[{"description":"Sal","total":10}]');
    expect(r.ok && r.data.date).toBeUndefined();
    expect(r.ok && r.data.items.length).toBe(1);
  });
  it("reports invalid JSON and bad dates", () => {
    expect(parsePurchaseJson("{").ok).toBe(false);
    expect(parsePurchaseJson('{"date":"26/12/2026"}')).toEqual({ ok: false, error: "date must be YYYY-MM-DD" });
  });
  it("round-trips through the text form", () => {
    const text = purchaseToJsonText({
      date: "2026-12-26",
      store: "X",
      items: [{ description: "A", category: "other", quantity: "1.5", unitPrice: "2.00", total: "3.00", notes: "n" }],
    });
    const r = parsePurchaseJson(text);
    expect(r.ok && r.data.items[0]).toEqual({ description: "A", category: "other", quantity: "1.5", unitPrice: "2.00", total: "3.00", notes: "n" });
  });
});
