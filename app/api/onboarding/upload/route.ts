import { NextResponse } from "next/server";
import { extractText } from "unpdf";
import { extractFactsWithMeta } from "@/lib/extract";
import { getOrCreateUser } from "@/lib/session";

export const dynamic = "force-dynamic";

const MAX_PDF_BYTES = 5 * 1024 * 1024; // 5 MB

function isPdfSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  );
}

export async function POST(request: Request) {
  await getOrCreateUser();

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Expected multipart form data containing a PDF file." },
      { status: 400 }
    );
  }

  const entry = formData.get("file");
  if (!(entry instanceof File)) {
    return NextResponse.json(
      { error: "Please attach a PDF resume to upload." },
      { status: 400 }
    );
  }

  const fileNameLower = entry.name.toLowerCase();
  const isPdfMimeOrExt =
    entry.type === "application/pdf" || fileNameLower.endsWith(".pdf");
  if (!isPdfMimeOrExt) {
    return NextResponse.json(
      { error: "Only PDF files (.pdf) are supported." },
      { status: 400 }
    );
  }

  if (entry.size === 0) {
    return NextResponse.json(
      { error: "The uploaded PDF file is empty." },
      { status: 400 }
    );
  }

  if (entry.size > MAX_PDF_BYTES) {
    return NextResponse.json(
      { error: "PDF exceeds the 5 MB size limit." },
      { status: 400 }
    );
  }

  // Copy into a fresh unshared Uint8Array so unpdf's worker transfer succeeds across Node runtimes.
  const pdfBytes = Uint8Array.from(new Uint8Array(await entry.arrayBuffer()));
  if (!isPdfSignature(pdfBytes)) {
    return NextResponse.json(
      { error: "Invalid PDF file. Please upload a valid PDF document." },
      { status: 400 }
    );
  }

  let extractedText = "";
  let totalPages = 0;

  try {
    const parsed = await extractText(pdfBytes, { mergePages: true });
    extractedText = parsed.text ?? "";
    totalPages = parsed.totalPages ?? 0;
  } catch {
    return NextResponse.json(
      {
        error:
          "Could not parse this PDF file. Please try another PDF or use the form instead.",
      },
      { status: 400 }
    );
  }

  const nonWhitespaceLength = extractedText.replace(/\s+/g, "").length;
  if (nonWhitespaceLength < 10) {
    return NextResponse.json(
      { error: "no text found, use the form instead" },
      { status: 422 }
    );
  }

  const { facts, method, durationMs } = await extractFactsWithMeta(extractedText);

  return NextResponse.json({
    facts,
    method,
    durationMs,
    totalPages,
  });
}
