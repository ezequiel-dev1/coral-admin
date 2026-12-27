import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn();
let groups: unknown;

vi.mock("aws-amplify/auth", () => ({
  fetchAuthSession: async () => ({
    credentials: { accessKeyId: "a", secretAccessKey: "b" },
    tokens: { idToken: { payload: { "cognito:groups": groups } } },
  }),
}));
vi.mock("@aws-sdk/client-dynamodb", () => ({ DynamoDBClient: class {} }));
vi.mock("@aws-sdk/lib-dynamodb", () => {
  const cmd = () => class { input: unknown; constructor(input: unknown) { this.input = input; } };
  return {
    DynamoDBDocumentClient: { from: () => ({ send }) },
    ScanCommand: cmd(), PutCommand: cmd(), UpdateCommand: cmd(), DeleteCommand: cmd(), QueryCommand: cmd(), GetCommand: cmd(),
  };
});

import { createMenuIngredient, createRecipe, deleteMenuIngredient, updateRecipe, setMenuIngredientAvailability, updateIngredientInventory, updateMenuIngredient } from "./dynamodb";

const item = { name: "Flour", category: "", unitSize: 1, unitType: "kg" as const, price: 10, available: true, notes: "" };

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({});
});

describe("ingredient write authorization", () => {
  it("rejects non-administrators before any write", async () => {
    groups = ["Staff"];
    await expect(createMenuIngredient(item)).rejects.toThrow("Forbidden");
    await expect(updateMenuIngredient("i1", item)).rejects.toThrow("Forbidden");
    await expect(updateIngredientInventory("i1", { stock: { quantity: 1, unit: "kg" } })).rejects.toThrow("Forbidden");
    expect(send).not.toHaveBeenCalled();
  });
  it("rejects users without groups", async () => {
    groups = undefined;
    await expect(updateIngredientInventory("i1", { stock: null })).rejects.toThrow("Forbidden");
  });
  it("allows administrators", async () => {
    groups = ["Administrator"];
    await createMenuIngredient(item);
    await updateMenuIngredient("i1", item);
    await updateIngredientInventory("i1", { stock: { quantity: 0, unit: "kg" }, minimum: null });
    expect(send).toHaveBeenCalledTimes(3);
    const input = (send.mock.calls[2][0] as { input: { UpdateExpression: string; ExpressionAttributeValues: Record<string, unknown> } }).input;
    expect(input.UpdateExpression).toBe("SET stock = :stock, stockUpdatedAt = :stockUpdatedAt REMOVE minimum");
    expect(input.ExpressionAttributeValues[":stock"]).toEqual({ quantity: 0, unit: "kg" });
  });
  it("does not guard availability", async () => {
    groups = ["Staff"];
    await setMenuIngredientAvailability("i1", false);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
describe("ingredient delete authorization", () => {
  it("rejects non-administrators and allows administrators", async () => {
    groups = ["Staff"];
    await expect(deleteMenuIngredient("i1")).rejects.toThrow("Forbidden");
    expect(send).not.toHaveBeenCalled();
    groups = ["Administrator"];
    await deleteMenuIngredient("i1");
    expect(send).toHaveBeenCalledTimes(1);
  });
});
describe("recipe yield authorization", () => {
  const base = { name: "R", category: "dish", ingredients: [] } as never;
  const withYield = { ...(base as object), yieldQuantity: 5, yieldUnit: "kg" } as never;
  const stored = (yq?: number, yu?: string) => send.mockImplementation(async (c: { constructor: { name: string } }) => (c instanceof Object && "input" in c && (c as { input: { Key?: unknown } }).input.Key ? { Item: { id: "r1", yieldQuantity: yq, yieldUnit: yu } } : {}));
  it("rejects non-admin creating with yield and changing yield, before any Put", async () => {
    groups = ["Staff"];
    await expect(createRecipe(withYield)).rejects.toThrow("Forbidden");
    stored(undefined, undefined);
    await expect(updateRecipe("r1", withYield)).rejects.toThrow("Forbidden");
    expect(send.mock.calls.every((c) => (c[0] as { input: { Item?: unknown } }).input.Item === undefined)).toBe(true);
  });
  it("allows non-admin saving unchanged yield and creating without yield", async () => {
    groups = ["Staff"];
    stored(5, "kg");
    await updateRecipe("r1", withYield);
    await createRecipe(base);
    expect(send.mock.calls.some((c) => (c[0] as { input: { Item?: unknown } }).input.Item !== undefined)).toBe(true);
  });
  it("allows administrators to change yield", async () => {
    groups = ["Administrator"];
    stored(1, "kg");
    await updateRecipe("r1", withYield);
    await createRecipe(withYield);
  });
});
