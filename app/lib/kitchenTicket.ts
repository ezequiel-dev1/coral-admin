import { PRINT_COLUMNS, toPrinterText, type PrintJob, type PrintLine } from "./printAgent";
import type { MenuItem, Order, OrderLineItem } from "./dynamodb";

type T = (key: string, vars?: Record<string, string>) => string;
type KitchenMenuItem = Pick<MenuItem, "category" | "description">;

const STARS = "*".repeat(PRINT_COLUMNS);
const DOTS = ".".repeat(PRINT_COLUMNS);
const QTY_WIDTH = 5; // " 2x  " before the item name
const INDENT = " ".repeat(QTY_WIDTH);

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatDate(d: Date): string {
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** Word-wrap `text` to `width` columns. Words longer than the width are hard-split. */
export function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  let current = "";
  for (let word of text.split(/\s+/).filter(Boolean)) {
    while (word.length > width) {
      if (current) {
        out.push(current);
        current = "";
      }
      out.push(word.slice(0, width));
      word = word.slice(width);
    }
    if (!current) current = word;
    else if (current.length + 1 + word.length <= width) current += ` ${word}`;
    else {
      out.push(current);
      current = word;
    }
  }
  if (current) out.push(current);
  return out;
}

/** "Label:  value" row with the label padded so values line up. */
function field(label: string, value: string, bold = false): PrintLine {
  return { text: toPrinterText(`${`${label}:`.padEnd(10)}${value}`), bold };
}

/** ".. CATEGORY .." heading with the dots pushed to both edges, like the paper example. */
function sectionHeading(title: string): PrintLine {
  const name = toPrinterText(title.toUpperCase()).slice(0, PRINT_COLUMNS - 8);
  const inner = ` ${name} `;
  const side = Math.floor((PRINT_COLUMNS - 4 - inner.length) / 2);
  const text = `..${" ".repeat(Math.max(side, 1))}${inner}${" ".repeat(Math.max(PRINT_COLUMNS - 4 - side - inner.length, 1))}..`;
  return { text, bold: true };
}

/**
 * Builds the kitchen order ticket (what the cooks prepare), grouped by menu
 * category the way a paper comanda is grouped by course. Pure: no I/O.
 *
 * @param menuItemOf resolves a menu item id to its kitchen ticket metadata.
 */
export function buildKitchenTicket(
  order: Order,
  menuItemOf: (menuItemId: string) => KitchenMenuItem | undefined,
  t: T,
  tableText: string,
  now: Date = new Date(),
  includeCopy = true,
  titleKey = "kitchenTicket.title",
): PrintJob {
  const platformOrder = order.serviceType === "platform";
  // Platform orders print like takeout (customer, allergies) plus the platform banner.
  const takeout = order.serviceType === "takeout" || platformOrder;
  const lines: (string | PrintLine)[] = [];

  // ---- header -------------------------------------------------------------
  lines.push(STARS);
  lines.push({ text: toPrinterText(t(titleKey).toUpperCase()), align: "center", bold: true, size: 2 });
  lines.push(DOTS);
  if (takeout) {
    lines.push({ text: toPrinterText(t(platformOrder ? "kitchenTicket.platform" : "kitchenTicket.takeout").toUpperCase()), bold: true, size: 2 });
    if (order.source === "uber-eats" || order.platform === "uber-eats") lines.push({ text: "*** UBER EATS ***", align: "center", bold: true });
    if (order.platform === "didi") lines.push({ text: "*** DIDI FOOD ***", align: "center", bold: true });
    if (order.platform === "rappi") lines.push({ text: "*** RAPPI ***", align: "center", bold: true });
    if (order.customerName) lines.push(field(t("kitchenTicket.customer").toUpperCase(), order.customerName, true));
    if (order.platformOrderedAt) lines.push(field(t("kitchenTicket.orderedAt").toUpperCase(), order.platformOrderedAt));
    if (order.allergies?.trim()) {
      lines.push({ text: toPrinterText(`!!! ${t("kitchenTicket.allergies").toUpperCase()} !!!`), align: "center", bold: true });
      for (const part of wrap(toPrinterText(order.allergies.trim()), PRINT_COLUMNS)) lines.push({ text: part, bold: true });
    }
  } else {
    lines.push(field(t("kitchenTicket.table").toUpperCase(), tableText, true));
  }
  lines.push(field(t("kitchenTicket.server").toUpperCase(), order.server || "-"));
  lines.push(field(t("kitchenTicket.date").toUpperCase(), formatDate(now)));
  if (includeCopy) {
    lines.push(field(t("kitchenTicket.copy").toUpperCase(), order.ticketPrintCount && order.ticketPrintCount > 1 ? String(order.ticketPrintCount - 1) : t("kitchenTicket.original")));
  }
  lines.push(STARS);

  // ---- items grouped by category (order of first appearance) ----------------
  const groups = new Map<string, OrderLineItem[]>();
  for (const line of order.items) {
    const menuItem = menuItemOf(line.menuItemId);
    const category = menuItem?.category || t("kitchenTicket.otherCategory");
    const list = groups.get(category) ?? [];
    list.push(line);
    groups.set(category, list);
  }

  const textWidth = PRINT_COLUMNS - QTY_WIDTH;
  for (const [category, items] of groups) {
    lines.push("");
    lines.push(sectionHeading(category));
    lines.push("");
    for (const item of items) {
      const [first, ...rest] = wrap(toPrinterText(item.name), textWidth);
      lines.push({ text: `${`${item.quantity}x`.padStart(3)}  ${first ?? ""}`, bold: true });
      for (const r of rest) lines.push({ text: INDENT + r, bold: true });

      // Combo descriptions specify their composition (for example, both tacos
      // included in a two-taco combo), which is essential prep information.
      const description = menuItemOf(item.menuItemId)?.description.trim() ?? "";
      if (category.trim().toLocaleLowerCase() === "combos" && description) {
        for (const [i, part] of wrap(toPrinterText(description), textWidth - 2).entries()) {
          lines.push(`${INDENT}${i === 0 ? "> " : "  "}${part}`);
        }
      }

      // Chosen options: "* Medium rare"
      for (const m of item.modifiers ?? []) {
        for (const [i, part] of wrap(toPrinterText(m.name), textWidth - 2).entries()) {
          lines.push(`${INDENT}${i === 0 ? "* " : "  "}${part}`);
        }
      }
      // Free-text instructions stand out: "!! no onions"
      if (item.instructions?.trim()) {
        for (const [i, part] of wrap(toPrinterText(item.instructions.trim()), textWidth - 3).entries()) {
          lines.push({ text: `${INDENT}${i === 0 ? "!! " : "   "}${part}`, bold: true });
        }
      }
      // Seat, so runners know where each plate goes.
      if (!takeout && item.seat) {
        lines.push(`${INDENT}(${toPrinterText(t("orders.seat"))} ${item.seat})`);
      }
    }
  }

  // ---- order-level notes + footer ---------------------------------------------
  if (order.notes?.trim()) {
    lines.push("");
    lines.push(DOTS);
    lines.push({ text: toPrinterText(t("kitchenTicket.notes").toUpperCase()), bold: true });
    for (const part of wrap(toPrinterText(order.notes.trim()), PRINT_COLUMNS)) lines.push(part);
  }
  lines.push("");
  lines.push(STARS);

  // No logo: the print agent only prints it on the register printer.
  return { printer: "kitchen", lines, feed: 4, cut: true };
}

/** Lines (or extra quantity on existing lines) in `next` that were not in `previous`. */
export function addedLines(previous: OrderLineItem[], next: OrderLineItem[]): OrderLineItem[] {
  const before = new Map(previous.map((line) => [line.lineId, line.quantity]));
  return next.flatMap((line) => {
    const extra = line.quantity - (line.lineId ? before.get(line.lineId) ?? 0 : 0);
    return extra > 0 ? [{ ...line, quantity: extra }] : [];
  });
}

/** Kitchen ticket listing only the added items. */
export function buildAdditionsTicket(
  order: Order,
  items: OrderLineItem[],
  menuItemOf: (menuItemId: string) => KitchenMenuItem | undefined,
  t: T,
  tableText: string,
): PrintJob {
  return buildKitchenTicket({ ...order, items }, menuItemOf, t, tableText, new Date(), false, "kitchenTicket.additionsTitle");
}

/** Platform orders print one identical ticket per station; only the title differs. */
export const PLATFORM_TICKET_TITLE_KEYS = ["kitchenTicket.title", "kitchenTicket.restaurantTitle", "kitchenTicket.deliveryTitle"] as const;

export function isPlatformOrder(order: Order): boolean {
  return order.serviceType === "platform" || order.source === "uber-eats" || !!order.platform;
}

/** Kitchen, Restaurant and Delivery copies for platform orders; a single kitchen ticket otherwise. */
export function buildKitchenTickets(
  order: Order,
  menuItemOf: (menuItemId: string) => KitchenMenuItem | undefined,
  t: T,
  tableText: string,
  now: Date = new Date(),
  includeCopy = true,
): PrintJob[] {
  const keys = isPlatformOrder(order) ? PLATFORM_TICKET_TITLE_KEYS : (["kitchenTicket.title"] as const);
  return keys.map((key) => buildKitchenTicket(order, menuItemOf, t, tableText, now, includeCopy, key));
}
