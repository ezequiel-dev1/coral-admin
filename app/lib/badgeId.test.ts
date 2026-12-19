import { describe, expect, it } from "vitest";
import { generateBadgeId, nameInitials } from "./badgeId";

describe("nameInitials", () => {
  it("skips particles and accents", () => {
    expect(nameInitials("María de la Luz Pérez Gómez")).toBe("MLPG");
    expect(nameInitials("  juan   perez ")).toBe("JP");
  });
});

describe("generateBadgeId", () => {
  it("builds CRAL-date-initials", () => {
    expect(generateBadgeId({ fullName: "Juan Pérez García", hireDate: "2024-03-15" }, [])).toBe("CRAL-240315-JPG");
  });
  it("falls back to the creation date", () => {
    expect(generateBadgeId({ fullName: "Ana Ruiz", hireDate: "", createdAt: "2025-01-02T10:00:00Z" }, [])).toBe("CRAL-250102-AR");
  });
  it("adds a suffix on collisions", () => {
    const e = { fullName: "Ana Ruiz", hireDate: "2025-01-02" };
    expect(generateBadgeId(e, ["CRAL-250102-AR"])).toBe("CRAL-250102-AR-2");
    expect(generateBadgeId(e, ["CRAL-250102-AR", "CRAL-250102-AR-2"])).toBe("CRAL-250102-AR-3");
  });
});
