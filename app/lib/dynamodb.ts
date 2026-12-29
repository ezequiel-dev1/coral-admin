import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand, PutCommand, UpdateCommand, DeleteCommand, QueryCommand, GetCommand } from "@aws-sdk/lib-dynamodb";
import { fetchAuthSession } from "aws-amplify/auth";
import { TABLES } from "./tables";
import { formatPlatformPrice } from "./pricing";
import { cacheValue, cachedValue } from "./offlineCache";
import type { Quantity, QuantityConversion } from "./units";
import { cacheOrders, cachedOrders } from "./offlineOrders";

const REGION = "us-east-1";

export async function getClient(): Promise<DynamoDBDocumentClient> {
  const session = await fetchAuthSession();
  const credentials = session.credentials;

  if (!credentials) {
    throw new Error("No AWS credentials available. Is the user authenticated?");
  }

  const client = new DynamoDBClient({
    region: REGION,
    credentials,
  });

  return DynamoDBDocumentClient.from(client);
}

export type SharedLoan = {
  id: string;
  lender: string;
  purpose: string;
  totalAmount: string;
  remaining: string;
  monthlyPayment: string;
  rate: string;
  dueDate: string;
  status: string;
  notes: string;
};

export type SharedLoanInput = Omit<SharedLoan, "id">;

export async function fetchSharedLoans(): Promise<SharedLoan[]> {
  const docClient = await getClient();
  const result = await docClient.send(
    new ScanCommand({ TableName: TABLES.sharedLoans })
  );
  return (result.Items || []) as SharedLoan[];
}

export async function createSharedLoan(loan: SharedLoanInput): Promise<SharedLoan> {
  const docClient = await getClient();
  const id = `loan-${Date.now()}`;
  const item: SharedLoan = { id, ...loan };

  await docClient.send(
    new PutCommand({ TableName: TABLES.sharedLoans, Item: item })
  );

  return item;
}

export async function updateSharedLoan(id: string, loan: SharedLoanInput): Promise<void> {
  const docClient = await getClient();

  await docClient.send(
    new UpdateCommand({
      TableName: TABLES.sharedLoans,
      Key: { id },
      UpdateExpression: "SET lender = :lender, purpose = :purpose, totalAmount = :totalAmount, remaining = :remaining, monthlyPayment = :monthlyPayment, rate = :rate, dueDate = :dueDate, #s = :status, notes = :notes",
      ExpressionAttributeNames: { "#s": "status" },
      ExpressionAttributeValues: {
        ":lender": loan.lender,
        ":purpose": loan.purpose,
        ":totalAmount": loan.totalAmount,
        ":remaining": loan.remaining,
        ":monthlyPayment": loan.monthlyPayment,
        ":rate": loan.rate,
        ":dueDate": loan.dueDate,
        ":status": loan.status,
        ":notes": loan.notes,
      },
    })
  );
}

export async function deleteSharedLoan(id: string): Promise<void> {
  const docClient = await getClient();

  await docClient.send(
    new DeleteCommand({ TableName: TABLES.sharedLoans, Key: { id } })
  );
}

// --- Loan Charges ---

export type LoanCharge = {
  loanId: string;
  chargeId: string;
  date: string;
  amount: string;
  description: string;
  type: "payment" | "interest" | "fee" | "adjustment";
  receipt?: string;
};

export type LoanChargeInput = Omit<LoanCharge, "loanId" | "chargeId">;

export async function fetchLoanCharges(loanId: string): Promise<LoanCharge[]> {
  const docClient = await getClient();
  const result = await docClient.send(
    new QueryCommand({
      TableName: TABLES.loanCharges,
      KeyConditionExpression: "loanId = :loanId",
      ExpressionAttributeValues: { ":loanId": loanId },
      ScanIndexForward: false,
    })
  );
  return (result.Items || []) as LoanCharge[];
}

export async function createLoanCharge(loanId: string, charge: LoanChargeInput): Promise<LoanCharge> {
  const docClient = await getClient();
  const chargeId = `chg-${Date.now()}`;
  const item: LoanCharge = { loanId, chargeId, ...charge };

  await docClient.send(
    new PutCommand({ TableName: TABLES.loanCharges, Item: item })
  );

  return item;
}

export async function deleteLoanCharge(loanId: string, chargeId: string): Promise<void> {
  const docClient = await getClient();

  await docClient.send(
    new DeleteCommand({ TableName: TABLES.loanCharges, Key: { loanId, chargeId } })
  );
}

// --- Investments ---

export type Investment = {
  id: string;
  date: string;
  investor: string;
  category: string;
  amount: string;
  returnEstimate: string;
};

export async function fetchInvestments(): Promise<Investment[]> {
  const docClient = await getClient();
  const result = await docClient.send(
    new ScanCommand({ TableName: TABLES.investments })
  );
  return (result.Items || []) as Investment[];
}

// --- Menu Items ---

export type MenuItem = {
  id: string;
  name: string;
  /** English-language menu title. The existing `name` remains the Spanish title. */
  englishName?: string;
  description: string;
  /** English-language menu description. The existing `description` remains Spanish. */
  englishDescription?: string;
  /** Display name of the category, copied from the MenuCategory so POS, Uber and tickets keep working. */
  category: string;
  /** Foreign key to MenuCategory.id. Empty on dishes created before categories became a list. */
  categoryId?: string;
  price: string;
  available: boolean;
  imageKey: string;
  notes: string;
  order: number;
  /** IDs of menu ingredients this item uses (see Menu Ingredients). */
  ingredientIds?: string[];
  /** Option groups offered when ordering this item (configured on Menu Items). */
  modifierGroups?: ModifierGroup[];
  /** Mutually exclusive choices for this dish (for example soda flavors). Each can be marked unavailable. */
  selectionOptions?: SelectionOption[];
  /** Menu items the kitchen must prepare as part of this item (for example, tacos inside a combo). */
  kitchenComponents?: Array<{ menuItemId: string; quantity: number }>;
  /** Price on delivery platforms (Uber Eats): `price` + 30%. Derived on save; see lib/pricing.ts. */
  platformPrice?: string;
  /** ISO time of the last successful publish to Uber Eats; set by the menu sync API, not the form. */
  uberSyncedAt?: string;
  /** Fingerprint of what was sent at that publish (see uberFingerprint); compared to detect stale items. */
  uberSyncHash?: string;
};

/** One choice in a dish's custom selection list. Has no price or inventory; `available` is set by hand. */
/** Order modifiers created from a dish's selectionOptions use this group id (price 0). */
export const SELECTION_GROUP_ID = "selection";
export type SelectionOption = { id: string; name: string; available: boolean; /** S3 key of an optional photo of this choice. */ imageKey?: string };
/** A set of choosable options on a menu item (size, toppings, sides...). */
export type ModifierGroup = {
  id: string;
  name: string;
  type: "single" | "multi";
  required?: boolean;
  options: { id: string; name: string; price: number }[];
};

export type MenuItemInput = Omit<MenuItem, "id" | "uberSyncedAt" | "uberSyncHash">;

/** Pass `{ allowCache: false }` when stale data is not acceptable (e.g. printing the menu). */
type FetchOptions = { allowCache?: boolean };

export async function fetchMenuItems({ allowCache = true }: FetchOptions = {}): Promise<MenuItem[]> {
  try {
    const result = await (await getClient()).send(new ScanCommand({ TableName: TABLES.menuItems }));
    return cacheValue("menu-items", (result.Items || []) as MenuItem[]).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  } catch (error) {
    if (!allowCache) throw error;
    const cached = cachedValue<MenuItem[]>("menu-items");
    // Wi-Fi can stay connected to the router while its WAN is down, leaving
    // navigator.onLine true. A usable local snapshot is still preferable.
    if (cached) return cached.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    throw error;
  }
}

export async function createMenuItem(item: MenuItemInput): Promise<MenuItem> {
  const docClient = await getClient();
  const id = `menu-${Date.now()}`;
  const record: MenuItem = { id, ...item, platformPrice: formatPlatformPrice(item.price) };

  await docClient.send(
    new PutCommand({ TableName: TABLES.menuItems, Item: record })
  );

  return record;
}

export async function updateMenuItem(id: string, item: MenuItemInput): Promise<void> {
  const docClient = await getClient();

  await docClient.send(
    new UpdateCommand({
      TableName: TABLES.menuItems,
      Key: { id },
      UpdateExpression: "SET #n = :name, englishName = :englishName, description = :description, englishDescription = :englishDescription, category = :category, categoryId = :categoryId, price = :price, available = :available, imageKey = :imageKey, notes = :notes, #o = :order, ingredientIds = :ingredientIds, modifierGroups = :modifierGroups, selectionOptions = :selectionOptions, platformPrice = :platformPrice",
      ExpressionAttributeNames: { "#n": "name", "#o": "order" },
      ExpressionAttributeValues: {
        ":name": item.name,
        ":englishName": item.englishName?.trim() ?? "",
        ":description": item.description,
        ":englishDescription": item.englishDescription?.trim() ?? "",
        ":category": item.category,
        ":categoryId": item.categoryId ?? "",
        ":price": item.price,
        ":available": item.available,
        ":imageKey": item.imageKey,
        ":notes": item.notes,
        ":order": item.order,
        ":ingredientIds": item.ingredientIds ?? [],
        ":modifierGroups": item.modifierGroups ?? [],
        ":selectionOptions": item.selectionOptions ?? [],
        // Always derived from the store price so the two can never drift apart.
        ":platformPrice": formatPlatformPrice(item.price),
      },
    })
  );
}

export async function updateMenuItemIngredients(id: string, ingredientIds: string[]): Promise<void> {
  const docClient = await getClient();

  await docClient.send(
    new UpdateCommand({
      TableName: TABLES.menuItems,
      Key: { id },
      UpdateExpression: "SET ingredientIds = :ingredientIds",
      ExpressionAttributeValues: { ":ingredientIds": ingredientIds },
    })
  );
}

export async function updateMenuItemImage(id: string, imageKey: string): Promise<void> {
  const docClient = await getClient();

  await docClient.send(
    new UpdateCommand({
      TableName: TABLES.menuItems,
      Key: { id },
      UpdateExpression: "SET imageKey = :imageKey",
      ExpressionAttributeValues: { ":imageKey": imageKey },
    })
  );
}

export async function deleteMenuItem(id: string): Promise<void> {
  const docClient = await getClient();

  await docClient.send(
    new DeleteCommand({ TableName: TABLES.menuItems, Key: { id } })
  );
}

// --- Menu Ingredients ---

export type IngredientUnitType = "kg" | "lt" | "units";
export const INGREDIENT_UNIT_TYPES: IngredientUnitType[] = ["kg", "lt", "units"];

export type MenuIngredient = {
  id: string;
  name: string;
  category: string;
  /** How much one purchase unit holds, e.g. 1 for "1 kg" (up to 3 decimals). Replaces the old free-text "percentage". */
  unitSize: number | null;
  /** What unitSize is measured in. Empty when unknown. */
  unitType: IngredientUnitType | "";
  price: number | null;
  available: boolean;
  notes: string;
  /** On-hand stock. Optional: undefined/null means not configured, which is different from 0. */
  stock?: Quantity | null;
  /** Low-stock threshold. Same unit rules as stock. */
  minimum?: Quantity | null;
  /** Optional ingredient-specific conversion (1 case = 12 units, 1 units = 200 g). */
  conversion?: QuantityConversion | null;
  /** ISO time of the last stock write. */
  stockUpdatedAt?: string;
};

export type MenuIngredientInput = Omit<MenuIngredient, "id">;

/** Amount used in a recipe, rounded to 3 decimals. Older records may hold a free-text string. */
export type RecipeAmount = { quantity: number | string; unit: string };
export type RecipeLine = { ingredientId?: string; ingredientName: string } & RecipeAmount;
export type Recipe = { id: string; name: string; category: "main" | "supplement"; menuItemId?: string; /** Supplement recipes used by this main dish, such as sauces. */ supplementRecipeIds?: string[]; /** Amount of each linked supplement, keyed by supplement recipe id. */ supplementAmounts?: Record<string, RecipeAmount>; /** Legacy free-text yield. Never parsed; shown as "needs review". */ yield?: string; /** Numeric yield of a supplement (e.g. 1 kg), used to cost the amount a dish uses. */ yieldQuantity?: number; yieldUnit?: string; lines: RecipeLine[]; notes?: string };
export type RecipeInput = Omit<Recipe, "id">;
export async function fetchRecipes(): Promise<Recipe[]> { const r = await (await getClient()).send(new ScanCommand({ TableName: TABLES.recipes })); return (r.Items || []) as Recipe[]; }
export async function createRecipe(recipe: RecipeInput): Promise<Recipe> { if (recipe.yieldQuantity !== undefined || recipe.yieldUnit !== undefined) await assertAdministrator(); const record = { id: `recipe-${Date.now()}`, ...recipe }; await (await getClient()).send(new PutCommand({ TableName: TABLES.recipes, Item: record })); return record; }
/** Yield changes are administrator-only (see assertAdministrator). Other edits stay open to all staff. */
export async function updateRecipe(id: string, recipe: RecipeInput): Promise<void> {
  const docClient = await getClient();
  const existing = (await docClient.send(new GetCommand({ TableName: TABLES.recipes, Key: { id } }))).Item as Partial<Recipe> | undefined;
  if (existing?.yieldQuantity !== recipe.yieldQuantity || existing?.yieldUnit !== recipe.yieldUnit) await assertAdministrator();
  await docClient.send(new PutCommand({ TableName: TABLES.recipes, Item: { id, ...recipe } }));
}
export async function deleteRecipe(id: string): Promise<void> { await (await getClient()).send(new DeleteCommand({ TableName: TABLES.recipes, Key: { id } })); }

/**
 * Reads an old free-text "percentage" such as "1kg", "0.510kg", "500 g" or "1" into a size and type.
 * Grams and millilitres are converted to kg and lt. Anything unrecognised gives an empty result.
 */
export function parseLegacyUnit(text: string): { unitSize: number | null; unitType: IngredientUnitType | "" } {
  const m = text.trim().toLowerCase().replace(",", ".").match(/^(\d+(?:\.\d+)?)\s*([a-z]*)\.?$/);
  if (!m) return { unitSize: null, unitType: "" };
  const size = Number(m[1]);
  const unit = m[2];
  const round = (n: number) => Math.round(n * 1000) / 1000;
  if (["kg", "kgs", "kilo", "kilos"].includes(unit)) return { unitSize: round(size), unitType: "kg" };
  if (["g", "gr", "grs", "gramos"].includes(unit)) return { unitSize: round(size / 1000), unitType: "kg" };
  if (["l", "lt", "lts", "litro", "litros"].includes(unit)) return { unitSize: round(size), unitType: "lt" };
  if (["ml"].includes(unit)) return { unitSize: round(size / 1000), unitType: "lt" };
  if (["pz", "pza", "pzas", "pieza", "piezas", "u", "un", "unit", "units", "unidad", "unidades"].includes(unit)) return { unitSize: round(size), unitType: "units" };
  return { unitSize: round(size), unitType: "" };
}

/** Fills unitSize/unitType for records (or cached copies) still holding the old "percentage" text. */
function normalizeIngredient(raw: MenuIngredient & { percentage?: string }): MenuIngredient {
  const { percentage, ...rest } = raw;
  if (rest.unitSize !== undefined && rest.unitSize !== null) return { ...rest, unitType: rest.unitType ?? "" };
  if (percentage) return { ...rest, ...parseLegacyUnit(percentage) };
  return { ...rest, unitSize: null, unitType: rest.unitType ?? "" };
}

export async function fetchMenuIngredients({ allowCache = true }: FetchOptions = {}): Promise<MenuIngredient[]> {
  try {
    const result = await (await getClient()).send(new ScanCommand({ TableName: TABLES.menuIngredients }));
    const items = ((result.Items || []) as MenuIngredient[]).map(normalizeIngredient);
    return cacheValue("menu-ingredients", items).sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    if (!allowCache) throw error;
    const cached = cachedValue<MenuIngredient[]>("menu-ingredients");
    if (cached) return cached.map(normalizeIngredient).sort((a, b) => a.name.localeCompare(b.name));
    throw error;
  }
}

/**
 * Client-side authorization boundary. The browser uses a shared Cognito identity-pool role, so IAM
 * cannot tell administrators apart; this check reads the "cognito:groups" claim of the ID token.
 * It is not a server-enforced control. Replace it with a server API when one exists.
 */
export async function assertAdministrator(): Promise<void> {
  const session = await fetchAuthSession();
  const groups = session.tokens?.idToken?.payload["cognito:groups"];
  if (!Array.isArray(groups) || !groups.includes("Administrator")) throw new Error("Forbidden");
}
export async function createMenuIngredient(item: MenuIngredientInput): Promise<MenuIngredient> {
  await assertAdministrator();
  const docClient = await getClient();
  const id = `ingredient-${Date.now()}`;
  const record: MenuIngredient = { id, ...item };

  await docClient.send(
    new PutCommand({ TableName: TABLES.menuIngredients, Item: record })
  );

  return record;
}

export async function updateMenuIngredient(id: string, item: MenuIngredientInput): Promise<void> {
  await assertAdministrator();
  const docClient = await getClient();

  await docClient.send(
    new UpdateCommand({
      TableName: TABLES.menuIngredients,
      Key: { id },
      // REMOVE percentage: it is replaced by unitSize/unitType.
      UpdateExpression:
        "SET #n = :name, category = :category, unitSize = :unitSize, unitType = :unitType, price = :price, available = :available, notes = :notes REMOVE percentage",
      ExpressionAttributeNames: { "#n": "name" },
      ExpressionAttributeValues: {
        ":name": item.name,
        ":category": item.category,
        ":unitSize": item.unitSize,
        ":unitType": item.unitType,
        ":price": item.price,
        ":available": item.available,
        ":notes": item.notes,
      },
    })
  );
}

export type IngredientInventoryPatch = { stock?: Quantity | null; minimum?: Quantity | null; conversion?: QuantityConversion | null };
/**
 * Writes the optional inventory fields. A key left undefined is untouched, null removes the
 * attribute (so "not configured" is never stored as 0). Stock writes also stamp stockUpdatedAt.
 */
export async function updateIngredientInventory(id: string, patch: IngredientInventoryPatch): Promise<void> {
  await assertAdministrator();
  const sets: string[] = [];
  const removes: string[] = [];
  const values: Record<string, unknown> = {};
  for (const key of ["stock", "minimum", "conversion"] as const) {
    const value = patch[key];
    if (value === undefined) continue;
    if (value === null) removes.push(key);
    else { sets.push(`${key} = :${key}`); values[`:${key}`] = value; }
  }
  if (patch.stock !== undefined) {
    if (patch.stock === null) removes.push("stockUpdatedAt");
    else { sets.push("stockUpdatedAt = :stockUpdatedAt"); values[":stockUpdatedAt"] = new Date().toISOString(); }
  }
  if (!sets.length && !removes.length) return;
  const expression = [sets.length ? `SET ${sets.join(", ")}` : "", removes.length ? `REMOVE ${removes.join(", ")}` : ""].filter(Boolean).join(" ");
  await (await getClient()).send(
    new UpdateCommand({
      TableName: TABLES.menuIngredients,
      Key: { id },
      UpdateExpression: expression,
      ...(sets.length ? { ExpressionAttributeValues: values } : {}),
    })
  );
}
export async function setMenuIngredientAvailability(id: string, available: boolean): Promise<void> {
  const docClient = await getClient();

  await docClient.send(
    new UpdateCommand({
      TableName: TABLES.menuIngredients,
      Key: { id },
      UpdateExpression: "SET available = :available",
      ExpressionAttributeValues: { ":available": available },
    })
  );
}

export async function deleteMenuIngredient(id: string): Promise<void> {
  await assertAdministrator();
  const docClient = await getClient();

  await docClient.send(
    new DeleteCommand({ TableName: TABLES.menuIngredients, Key: { id } })
  );
}

// --- Promotions ---
export type PromotionType = "two_for_one";
export type PromotionStatus = "active" | "disabled" | "awaiting_approval" | "denied";
export type Promotion = {
  id: string;
  /** Generated from the type and dish when saved, e.g. "2x1 Tacos de Pescado". */
  name: string;
  notes: string;
  /** "two_for_one": buy one, get one free on the selected dish. */
  type: PromotionType;
  /** Category (MenuCategory.id) of the selected dish. */
  categoryId: string;
  /** The dish (MenuItem.id) the promotion applies to. */
  dishId: string;
  /** Dates as YYYY-MM-DD. */
  validFrom: string;
  validTo: string;
  status: PromotionStatus;
  createdBy: string;
  updatedBy: string;
  /** Who last approved or denied the promotion. Empty until a decision is made. */
  approvedBy: string;
  /** Notes the approving Administrator left with the decision. Required when denied. */
  decisionNotes?: string;
};
/** Snapshot of the promotion rule kept on an order, so its totals stay stable if the promotion is edited later. */
export type AppliedPromotion = { promotionId: string; name: string; dishId: string; type: PromotionType };
export type PromotionInput = Omit<Promotion, "id">;
/** Today as YYYY-MM-DD in the browser's local time. */
export const localDateString = (d: Date = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** A promotion applies only when it is approved (status "active") and `on` falls within validFrom..validTo, inclusive. */
export function isPromotionInEffect(p: Pick<Promotion, "status" | "validFrom" | "validTo">, on: string = localDateString()): boolean {
  return p.status === "active" && p.validFrom <= on && on <= p.validTo;
}
export async function fetchPromotions(): Promise<Promotion[]> {
  const result = await (await getClient()).send(new ScanCommand({ TableName: TABLES.promotions }));
  return ((result.Items || []) as Promotion[]).sort((a, b) => b.validFrom.localeCompare(a.validFrom) || a.name.localeCompare(b.name));
}
export async function createPromotion(input: PromotionInput): Promise<Promotion> {
  const record: Promotion = { id: `promotion-${Date.now()}`, ...input };
  await (await getClient()).send(new PutCommand({ TableName: TABLES.promotions, Item: record }));
  return record;
}
export async function updatePromotion(id: string, input: PromotionInput): Promise<void> {
  await (await getClient()).send(new PutCommand({ TableName: TABLES.promotions, Item: { id, ...input } }));
}
export async function deletePromotion(id: string): Promise<void> {
  await (await getClient()).send(new DeleteCommand({ TableName: TABLES.promotions, Key: { id } }));
}
// --- Menu Categories ---
export type MenuCategory = {
  id: string;
  name: string;
  /** Position in lists and menus (lower first). */
  order: number;
  /** False for categories like Combos and Drinks, whose dishes need no recipe. Missing means true. */
  requiresRecipe?: boolean;
};
export type MenuCategoryInput = Omit<MenuCategory, "id">;
const byCategoryOrder = (a: MenuCategory, b: MenuCategory) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name);
export async function fetchMenuCategories({ allowCache = true }: FetchOptions = {}): Promise<MenuCategory[]> {
  try {
    const result = await (await getClient()).send(new ScanCommand({ TableName: TABLES.menuCategories }));
    return cacheValue("menu-categories", (result.Items || []) as MenuCategory[]).sort(byCategoryOrder);
  } catch (error) {
    if (!allowCache) throw error;
    const cached = cachedValue<MenuCategory[]>("menu-categories");
    if (cached) return cached.sort(byCategoryOrder);
    throw error;
  }
}
export async function createMenuCategory(input: MenuCategoryInput): Promise<MenuCategory> {
  const record: MenuCategory = { id: `category-${Date.now()}`, ...input };
  await (await getClient()).send(new PutCommand({ TableName: TABLES.menuCategories, Item: record }));
  return record;
}
/** Saves the category and copies a changed name onto the dishes that use it. */
export async function updateMenuCategory(id: string, input: MenuCategoryInput): Promise<void> {
  const docClient = await getClient();
  await docClient.send(new PutCommand({ TableName: TABLES.menuCategories, Item: { id, ...input } }));
  const dishes = await fetchMenuItems({ allowCache: false });
  await Promise.all(
    dishes
      .filter((d) => d.categoryId === id && d.category !== input.name)
      .map((d) =>
        docClient.send(
          new UpdateCommand({
            TableName: TABLES.menuItems,
            Key: { id: d.id },
            UpdateExpression: "SET category = :category",
            ExpressionAttributeValues: { ":category": input.name },
          })
        )
      )
  );
}
/** Refuses to delete a category that dishes still use. */
export async function deleteMenuCategory(id: string): Promise<void> {
  const docClient = await getClient();
  const dishes = await fetchMenuItems({ allowCache: false });
  if (dishes.some((d) => d.categoryId === id)) throw new Error("CATEGORY_IN_USE");
  await docClient.send(new DeleteCommand({ TableName: TABLES.menuCategories, Key: { id } }));
}
/**
 * One-time helper for dishes saved with free-text categories: creates a category for each distinct
 * name (reusing one with the same name, ignoring case) and links the dishes to it.
 * Returns how many dishes were linked.
 */
export async function importMenuCategoriesFromDishes(): Promise<number> {
  const docClient = await getClient();
  const [dishes, existing] = await Promise.all([fetchMenuItems({ allowCache: false }), fetchMenuCategories({ allowCache: false })]);
  const key = (n: string) => n.trim().toLocaleLowerCase();
  const byName = new Map(existing.map((c) => [key(c.name), c]));
  const unlinked = dishes.filter((d) => !d.categoryId && d.category?.trim());
  let order = existing.reduce((m, c) => Math.max(m, c.order ?? 0), 0);
  for (const d of unlinked) {
    if (byName.has(key(d.category))) continue;
    order += 1;
    byName.set(key(d.category), await createMenuCategory({ name: d.category.trim(), order, requiresRecipe: true }));
  }
  await Promise.all(
    unlinked.map((d) => {
      const c = byName.get(key(d.category))!;
      return docClient.send(
        new UpdateCommand({
          TableName: TABLES.menuItems,
          Key: { id: d.id },
          UpdateExpression: "SET categoryId = :categoryId, category = :category",
          ExpressionAttributeValues: { ":categoryId": c.id, ":category": c.name },
        })
      );
    })
  );
  return unlinked.length;
}
/** Ingredients used by an item that are currently out of stock (or deleted). */
export function getUnavailableIngredients(
  item: Pick<MenuItem, "ingredientIds">,
  ingredients: MenuIngredient[]
): MenuIngredient[] {
  const byId = new Map(ingredients.map((i) => [i.id, i]));
  return (item.ingredientIds ?? [])
    .map((id) => byId.get(id))
    .filter((i): i is MenuIngredient => !!i && !i.available);
}

/** An item is orderable when it is marked available, all its ingredients are in stock, and (if it has custom selections) at least one is available. */
export function isMenuItemAvailable(
  item: Pick<MenuItem, "available" | "ingredientIds" | "selectionOptions">,
  ingredients: MenuIngredient[]
): boolean {
  const options = item.selectionOptions ?? [];
  if (options.length > 0 && !options.some((o) => o.available)) return false;
  return item.available && getUnavailableIngredients(item, ingredients).length === 0;
}

// --- Ledger ---

export type LedgerEntry = {
  id: string;
  tipo: string;
  fecha: string;
  abono: string;
  cargo: string;
  descripcion: string;
  origen: string;
  destinoCLABE: string;
  destinoBeneficiario: string;
  notas: string;
};

export type LedgerEntryInput = Omit<LedgerEntry, "id">;

export async function fetchLedger(): Promise<LedgerEntry[]> {
  const docClient = await getClient();
  const result = await docClient.send(
    new ScanCommand({ TableName: TABLES.ledger })
  );
  return (result.Items || []) as LedgerEntry[];
}

export async function createLedgerEntry(entry: LedgerEntryInput): Promise<LedgerEntry> {
  const docClient = await getClient();
  const id = `ldg-${Date.now()}`;
  const item: LedgerEntry = { id, ...entry };

  await docClient.send(
    new PutCommand({ TableName: TABLES.ledger, Item: item })
  );

  return item;
}

export async function updateLedgerEntry(id: string, entry: LedgerEntryInput): Promise<void> {
  const docClient = await getClient();

  await docClient.send(
    new UpdateCommand({
      TableName: TABLES.ledger,
      Key: { id },
      UpdateExpression: "SET tipo = :tipo, fecha = :fecha, abono = :abono, cargo = :cargo, descripcion = :descripcion, origen = :origen, destinoCLABE = :destinoCLABE, destinoBeneficiario = :destinoBeneficiario, notas = :notas",
      ExpressionAttributeValues: {
        ":tipo": entry.tipo,
        ":fecha": entry.fecha,
        ":abono": entry.abono,
        ":cargo": entry.cargo,
        ":descripcion": entry.descripcion,
        ":origen": entry.origen,
        ":destinoCLABE": entry.destinoCLABE,
        ":destinoBeneficiario": entry.destinoBeneficiario,
        ":notas": entry.notas,
      },
    })
  );
}

export async function deleteLedgerEntry(id: string): Promise<void> {
  const docClient = await getClient();

  await docClient.send(
    new DeleteCommand({ TableName: TABLES.ledger, Key: { id } })
  );
}

// --- Purchases (one item per purchased line) ---
export type Purchase = {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  store: string;
  description: string;
  /** One of PURCHASE_CATEGORIES */
  category: string;
  quantity: string;
  unitPrice: string;
  /** Amount actually paid for the line; the source of truth for reports. */
  total: string;
  notes: string;
};
export type PurchaseInput = Omit<Purchase, "id">;
export async function fetchPurchases(): Promise<Purchase[]> {
  const docClient = await getClient();
  const items: Purchase[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const result = await docClient.send(
      new ScanCommand({ TableName: TABLES.purchases, ExclusiveStartKey: startKey })
    );
    items.push(...((result.Items || []) as Purchase[]));
    startKey = result.LastEvaluatedKey;
  } while (startKey);
  return items;
}
export async function createPurchase(input: PurchaseInput): Promise<Purchase> {
  const docClient = await getClient();
  const id = `pur-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const item: Purchase = { id, ...input };
  await docClient.send(new PutCommand({ TableName: TABLES.purchases, Item: item }));
  return item;
}
export async function updatePurchase(id: string, input: PurchaseInput): Promise<void> {
  const docClient = await getClient();
  await docClient.send(
    new PutCommand({ TableName: TABLES.purchases, Item: { id, ...input } })
  );
}
export async function deletePurchase(id: string): Promise<void> {
  const docClient = await getClient();
  await docClient.send(new DeleteCommand({ TableName: TABLES.purchases, Key: { id } }));
}
// --- Orders (in-person checkout) ---

/** A chosen variant/modifier option on an order line (size, topping, side...). */
export type OrderModifier = {
  groupId: string;
  group: string;
  id: string;
  name: string;
  /** Price delta added to the unit price (can be 0). */
  price: number;
};

export type OrderLineItem = {
  menuItemId: string;
  name: string;
  /** Price of ONE unit including modifiers (what Checkout/Stripe charge). */
  unitPrice: number;
  quantity: number;
  // --- Order module (all optional so Checkout lines stay valid) ---
  lineId?: string;
  /** Menu price before modifiers. */
  basePrice?: number;
  modifiers?: OrderModifier[];
  /** Special instructions for the kitchen ("no onions", "allergy: nuts"). */
  instructions?: string;
  /** Seat number at the table this line belongs to. */
  seat?: number;
};

/** A line removed from an order with a reason; kept for audit, never charged. */
export type VoidedLine = OrderLineItem & { voidReason: string; voidedAt: string };

/**
 * "sent" is for platform (delivery marketplace) orders: the kitchen ticket was sent and the order never goes through
 * checkout. Checkout, reports and the overview only look at open/held/paid orders, so "sent" stays out of them.
 * "partial" is a check with at least one split payment recorded and a balance still due; it keeps its table occupied.
 */
export type OrderStatus = "open" | "partial" | "paid" | "cancelled" | "held" | "sent";

export type ServiceType = "dine-in" | "takeout" | "platform";

/** Where an order originated. Marketplace orders are already paid by Uber. */
export type OrderSource = "pos" | "uber-eats" | "platform-ticket";
export type UberWorkflowStatus = "new" | "preparing" | "completed";

export type PaymentMethod = "cash" | "card" | "transfer" | "courtesy" | "other";
/** Methods that may be combined in a split payment. */
export type SplitPaymentMethod = "cash" | "card";
/**
 * One payment applied to an order. `method` is only cash/card when written by a split payment, but legacy
 * transfer/other orders are exposed as a synthetic payment at read time (see orderPayments.ts).
 */
export type OrderPayment = {
  /** "pay-<ts>-<rand>"; generated once per dialog attempt, so a retry can be detected. */
  id: string;
  method: PaymentMethod;
  /** MXN applied to the order balance (excludes change and tip). */
  amount: number;
  /** MXN tip paid on top of `amount` with this payment (split payments). Never reduces the balance. */
  tip?: number;
  paidAt: string;
  cashier?: string;
  // cash only
  currency?: Currency;
  exchangeRate?: number;
  /** Cash handed over, in `currency`. */
  amountTendered?: number;
  /** Change returned, in `currency`. */
  change?: number;
  // card only
  processingFee?: number;
  netAmount?: number;
};

export type Order = {
  id: string;
  createdAt: string;
  tableLabel: string;
  server: string;
  items: OrderLineItem[];
  subtotal: number;
  tax: number;
  tip: number;
  total: number;
  // Card processing fee and net amount received (card payments only;
  // 0 for cash). The customer is never charged this — it's cost tracking.
  processingFee: number;
  netAmount: number;
  status: OrderStatus;
  /** Immutable lifecycle events used for service-time reporting. */
  statusHistory?: Array<{ status: string; at: string }>;
  /** Completion timestamp for dispatch workflows such as Uber Eats. */
  completedAt?: string;
  paymentMethod: PaymentMethod;
  notes: string;
  // Set by the Stripe webhook once a card payment succeeds. Absent for cash
  // and for card orders that haven't been paid yet.
  stripeSessionId?: string;
  stripePaymentIntentId?: string | null;
  paidAt?: string;
  // When a table's check is split by item, each resulting sub-check shares the
  // table's label (so the floor plan stays occupied until all are paid) and
  // carries a human label like "Guest 1".
  splitLabel?: string;
  // --- Order module ---
  serviceType?: ServiceType;
  source?: OrderSource;
  /** Name shown by the marketplace tablet (for example Uber Eats, DiDi Food or Rappi). */
  platform?: "uber-eats" | "didi" | "rappi";
  /** Text recognized from the platform tablet, retained with the order for review. */
  platformTicketText?: string;
  /** When the platform received the order, as shown on its tablet ("YYYY-MM-DD HH:mm"). */
  platformOrderedAt?: string;
  /** Allergies read from the platform tablet, printed in their own block on the kitchen ticket. */
  allergies?: string;
  /** Marketplace order UUID, used to make webhook delivery idempotent. */
  uberOrderId?: string;
  uberDisplayId?: string;
  uberStoreId?: string;
  uberOrderState?: string;
  uberReadyForPickupAt?: string;
  /** Restaurant-facing dispatch state; marketplace payment does not close kitchen work. */
  uberWorkflowStatus?: UberWorkflowStatus;
  /** Default seat for new items (dine-in). */
  seat?: number;
  customerName?: string;
  /** Discount in pesos already applied to `total`. */
  discount?: number;
  discountType?: "percent" | "amount";
  discountValue?: number;
  /** Promotions in effect when the order was taken. Their discount is part of `discount` and recomputed from the lines. */
  promotions?: AppliedPromotion[];
  /** Part of `discount` that comes from promotions (e.g. 2x1). */
  promotionDiscount?: number;
  /** Extra fee (packaging, service) in pesos, taxed, included in `total`. */
  fee?: number;
  feeLabel?: string;
  voidedItems?: VoidedLine[];
  cancelReason?: string;
  heldAt?: string;
  /** S3 key of the bank-transfer proof (screenshot sent by the customer), for transfer payments. */
  transferEvidenceKey?: string;
  /** Number of print batches issued for this order. Incremented before each ticket is sent to a printer. */
  ticketPrintCount?: number;
  /** Items added by the most recent save of an order already sent to the kitchen; reprinted from the order card. */
  lastAdditions?: { items: OrderLineItem[]; at: string };
  mergedInto?: string;
  mergedFrom?: string[];
  splitFrom?: string;
  // --- Sale ticket ---
  /** Human-friendly sale code printed on the ticket, e.g. "CRL-20261108-007". Assigned when the order is first saved. */
  saleCode?: string;
  /** Who charged the sale (the signed-in user at payment time). */
  cashier?: string;
  /** Currency the customer paid in. All order amounts stay in MXN; this only affects the ticket. Default "MXN". */
  currency?: Currency;
  /** MXN per 1 USD at the time of payment (set when currency is USD). */
  exchangeRate?: number;
  /** Cash handed over by the customer, in `currency`. */
  amountTendered?: number;
  /** Change returned to the customer, in `currency`. */
  change?: number;
  /** Payments applied to this order, in order. Absent on orders paid before split payment existed. */
  payments?: OrderPayment[];
  /** Sum of `payments[].amount` (MXN). Denormalized so recordPayment can condition on it. */
  amountPaid?: number;
};

export type Currency = "MXN" | "USD";

// --- Order metadata (counters, settings) ---
// Stored in the orders table next to the orders; filtered out of order lists.

/** Id prefix for non-order records (sale-code counters, exchange rate) in the orders table. */
export const META_ID_PREFIX = "meta-";

const EXCHANGE_RATE_ID = `${META_ID_PREFIX}exchange-rate`;
const UBER_EATS_ENABLED_ID = `${META_ID_PREFIX}uber-eats-enabled`;

/**
 * Next sale code, e.g. "CRL-20261108-007": a per-day sequence kept by an atomic
 * DynamoDB counter, so two tablets can never get the same code. Returns
 * undefined if the counter fails (the order must still be saved).
 */
export async function nextSaleCode(now: Date = new Date()): Promise<string | undefined> {
  try {
    const day = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
    const docClient = await getClient();
    const res = await docClient.send(
      new UpdateCommand({
        TableName: TABLES.orders,
        Key: { id: `${META_ID_PREFIX}sale-seq-${day}` },
        UpdateExpression: "ADD seq :one",
        ExpressionAttributeValues: { ":one": 1 },
        ReturnValues: "UPDATED_NEW",
      })
    );
    const seq = Number(res.Attributes?.seq ?? 0);
    return `CRL-${day}-${String(seq).padStart(3, "0")}`;
  } catch (err) {
    console.error("Failed to generate sale code:", err);
    return undefined;
  }
}

export type ExchangeRate = { rate: number; updatedAt: string; updatedBy: string };

/** Current MXN-per-USD rate, shared by every device. Null until it is first set. */
export async function getExchangeRate(): Promise<ExchangeRate | null> {
  const docClient = await getClient();
  const res = await docClient.send(
    new GetCommand({ TableName: TABLES.orders, Key: { id: EXCHANGE_RATE_ID } })
  );
  const item = res.Item as (ExchangeRate & { id: string }) | undefined;
  return item && item.rate > 0 ? { rate: item.rate, updatedAt: item.updatedAt, updatedBy: item.updatedBy } : null;
}

export async function setExchangeRate(rate: number, updatedBy: string): Promise<ExchangeRate> {
  const record = { rate, updatedAt: new Date().toISOString(), updatedBy };
  const docClient = await getClient();
  await docClient.send(
    new PutCommand({ TableName: TABLES.orders, Item: { id: EXCHANGE_RATE_ID, ...record } })
  );
  return record;
}

/** Whether the restaurant-facing Uber Eats dispatch board is enabled. Defaults to enabled. */
export async function getUberEatsEnabled(): Promise<boolean> {
  const docClient = await getClient();
  const res = await docClient.send(new GetCommand({ TableName: TABLES.orders, Key: { id: UBER_EATS_ENABLED_ID } }));
  return res.Item?.enabled !== false;
}

/** Shared across devices; does not affect existing Uber orders or their history. */
export async function setUberEatsEnabled(enabled: boolean, updatedBy: string): Promise<void> {
  const docClient = await getClient();
  await docClient.send(new PutCommand({ TableName: TABLES.orders, Item: { id: UBER_EATS_ENABLED_ID, enabled, updatedAt: new Date().toISOString(), updatedBy } }));
}

export type OrderInput = Omit<Order, "id" | "createdAt">;

export async function fetchOrders(): Promise<Order[]> {
  try {
  const result = await (await getClient()).send(new ScanCommand({ TableName: TABLES.orders }));
  const items = ((result.Items || []) as Order[]).filter(
    // Cash reconciliations and metadata (counters, settings) share this table; they are not orders.
    (o) => !String(o.id).startsWith(CORTE_ID_PREFIX) && !String(o.id).startsWith(META_ID_PREFIX)
  );
  const sorted = items.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  cacheOrders(sorted);
  return sorted;
  } catch (error) {
    const cached = cachedOrders();
    if (cached.length) return cached;
    throw error;
  }
}

// --- Cash reconciliation (Corte de Caja) ---

/** Id prefix that distinguishes reconciliation records from orders. */
export const CORTE_ID_PREFIX = "corte-";

/** An attached file (e.g. a purchase receipt) stored in S3. */
export type CashEvidence = {
  key: string;
  name: string;
  contentType: string;
};

/** A saved end-of-day cash reconciliation, kept for manager review. */
export type CashReconciliation = {
  id: string;
  createdAt: string;
  createdBy: string;
  openingFloat: number;
  cashSales: number;
  cashTips: number;
  expectedCash: number;
  countedCash: number;
  /** counted − expected: positive = over, negative = short. */
  difference: number;
  cashOrderCount: number;
  cardCount: number;
  cardTotal: number;
  cardFees: number;
  transferCount: number;
  transferTotal: number;
  bankTotal: number;
  comments: string;
  /** Receipts / proof explaining differences (S3 keys). */
  evidence?: CashEvidence[];
  /** Set when another manager marks the corte as reviewed. */
  reviewedBy?: string;
  reviewedAt?: string;
};

export type CashReconciliationInput = Omit<
  CashReconciliation,
  "id" | "createdAt" | "reviewedBy" | "reviewedAt"
>;

/** Persist a reconciliation. Returns the saved record. */
export async function saveCashReconciliation(
  input: CashReconciliationInput
): Promise<CashReconciliation> {
  const docClient = await getClient();
  const record: CashReconciliation = {
    id: `${CORTE_ID_PREFIX}${Date.now()}`,
    createdAt: new Date().toISOString(),
    ...input,
  };
  await docClient.send(
    new PutCommand({ TableName: TABLES.orders, Item: record })
  );
  return record;
}

/** All saved reconciliations, newest first. */
export async function fetchCashReconciliations(): Promise<CashReconciliation[]> {
  const docClient = await getClient();
  const result = await docClient.send(
    new ScanCommand({
      TableName: TABLES.orders,
      FilterExpression: "begins_with(id, :p)",
      ExpressionAttributeValues: { ":p": CORTE_ID_PREFIX },
    })
  );
  const items = (result.Items || []) as CashReconciliation[];
  return items.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
}

/** Record that a manager reviewed a reconciliation. */
export async function markCashReconciliationReviewed(
  id: string,
  reviewer: string
): Promise<string> {
  const docClient = await getClient();
  const reviewedAt = new Date().toISOString();
  await docClient.send(
    new UpdateCommand({
      TableName: TABLES.orders,
      Key: { id },
      ConditionExpression: "attribute_exists(id)",
      UpdateExpression: "SET reviewedBy = :r, reviewedAt = :t",
      ExpressionAttributeValues: { ":r": reviewer, ":t": reviewedAt },
    })
  );
  return reviewedAt;
}

/** Read a single order by id — used to poll for card-payment confirmation. */
export async function getOrder(id: string): Promise<Order | null> {
  const docClient = await getClient();
  const result = await docClient.send(
    new GetCommand({ TableName: TABLES.orders, Key: { id } })
  );
  return (result.Item as Order | undefined) ?? null;
}

/**
 * Fetch all open checks (orders with status "open" or "partial"), newest first. Used by the
 * checkout floor plan to know which tables are occupied and to load a table's
 * in-progress cart.
 */
export async function fetchOpenChecks(): Promise<Order[]> {
  const docClient = await getClient();
  const result = await docClient.send(
    new ScanCommand({
      TableName: TABLES.orders,
      FilterExpression: "#s IN (:open, :partial)",
      ExpressionAttributeNames: { "#s": "status" },
      ExpressionAttributeValues: { ":open": "open" as OrderStatus, ":partial": "partial" as OrderStatus },
    })
  );
  const items = (result.Items || []) as Order[];
  return items.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
}

/** The cart + running totals persisted on an open check. */
export type OpenCheckInput = {
  tableLabel: string;
  server: string;
  items: OrderLineItem[];
  subtotal: number;
  tax: number;
  total: number;
  notes: string;
};

/**
 * Create or update the open check for a table so an in-progress cart survives
 * page refreshes and is shared across devices. If `id` is provided the existing
 * check is updated; otherwise a new open order is created. Tip/payment method
 * are left at their defaults until payout. Returns the order id.
 */
export async function saveOpenCheck(
  id: string | null,
  check: OpenCheckInput
): Promise<string> {
  const docClient = await getClient();

  if (id) {
    await docClient.send(
      new UpdateCommand({
        TableName: TABLES.orders,
        Key: { id },
        // Only touch checks that are still open — never a paid/cancelled one.
        ConditionExpression: "attribute_exists(id) AND #s = :open",
        UpdateExpression:
          "SET tableLabel = :tableLabel, #srv = :server, #itms = :items, " +
          "subtotal = :subtotal, tax = :tax, #tot = :total, notes = :notes",
        ExpressionAttributeNames: {
          "#s": "status",
          "#srv": "server",
          "#itms": "items",
          "#tot": "total",
        },
        ExpressionAttributeValues: {
          ":open": "open" as OrderStatus,
          ":tableLabel": check.tableLabel,
          ":server": check.server,
          ":items": check.items,
          ":subtotal": check.subtotal,
          ":tax": check.tax,
          ":total": check.total,
          ":notes": check.notes,
        },
      })
    );
    return id;
  }

  const newId = `ord-${Date.now()}`;
  const record: Order = {
    id: newId,
    saleCode: await nextSaleCode(),
    createdAt: new Date().toISOString(),
    tableLabel: check.tableLabel,
    server: check.server,
    items: check.items,
    subtotal: check.subtotal,
    tax: check.tax,
    tip: 0,
    total: check.total,
    processingFee: 0,
    netAmount: 0,
    status: "open",
    paymentMethod: "cash",
    notes: check.notes,
  };
  await docClient.send(
    new PutCommand({ TableName: TABLES.orders, Item: record })
  );
  return newId;
}

/**
 * Replace several still-open checks with one new open check. The original
 * records remain in the ledger as cancelled entries pointing at the new check,
 * rather than being deleted, so an accidental merge remains auditable.
 */
export async function mergeOpenChecks(
  checks: Order[],
  server: string,
  taxRate: number
): Promise<Order> {
  if (checks.length < 2) throw new Error("Select at least two open checks to merge.");

  const fresh = await Promise.all(checks.map((check) => getOrder(check.id)));
  if (fresh.some((check) => !check || check.status !== "open")) {
    throw new Error("One or more checks are no longer open.");
  }
  const sources = fresh as Order[];

  // Keep distinct item customizations separate while combining identical lines.
  const byLine = new Map<string, OrderLineItem>();
  for (const source of sources) {
    for (const item of source.items) {
      const key = JSON.stringify([
        item.menuItemId,
        item.name,
        item.unitPrice,
        item.modifiers ?? [],
        item.instructions ?? "",
        item.seat ?? null,
      ]);
      const existing = byLine.get(key);
      if (existing) existing.quantity += item.quantity;
      else byLine.set(key, item.modifiers ? { ...item, modifiers: [...item.modifiers] } : { ...item });
    }
  }
  const items = Array.from(byLine.values());
  const subtotal = Math.round(items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0) * 100) / 100;
  const tax = Math.round(subtotal * taxRate * 100) / 100;
  const id = `ord-${Date.now()}`;
  const merged: Order = {
    id,
    saleCode: await nextSaleCode(),
    createdAt: new Date().toISOString(),
    tableLabel: sources[0].tableLabel,
    server: server || sources[0].server,
    items,
    subtotal,
    tax,
    tip: 0,
    total: Math.round((subtotal + tax) * 100) / 100,
    processingFee: 0,
    netAmount: 0,
    status: "open",
    paymentMethod: "cash",
    notes: sources.map((source) => source.notes).filter(Boolean).join(" | "),
    mergedFrom: sources.map((source) => source.id),
  };

  const docClient = await getClient();
  await docClient.send(new PutCommand({ TableName: TABLES.orders, Item: merged }));
  for (const source of sources) {
    await docClient.send(
      new UpdateCommand({
        TableName: TABLES.orders,
        Key: { id: source.id },
        ConditionExpression: "#s = :open",
        UpdateExpression: "SET #s = :cancelled, mergedInto = :mergedInto, cancelReason = :reason",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: {
          ":open": "open" as OrderStatus,
          ":cancelled": "cancelled" as OrderStatus,
          ":mergedInto": id,
          ":reason": `Merged into ${id}`,
        },
      })
    );
  }
  return merged;
}

/**
 * Persist the final tip/total on an open check without closing it. Used for the
 * card path, where the order must stay "open" for the Stripe webhook to flip it
 * to "paid" — but we still want the chosen tip recorded on the order.
 */
export async function setOpenCheckTip(
  id: string,
  tip: number,
  total: number
): Promise<void> {
  const docClient = await getClient();
  await docClient.send(
    new UpdateCommand({
      TableName: TABLES.orders,
      Key: { id },
      ConditionExpression: "attribute_exists(id) AND #s = :open",
      UpdateExpression: "SET tip = :tip, #tot = :total, paymentMethod = :pm",
      ExpressionAttributeNames: { "#s": "status", "#tot": "total" },
      ExpressionAttributeValues: {
        ":open": "open" as OrderStatus,
        ":tip": tip,
        ":total": total,
        ":pm": "card" as PaymentMethod,
      },
    })
  );
}


/**
 * Pay out (close) an open check. Sets the final tip/total/payment method and
 * flips status to "paid", which frees the table. Card payments
 * are cashier-confirmed and close immediately like the other payment methods.
 */
export async function closeCheckPaid(
  id: string,
  finalize: {
    tip: number;
    total: number;
    paymentMethod: PaymentMethod;
    /** S3 key of the transfer proof image, when one was attached. */
    transferEvidenceKey?: string;
    /** Sale-ticket details (see Order). */
    cashier?: string;
    currency?: Currency;
    exchangeRate?: number;
    amountTendered?: number;
    change?: number;
    /** Optional external payment reference, if one is available. */
    stripePaymentIntentId?: string;
    processingFee?: number;
    netAmount?: number;
  }
): Promise<{ paidAt: string }> {
  const docClient = await getClient();
  const paidAt = new Date().toISOString();
  const extras: Record<string, unknown> = {
    transferEvidenceKey: finalize.transferEvidenceKey,
    cashier: finalize.cashier,
    currency: finalize.currency,
    exchangeRate: finalize.exchangeRate,
    amountTendered: finalize.amountTendered,
    change: finalize.change,
    stripePaymentIntentId: finalize.stripePaymentIntentId,
    processingFee: finalize.processingFee,
  };
  // Only write the optional fields that have a value.
  const names: Record<string, string> = { "#s": "status", "#tot": "total" };
  const values: Record<string, unknown> = {
    ":open": "open" as OrderStatus,
    ":paid": "paid" as OrderStatus,
    ":tip": finalize.tip,
    ":total": finalize.total,
    ":net": finalize.netAmount ?? finalize.total,
    ":pm": finalize.paymentMethod,
    ":paidAt": paidAt,
    ":emptyHistory": [],
    ":paidHistory": [{ status: "paid", at: paidAt }],
  };
  let extraSet = "";
  for (const [key, value] of Object.entries(extras)) {
    if (value === undefined) continue;
    names[`#x_${key}`] = key;
    values[`:x_${key}`] = value;
    extraSet += `, #x_${key} = :x_${key}`;
  }
  await docClient.send(
    new UpdateCommand({
      TableName: TABLES.orders,
      Key: { id },
      ConditionExpression: "attribute_exists(id) AND #s = :open",
      UpdateExpression:
        "SET #s = :paid, tip = :tip, #tot = :total, paymentMethod = :pm, " +
        "netAmount = :net, paidAt = :paidAt, statusHistory = list_append(if_not_exists(statusHistory, :emptyHistory), :paidHistory)" +
        extraSet,
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    })
  );
  return { paidAt };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
/**
 * Record one or more split payments (cash and/or card) against an order in one conditional update, so a
 * cash + card checkout is stored atomically:
 * - `expectedPaid` must equal the order's current `amountPaid` (optimistic concurrency: two devices cannot both
 *   take the last of the balance, and a duplicate write of the same payment is rejected);
 * - the first payment writes the order's base `tip` and `total`;
 * - each payment's own `tip` is added to the order's `tip` and `total` and to `amountPaid`, so it never
 *   reduces the balance (`total - amountPaid`);
 * - when the new paid amount reaches `total` the order becomes "paid" and gets the order-level summary fields
 *   (paymentMethod = card if any card payment, processingFee/netAmount summed over card payments);
 *   otherwise it becomes "partial".
 * `existing` is the payments already recorded (as last read). Throws if the order changed since.
 */
export async function recordPayment(
  orderId: string,
  payments: OrderPayment | OrderPayment[],
  opts: { expectedPaid: number; existing: OrderPayment[]; tip: number; total: number }
): Promise<{ status: "partial" | "paid"; amountPaid: number; paidAt: string }> {
  const docClient = await getClient();
  const batch = Array.isArray(payments) ? payments : [payments];
  if (batch.length === 0) throw new Error("recordPayment needs at least one payment");
  const payment = batch[batch.length - 1];
  const batchAmount = round2(batch.reduce((s, p) => s + p.amount, 0));
  const paymentTip = round2(batch.reduce((s, p) => s + (p.tip ?? 0), 0));
  const newPaid = round2(opts.expectedPaid + batchAmount + paymentTip);
  // `opts.total` excludes the payments' tips, so tips do not count toward paying off the check.
  const isFinal = opts.expectedPaid + batchAmount >= opts.total - 0.005;
  const all = [...opts.existing, ...batch];
  const names: Record<string, string> = { "#s": "status", "#pay": "payments" };
  const values: Record<string, unknown> = {
    ":open": "open" as OrderStatus,
    ":partial": "partial" as OrderStatus,
    ":next": (isFinal ? "paid" : "partial") as OrderStatus,
    ":zero": 0,
    ":expectedPaid": opts.expectedPaid,
    ":newPaid": newPaid,
    ":empty": [],
    ":new": batch,
  };
  let update =
    "SET #s = :next, #pay = list_append(if_not_exists(#pay, :empty), :new), amountPaid = :newPaid";
  // The first payment sets the base tip and total; every payment adds its own tip to both.
  names["#tot"] = "total";
  if (opts.existing.length === 0) {
    values[":tip"] = round2(opts.tip + paymentTip);
    values[":total"] = round2(opts.total + paymentTip);
    update += ", tip = :tip, #tot = :total";
  } else if (paymentTip > 0) {
    values[":ptip"] = paymentTip;
    update += ", tip = if_not_exists(tip, :zero) + :ptip, #tot = #tot + :ptip";
  }
  if (payment.cashier) {
    names["#cashier"] = "cashier";
    values[":cashier"] = payment.cashier;
    update += ", #cashier = :cashier";
  }
  if (isFinal) {
    const cardPayments = all.filter((p) => p.method === "card");
    const fee = round2(cardPayments.reduce((s, p) => s + (p.processingFee ?? 0), 0));
    const cardNet = round2(cardPayments.reduce((s, p) => s + (p.netAmount ?? p.amount), 0));
    const otherAmount = round2(all.filter((p) => p.method !== "card").reduce((s, p) => s + p.amount + (p.tip ?? 0), 0));
    values[":pm"] = cardPayments.length > 0 ? "card" : "cash";
    values[":fee"] = fee;
    values[":net"] = round2(cardNet + otherAmount);
    values[":paidAt"] = payment.paidAt;
    values[":emptyHistory"] = [];
    values[":paidHistory"] = [{ status: "paid", at: payment.paidAt }];
    update +=
      ", paymentMethod = :pm, processingFee = :fee, netAmount = :net, paidAt = :paidAt, " +
      "statusHistory = list_append(if_not_exists(statusHistory, :emptyHistory), :paidHistory)";
    // A single payment keeps the order-level cash fields exactly as a legacy single payment.
    if (all.length === 1 && payment.method === "cash") {
      for (const [k, v] of Object.entries({
        currency: payment.currency,
        exchangeRate: payment.exchangeRate,
        amountTendered: payment.amountTendered,
        change: payment.change,
      })) {
        if (v === undefined) continue;
        names[`#x_${k}`] = k;
        values[`:x_${k}`] = v;
        update += `, #x_${k} = :x_${k}`;
      }
    }
  }
  await docClient.send(
    new UpdateCommand({
      TableName: TABLES.orders,
      Key: { id: orderId },
      ConditionExpression:
        "attribute_exists(id) AND #s IN (:open, :partial) AND " +
        "((attribute_not_exists(amountPaid) AND :expectedPaid = :zero) OR amountPaid = :expectedPaid)",
      UpdateExpression: update,
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    })
  );
  return { status: isFinal ? "paid" : "partial", amountPaid: newPaid, paidAt: payment.paidAt };
}
export async function createOrder(order: OrderInput): Promise<Order> {
  const docClient = await getClient();
  const id = `ord-${Date.now()}`;
  const record: Order = {
    id,
    createdAt: new Date().toISOString(),
    ...order,
    saleCode: order.saleCode ?? (await nextSaleCode()),
  };

  await docClient.send(
    new PutCommand({ TableName: TABLES.orders, Item: record })
  );

  return record;
}

/** One sub-check produced by splitting a table's check by item. */
export type SplitBucket = {
  label: string; // e.g. "Guest 1"
  items: OrderLineItem[];
  subtotal: number;
  tax: number;
  total: number;
};

/**
 * Undo a split: merge all OPEN checks for a table back into a single open
 * check (summing their items by menu item), then delete the rest. Only touches
 * open checks, so any already-paid sub-check is left alone. Returns the merged
 * check, or null if the table has no open checks.
 *
 * `taxRate` is applied to the merged subtotal so the single check's tax/total
 * are consistent.
 */
export async function unsplitCheck(
  tableLabel: string,
  server: string,
  taxRate: number
): Promise<Order | null> {
  const docClient = await getClient();
  const open = (await fetchOpenChecks()).filter(
    (o) => o.tableLabel === tableLabel
  );
  if (open.length === 0) return null;
  // A check with payments cannot be merged: its paid amount would be lost.
  if (open.some((o) => (o.amountPaid ?? 0) > 0 || o.status === "partial")) {
    throw new Error("A check with payments cannot be merged.");
  }
  // Merge all items by menuItemId.
  const byItem = new Map<string, OrderLineItem>();
  for (const check of open) {
    for (const line of check.items) {
      const existing = byItem.get(line.menuItemId);
      if (existing) existing.quantity += line.quantity;
      else byItem.set(line.menuItemId, { ...line });
    }
  }
  const items = Array.from(byItem.values());
  const subtotal =
    Math.round(items.reduce((s, l) => s + l.unitPrice * l.quantity, 0) * 100) /
    100;
  const tax = Math.round(subtotal * taxRate * 100) / 100;
  const total = Math.round((subtotal + tax) * 100) / 100;

  // Keep the earliest check as the merged one; delete the others.
  const sorted = [...open].sort((a, b) =>
    (a.createdAt ?? "").localeCompare(b.createdAt ?? "")
  );
  const keep = sorted[0];
  // Build the merged record WITHOUT a splitLabel key (the document client
  // rejects undefined values), so it becomes a normal single check again.
  const merged: Order = {
    id: keep.id,
    createdAt: keep.createdAt,
    tableLabel,
    server,
    items,
    subtotal,
    tax,
    tip: 0,
    total,
    processingFee: 0,
    netAmount: 0,
    status: "open",
    paymentMethod: "cash",
    notes: keep.notes ?? "",
  };

  await docClient.send(
    new PutCommand({ TableName: TABLES.orders, Item: merged })
  );
  for (const check of sorted.slice(1)) {
    await docClient.send(
      new DeleteCommand({ TableName: TABLES.orders, Key: { id: check.id } })
    );
  }

  return merged;
}

/**
 * Split one open check into several open sub-checks, one per bucket. Each
 * sub-check keeps the table's label (so the floor plan stays occupied until
 * every sub-check is paid) and gets a `splitLabel`. The original check is
 * deleted. Buckets with no items are skipped. Returns the created sub-checks.
 *
 * Only proceeds if the original is still "open" (not already paid/split-away).
 */
export async function splitCheckByItem(
  originalId: string,
  tableLabel: string,
  server: string,
  buckets: SplitBucket[]
): Promise<Order[]> {
  const docClient = await getClient();

  // Guard: make sure the original still exists and is open.
  const existing = await getOrder(originalId);
  if (!existing || existing.status !== "open") {
    throw new Error("Check is no longer open; cannot split.");
  }

  const nonEmpty = buckets.filter((b) => b.items.length > 0);
  if (nonEmpty.length < 2) {
    throw new Error("A split needs at least two non-empty sub-checks.");
  }

  const now = Date.now();
  // Each split check is an independent order and therefore needs a distinct
  // receipt/order number.
  const saleCodes = await Promise.all(nonEmpty.map(() => nextSaleCode()));
  const created: Order[] = nonEmpty.map((b, i) => ({
    id: `${originalId}-s${i + 1}-${now}`,
    createdAt: new Date().toISOString(),
    saleCode: saleCodes[i],
    tableLabel,
    server,
    items: b.items,
    subtotal: b.subtotal,
    tax: b.tax,
    tip: 0,
    total: b.total,
    processingFee: 0,
    netAmount: 0,
    status: "open",
    paymentMethod: "cash",
    notes: "",
    splitLabel: b.label,
  }));

  // Write all sub-checks, then remove the original.
  for (const sub of created) {
    await docClient.send(
      new PutCommand({ TableName: TABLES.orders, Item: sub })
    );
  }
  await docClient.send(
    new DeleteCommand({ TableName: TABLES.orders, Key: { id: originalId } })
  );

  return created;
}

export async function updateOrderStatus(
  id: string,
  status: OrderStatus,
  paymentMethod: PaymentMethod
): Promise<void> {
  const docClient = await getClient();

  await docClient.send(
    new UpdateCommand({
      TableName: TABLES.orders,
      Key: { id },
      // A partially paid order is only closed by recordPayment; it cannot be marked paid or cancelled here.
      ConditionExpression: "attribute_not_exists(#s) OR #s <> :partial",
      UpdateExpression: "SET #s = :status, paymentMethod = :paymentMethod",
      ExpressionAttributeNames: { "#s": "status" },
      ExpressionAttributeValues: {
        ":status": status,
        ":paymentMethod": paymentMethod,
        ":partial": "partial" as OrderStatus,
      },
    })
  );
}

/**
 * Atomically allocate the next printed-ticket copy number for an order.
 * This happens before dispatching to the printer: an uncertain printer result
 * must still consume a number, so a retry can never be mistaken for the
 * original ticket.
 */
export async function claimOrderTicketPrint(id: string): Promise<Order> {
  const docClient = await getClient();
  const result = await docClient.send(
    new UpdateCommand({
      TableName: TABLES.orders,
      Key: { id },
      ConditionExpression: "attribute_exists(id)",
      UpdateExpression: "ADD ticketPrintCount :one",
      ExpressionAttributeValues: { ":one": 1 },
      ReturnValues: "ALL_NEW",
    }),
  );
  if (!result.Attributes) throw new Error("Order not found");
  return result.Attributes as Order;
}

export async function deleteOrder(id: string): Promise<void> {
  const docClient = await getClient();

  await docClient.send(
    new DeleteCommand({
      TableName: TABLES.orders,
      Key: { id },
      // A partially paid order holds money already taken; it cannot be deleted.
      ConditionExpression: "attribute_not_exists(#s) OR #s <> :partial",
      ExpressionAttributeNames: { "#s": "status" },
      ExpressionAttributeValues: { ":partial": "partial" as OrderStatus },
    })
  );
}
// --- Reservations ---

export type ReservationStatus =
  | "pending"
  | "confirmed"
  | "seated"
  | "completed"
  | "cancelled"
  | "no-show";

export type Reservation = {
  id: string;
  createdAt: string;
  guestName: string;
  phone: string;
  partySize: number;
  /** Local date, YYYY-MM-DD. */
  date: string;
  /** Local time, HH:mm (24h). */
  time: string;
  /** Table label, matching the checkout floor plan. Empty if unassigned. */
  tableLabel: string;
  status: ReservationStatus;
  notes: string;
};

export type ReservationInput = Omit<Reservation, "id" | "createdAt">;

/** All reservations, soonest first. */
export async function fetchReservations(): Promise<Reservation[]> {
  const docClient = await getClient();
  const result = await docClient.send(
    new ScanCommand({ TableName: TABLES.reservations })
  );
  const items = (result.Items || []) as Reservation[];
  return items.sort((a, b) =>
    `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)
  );
}

export async function createReservation(input: ReservationInput): Promise<Reservation> {
  const docClient = await getClient();
  const record: Reservation = {
    id: `res-${Date.now()}`,
    createdAt: new Date().toISOString(),
    ...input,
  };

  await docClient.send(
    new PutCommand({ TableName: TABLES.reservations, Item: record })
  );

  return record;
}

export async function updateReservation(id: string, input: ReservationInput): Promise<void> {
  const docClient = await getClient();

  await docClient.send(
    new UpdateCommand({
      TableName: TABLES.reservations,
      Key: { id },
      ConditionExpression: "attribute_exists(id)",
      UpdateExpression:
        "SET guestName = :guestName, phone = :phone, partySize = :partySize, #d = :date, #t = :time, tableLabel = :tableLabel, #s = :status, notes = :notes",
      ExpressionAttributeNames: { "#d": "date", "#t": "time", "#s": "status" },
      ExpressionAttributeValues: {
        ":guestName": input.guestName,
        ":phone": input.phone,
        ":partySize": input.partySize,
        ":date": input.date,
        ":time": input.time,
        ":tableLabel": input.tableLabel,
        ":status": input.status,
        ":notes": input.notes,
      },
    })
  );
}

export async function setReservationStatus(id: string, status: ReservationStatus): Promise<void> {
  const docClient = await getClient();

  await docClient.send(
    new UpdateCommand({
      TableName: TABLES.reservations,
      Key: { id },
      ConditionExpression: "attribute_exists(id)",
      UpdateExpression: "SET #s = :status",
      ExpressionAttributeNames: { "#s": "status" },
      ExpressionAttributeValues: { ":status": status },
    })
  );
}

export async function deleteReservation(id: string): Promise<void> {
  const docClient = await getClient();

  await docClient.send(
    new DeleteCommand({ TableName: TABLES.reservations, Key: { id } })
  );
}

// --- Employees & weekly payroll receipts ---
import type { BankAccount } from "./bankAccount";
import { generateBadgeId } from "./badgeId";

export type EmployeeDocumentType =
  | "actaNacimiento"
  | "cedulaProfesional"
  | "certificadoEstudios"
  | "comprobanteDomicilio"
  | "constanciaSituacionFiscal"
  | "contactosEmergencia"
  | "curp"
  | "ine"
  | "manifestacionActividadAdicional"
  | "numeroSeguroSocial"
  | "solicitudEmpleo";

/** A file attached to an employee, stored in S3. */
export type EmployeeDocument = {
  key: string;
  name: string;
  contentType: string;
  type: EmployeeDocumentType;
  uploadedAt: string;
};

export type EmployeePayMethod = "cash" | "transfer";

/** Payment method printed on a receipt ("other" has a free-text description). */
export type ReceiptPayMethod = EmployeePayMethod | "other";

export type EmergencyContact = {
  name: string;
  relationship: string;
  phone: string;
};

export type Employee = {
  id: string;
  createdAt: string;
  fullName: string;
  /** Optional 4-digit employee number, unique across employees (kept as text to preserve leading zeros). */
  employeeNumber?: string;
  /** Auto-generated, immutable badge ID (CRAL-YYYYMMDD-INITIALS) encoded in the badge QR. */
  badgeId?: string;
  position: string;
  phone: string;
  email: string;
  address: string;
  emergencyContacts: EmergencyContact[];
  /** Mexican tax / social-security identifiers. */
  curp: string;
  rfc: string;
  nss: string;
  /** Hire date, YYYY-MM-DD. */
  hireDate: string;
  /** Fixed weekly salary in MXN. */
  weeklySalary: number;
  paymentMethod: EmployeePayMethod;
  /** Bank account for transfer payments. */
  bankAccount?: BankAccount;
  active: boolean;
  notes: string;
  documents: EmployeeDocument[];
  /** S3 key of the ID-badge photo. */
  photoKey?: string;
};


export type EmployeeInput = Omit<Employee, "id" | "createdAt">;

export async function fetchEmployees(): Promise<Employee[]> {
  const docClient = await getClient();
  const result = await docClient.send(new ScanCommand({ TableName: TABLES.employees }));
  const items = ((result.Items || []) as (Employee & { emergencyContact?: string })[]).map((e) => {
    // Records saved before multiple contacts existed hold a single free-text string.
    const { emergencyContact: legacy, ...rest } = e;
    const contacts = e.emergencyContacts ?? (legacy?.trim() ? [{ name: legacy.trim(), relationship: "", phone: "" }] : []);
    return { ...rest, employeeNumber: e.employeeNumber ?? "", email: e.email ?? "", emergencyContacts: contacts, documents: e.documents ?? [] } as Employee;
  });
  return items.sort((a, b) => a.fullName.localeCompare(b.fullName));
}

export async function createEmployee(input: EmployeeInput): Promise<Employee> {
  const docClient = await getClient();
  const createdAt = new Date().toISOString();
  const existing = await fetchEmployees();
  const record: Employee = {
    id: `emp-${Date.now()}`,
    createdAt,
    ...input,
    badgeId: generateBadgeId({ ...input, createdAt }, existing.map((e) => e.badgeId ?? "")),
  };
  await docClient.send(new PutCommand({ TableName: TABLES.employees, Item: record }));
  return record;
}

/** Gives every employee without a badge ID one, saving it. Returns the updated list. */
export async function ensureBadgeIds(employees: Employee[]): Promise<Employee[]> {
  const taken = employees.map((e) => e.badgeId ?? "").filter(Boolean);
  const result: Employee[] = [];
  for (const e of employees) {
    if (e.badgeId) {
      result.push(e);
      continue;
    }
    const badgeId = generateBadgeId(e, taken);
    taken.push(badgeId);
    const updated = { ...e, badgeId };
    await updateEmployee(updated);
    result.push(updated);
  }
  return result;
}
export async function updateEmployee(employee: Employee): Promise<void> {
  const docClient = await getClient();
  await docClient.send(
    new PutCommand({
      TableName: TABLES.employees,
      Item: employee,
      ConditionExpression: "attribute_exists(id)",
    })
  );
}

export async function deleteEmployee(id: string): Promise<void> {
  const docClient = await getClient();
  await docClient.send(new DeleteCommand({ TableName: TABLES.employees, Key: { id } }));
}

export type AssetCategory = "kitchenFurniture" | "diningFurniture" | "utensil" | "consumable";

/** A company asset (equipment, utensils, consumables). total = quantity * unitPrice. */
export type Asset = {
  id: string;
  createdAt: string;
  description: string;
  quantity: number;
  unit: string;
  category: AssetCategory;
  unitPrice: number;
  total: number;
  /** Tax included in total, as a fraction (0.08 = 8% IVA). Absent when no tax was applied. */
  taxRate?: number;
};

export type AssetInput = Omit<Asset, "id" | "createdAt">;

export async function fetchAssets(): Promise<Asset[]> {
  const docClient = await getClient();
  const items: Asset[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const result = await docClient.send(new ScanCommand({ TableName: TABLES.assets, ExclusiveStartKey: startKey }));
    items.push(...((result.Items || []) as Asset[]));
    startKey = result.LastEvaluatedKey;
  } while (startKey);
  return items.sort((a, b) => a.description.localeCompare(b.description));
}

export async function createAsset(input: AssetInput): Promise<Asset> {
  const docClient = await getClient();
  const record: Asset = { id: `asset-${Date.now()}`, createdAt: new Date().toISOString(), ...input };
  await docClient.send(new PutCommand({ TableName: TABLES.assets, Item: record }));
  return record;
}

export async function updateAsset(asset: Asset): Promise<void> {
  const docClient = await getClient();
  await docClient.send(
    new PutCommand({ TableName: TABLES.assets, Item: asset, ConditionExpression: "attribute_exists(id)" })
  );
}

export async function deleteAsset(id: string): Promise<void> {
  const docClient = await getClient();
  await docClient.send(new DeleteCommand({ TableName: TABLES.assets, Key: { id } }));
}

/**
 * One weekly pay receipt. Employee details are copied (snapshot) so reprinting
 * an old receipt is unaffected by later salary or position changes.
 */
export type PayrollReceipt = {
  id: string;
  employeeId: string;
  /** Week end (always a Saturday), YYYY-MM-DD. */
  weekEnd: string;
  /** Week start (the Sunday before), YYYY-MM-DD. */
  weekStart: string;
  folio: string;
  employeeName: string;
  position: string;
  curp: string;
  rfc: string;
  nss: string;
  paymentMethod: ReceiptPayMethod;
  /** Description when `paymentMethod` is "other". */
  paymentMethodOther?: string;
  weeklySalary: number;
  /** Overtime hours paid at double the normal hourly rate. */
  extraHours?: number;
  /** Calculated overtime pay, retained so reprints remain accurate. */
  extraPay?: number;
  daysWorked: number;
  /** "Días de descanso pagados". */
  restDaysPaid?: number;
  /** "Otros pagos": bonuses and other extra payments added to the salary. */
  otherPay: number;
  /** Required whenever `otherPay` > 0. */
  otherPayNote: string;
  /** Itemised "Otros pagos"; `otherPay` is their sum and `otherPayNote` their joined descriptions. */
  otherPayItems?: PayrollLineItem[];
  /** "Descuentos": advances, absences, loans... subtracted from the pay. */
  deductions: number;
  /** Required whenever `deductions` > 0. */
  deductionsNote: string;
  /** Itemised "Descuentos"; `deductions` is their sum and `deductionsNote` their joined descriptions. */
  deductionItems?: PayrollLineItem[];
  net: number;
  printedAt?: string;
  updatedAt: string;
};

/** One amount with its required description. */
export type PayrollLineItem = { amount: number; note: string };
export type PayrollReceiptInput = Omit<PayrollReceipt, "id" | "updatedAt" | "printedAt">;

export function payrollReceiptId(employeeId: string, weekStart: string, weekEnd: string): string {
  return `pay-${weekStart}-${weekEnd}-${employeeId}`;
}

export async function getPayrollReceipt(employeeId: string, weekStart: string, weekEnd: string): Promise<PayrollReceipt | null> {
  const docClient = await getClient();
  const result = await docClient.send(
    new GetCommand({ TableName: TABLES.payrollReceipts, Key: { id: payrollReceiptId(employeeId, weekStart, weekEnd) } })
  );
  if (result.Item) return result.Item as PayrollReceipt;
  // Preserve access to receipts created before pay periods had a start date.
  const legacy = await docClient.send(
    new GetCommand({ TableName: TABLES.payrollReceipts, Key: { id: `pay-${weekEnd}-${employeeId}` } })
  );
  return (legacy.Item as PayrollReceipt | undefined) ?? null;
}

export async function fetchPayrollReceipts(weekEnd: string): Promise<PayrollReceipt[]> {
  const docClient = await getClient();
  const result = await docClient.send(
    new ScanCommand({
      TableName: TABLES.payrollReceipts,
      FilterExpression: "weekEnd = :w",
      ExpressionAttributeValues: { ":w": weekEnd },
    })
  );
  return (result.Items || []) as PayrollReceipt[];
}

/** Every receipt saved for one employee, newest pay period first. */
export async function fetchEmployeePayrollReceipts(employeeId: string): Promise<PayrollReceipt[]> {
  const docClient = await getClient();
  const items: PayrollReceipt[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const result = await docClient.send(
      new ScanCommand({
        TableName: TABLES.payrollReceipts,
        FilterExpression: "employeeId = :e",
        ExpressionAttributeValues: { ":e": employeeId },
        ExclusiveStartKey: startKey,
      })
    );
    items.push(...((result.Items || []) as PayrollReceipt[]));
    startKey = result.LastEvaluatedKey;
  } while (startKey);
  return items.sort((a, b) => b.weekEnd.localeCompare(a.weekEnd) || b.weekStart.localeCompare(a.weekStart));
}
/** Create or overwrite the receipt for an employee + week (one per pair). */
export async function savePayrollReceipt(
  input: PayrollReceiptInput,
  printedAt?: string
): Promise<PayrollReceipt> {
  const docClient = await getClient();
  const record: PayrollReceipt = {
    ...input,
    id: payrollReceiptId(input.employeeId, input.weekStart, input.weekEnd),
    updatedAt: new Date().toISOString(),
    ...(printedAt ? { printedAt } : {}),
  };
  await docClient.send(new PutCommand({ TableName: TABLES.payrollReceipts, Item: record }));
  return record;
}

export async function markPayrollReceiptsPrinted(ids: string[]): Promise<void> {
  const docClient = await getClient();
  const printedAt = new Date().toISOString();
  await Promise.all(
    ids.map((id) =>
      docClient.send(
        new UpdateCommand({
          TableName: TABLES.payrollReceipts,
          Key: { id },
          ConditionExpression: "attribute_exists(id)",
          UpdateExpression: "SET printedAt = :p",
          ExpressionAttributeValues: { ":p": printedAt },
        })
      )
    )
  );
}
