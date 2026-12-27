import { describe, expect, it } from "vitest";
import { sanitizeReceipt } from "./receiptParse";
describe("sanitizeReceipt", () => {
  it("keeps valid lines and fixes categories, dates and numbers", () => {
    const out = sanitizeReceipt({
      date: "2026-11-05",
      store: " Calimax ",
      items: [
        { description: "Tomato", category: "ingredients", quantity: 1.5, unitPrice: "$20.00", total: "30" },
        { description: "Mystery", category: "weird", quantity: 2, unitPrice: 5 },
        { description: "", total: 10 },
        { description: "Free sample", total: 0 },
      ],
    });
    expect(out.date).toBe("2026-11-05");
    expect(out.store).toBe("Calimax");
    expect(out.items).toEqual([
      { description: "Tomato", category: "ingredients", quantity: "1.5", unitPrice: "20.00", total: "30.00" },
      { description: "Mystery", category: "other", quantity: "2", unitPrice: "5.00", total: "10.00" },
    ]);
  });
  it("drops an invalid date and tolerates garbage", () => {
    expect(sanitizeReceipt({ date: "05/11/2026", items: "x" })).toEqual({ date: "", store: "", items: [] });
    expect(sanitizeReceipt(null).items).toEqual([]);
  });
});
