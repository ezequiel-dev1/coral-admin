import {
  BedrockRuntimeClient,
  ConverseCommand,
  type ContentBlock,
} from "@aws-sdk/client-bedrock-runtime";
import { NextRequest, NextResponse } from "next/server";
import { isAdminRequest } from "@/app/lib/adminAuth";
import { PURCHASE_CATEGORIES } from "@/app/lib/purchases";
import { sanitizeReceipt } from "@/app/lib/receiptParse";
export const dynamic = "force-dynamic";
/** Bedrock accepts up to 4.5 MB per document; API Gateway/Lambda cap the request near 6 MB. */
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MODEL_ID = "us.anthropic.claude-sonnet-4-6";
const bedrock = new BedrockRuntimeClient({ region: "us-east-1" });
const IMAGE_FORMATS: Record<string, "jpeg" | "png" | "gif" | "webp"> = {
  "image/jpeg": "jpeg",
  "image/jpg": "jpeg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
};
const SYSTEM_PROMPT = `You read purchase receipts and invoices for a restaurant (often in Spanish, amounts in Mexican pesos) and report them by calling the record_receipt tool.
- store: the merchant name as printed.
- date: the purchase date as YYYY-MM-DD. Use "" if it is not legible. Dates on Mexican receipts are usually day/month/year.
- items: one entry per purchased product line. Skip subtotal, tax, tip, change, payment and discount-summary lines.
- quantity: units or weight bought (decimals allowed, default 1). unitPrice: price per unit. total: the amount charged for that line.
- category: one of ${PURCHASE_CATEGORIES.join(", ")} (ingredients = food for the kitchen, beverages = drinks, disposables = packaging and single-use items, cleaning = cleaning supplies, stationery = office and paper supplies, employees = groceries for staff, other = anything else).
Never invent items. If the document is not a receipt, return an empty items list.`;
const TOOL = {
  name: "record_receipt",
  description: "Record the store, date and purchased items read from the receipt.",
  inputSchema: {
    json: {
      type: "object",
      properties: {
        store: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD or empty" },
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              description: { type: "string" },
              category: { type: "string", enum: [...PURCHASE_CATEGORIES] },
              quantity: { type: "number" },
              unitPrice: { type: "number" },
              total: { type: "number" },
            },
            required: ["description", "total"],
          },
        },
      },
      required: ["store", "date", "items"],
    },
  },
};
/** Reads one receipt (PDF or photo). The file is sent to the model and never stored. */
export async function POST(request: NextRequest) {
  if (!isAdminRequest(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Expected a file upload" }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "file is required" }, { status: 400 });
  if (file.size === 0 || file.size > MAX_FILE_BYTES) {
    return NextResponse.json({ error: "File must be between 1 byte and 4 MB" }, { status: 400 });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  let block: ContentBlock;
  if (file.type === "application/pdf") {
    block = { document: { format: "pdf", name: "receipt", source: { bytes } } };
  } else if (IMAGE_FORMATS[file.type]) {
    block = { image: { format: IMAGE_FORMATS[file.type], source: { bytes } } };
  } else {
    return NextResponse.json({ error: "Upload a PDF or an image" }, { status: 400 });
  }
  try {
    const result = await bedrock.send(
      new ConverseCommand({
        modelId: MODEL_ID,
        system: [{ text: SYSTEM_PROMPT }],
        messages: [{ role: "user", content: [block, { text: "Read this receipt." }] }],
        toolConfig: { tools: [{ toolSpec: TOOL }], toolChoice: { tool: { name: TOOL.name } } },
        inferenceConfig: { maxTokens: 4096, temperature: 0 },
      })
    );
    const toolUse = result.output?.message?.content?.find((c) => c.toolUse)?.toolUse;
    if (!toolUse) throw new Error("no tool result");
    return NextResponse.json(sanitizeReceipt(toolUse.input));
  } catch (error) {
    console.error("[purchases] receipt read failed", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Could not read the receipt" }, { status: 502 });
  }
}
