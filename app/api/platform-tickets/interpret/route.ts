import { DetectDocumentTextCommand, TextractClient } from "@aws-sdk/client-textract";
import { NextRequest, NextResponse } from "next/server";
import { isOverlordRequest } from "@/app/lib/adminAuth";

export const dynamic = "force-dynamic";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const textract = new TextractClient({ region: "us-east-1" });

/** Reads a single order photo. Images are deliberately not persisted. */
export async function POST(request: NextRequest) {
  if (!isOverlordRequest(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  let form: FormData;
  try { form = await request.formData(); } catch { return NextResponse.json({ error: "Expected an image upload" }, { status: 400 }); }
  const image = form.get("image");
  if (!(image instanceof File) || !image.type.startsWith("image/")) {
    return NextResponse.json({ error: "image must be a photo" }, { status: 400 });
  }
  if (image.size === 0 || image.size > MAX_IMAGE_BYTES) {
    return NextResponse.json({ error: "Image must be between 1 byte and 10 MB" }, { status: 400 });
  }
  try {
    const result = await textract.send(new DetectDocumentTextCommand({ Document: { Bytes: new Uint8Array(await image.arrayBuffer()) } }));
    const lines = (result.Blocks ?? [])
      .filter((block) => block.BlockType === "LINE" && block.Text)
      .map((block) => block.Text!.trim())
      .filter(Boolean);
    return NextResponse.json({ text: lines.join("\n"), lines });
  } catch (error) {
    console.error("[platform-ticket] OCR failed", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Could not read the order image" }, { status: 502 });
  }
}
