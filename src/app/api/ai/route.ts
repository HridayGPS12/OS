import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { configuredProviders, generateWithProvider, type StudyFile } from "@/lib/ai-providers";
import { quotaSnapshot, reserveAIRequest, type ProviderId } from "@/lib/usage";

export const maxDuration = 60;

const tasks: Record<string, string> = {
  tutor: "Teach the student clearly at their level. Show a step-by-step explanation, then give one short example.",
  explain: "Explain the supplied study material step by step in clear student-friendly language. Define unfamiliar terms and use a short example.",
  summarize: "Create concise revision notes from the supplied study material. Include a short overview, key ideas, important terms, and formulas if present.",
  questions: "Create practice questions based on the supplied study material. Include a mix of question styles when useful, then provide a clearly separated answer key with explanations.",
  notes: "Answer the student's question using the supplied notes as the primary source. Say when the answer is not in the notes, and label any supplementary explanation.",
  doubt: "Solve the student's doubt with a clear step-by-step explanation. Check calculations and include a quick way to verify the result.",
};

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in to view AI options." }, { status: 401 });
  return NextResponse.json({ providers: configuredProviders(), quota: await quotaSnapshot(user.id) });
}

export async function POST(request: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in to use your AI study tools." }, { status: 401 });
  if (process.env.AI_DISABLED === "true") return NextResponse.json({ error: "AI is temporarily paused. Your tasks, notes and planner are still available." }, { status: 503 });
  let reservationId = "";
  try {
    const form = await request.formData();
    const feature = String(form.get("feature") ?? "");
    const basePrompt = tasks[feature];
    if (!basePrompt) return NextResponse.json({ error: "Choose an AI study action." }, { status: 400 });
    const provider = String(form.get("provider") || "") as ProviderId;
    if (provider !== "gemini" && provider !== "openrouter") return NextResponse.json({ error: "Choose a configured AI provider." }, { status: 400 });
    const providers = configuredProviders();
    const selectedProvider = providers.find((item) => item.id === provider);
    if (!selectedProvider) return NextResponse.json({ error: "That provider is not configured on this server." }, { status: 503 });
    const prompt = String(form.get("prompt") ?? "").trim().slice(0, 12000);
    const incoming = form.get("file");
    let file: StudyFile | undefined;
    if (incoming instanceof File && incoming.size > 0) {
      const allowed = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif"];
      if (!allowed.includes(incoming.type)) return NextResponse.json({ error: "Upload a PDF or JPG, PNG, WEBP or GIF image." }, { status: 415 });
      if (incoming.size > 15 * 1024 * 1024) return NextResponse.json({ error: "Files must be 15 MB or smaller." }, { status: 413 });
      const bytes = Buffer.from(await incoming.arrayBuffer());
      const pdf = incoming.type === "application/pdf" && bytes.subarray(0, 5).toString() === "%PDF-";
      const image = incoming.type === "image/jpeg" ? bytes[0] === 0xff && bytes[1] === 0xd8
        : incoming.type === "image/png" ? bytes[0] === 0x89 && bytes.subarray(1, 4).toString() === "PNG"
          : incoming.type === "image/webp" ? bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP"
            : incoming.type === "image/gif" ? ["GIF87a", "GIF89a"].includes(bytes.subarray(0, 6).toString()) : false;
      if (!pdf && !image) return NextResponse.json({ error: "The file contents don’t match a supported PDF or image." }, { status: 415 });
      file = { mimeType: incoming.type, base64: bytes.toString("base64"), name: incoming.name.slice(0, 120) || "study-material" };
    }
    if (!prompt && !file) return NextResponse.json({ error: "Add a question or upload a study file first." }, { status: 400 });

    const reserved = await reserveAIRequest({ userId: user.id, feature, provider, model: selectedProvider.model });
    if (!reserved.ok) return NextResponse.json({ error: reserved.error }, { status: reserved.status });
    reservationId = reserved.requestId;
    let result;
    try {
      result = await generateWithProvider(provider, basePrompt, prompt, file);
    } catch (error) {
      await db().query("UPDATE ai_usage SET status='failed' WHERE id=? AND user_id=?", [reservationId, user.id]);
      const message = error instanceof Error ? error.message : "";
      if (message === "PROVIDER_NOT_CONFIGURED") return NextResponse.json({ error: "This provider is not configured on the server." }, { status: 503 });
      if (message === "PROVIDER_BUSY") return NextResponse.json({ error: "The selected provider is busy. Try again shortly or choose another configured provider." }, { status: 502 });
      if (message === "EMPTY_PROVIDER_RESPONSE") return NextResponse.json({ error: "The AI returned no answer. Try a clearer question or a different file." }, { status: 502 });
      const aborted = error instanceof Error && error.name === "AbortError";
      return NextResponse.json({ error: aborted ? "This request took too long. Try a smaller file or another provider." : "The selected AI provider could not complete this request. Check its server key, model and availability." }, { status: aborted ? 504 : 502 });
    }
    await db().query("UPDATE ai_usage SET input_tokens=?,output_tokens=?,model=?,status='complete' WHERE id=? AND user_id=?",
      [result.inputTokens, result.outputTokens, result.model, reservationId, user.id]);
    const quota = await quotaSnapshot(user.id);
    return NextResponse.json({ answer: result.answer, provider, model: result.model, remaining: quota.dailyRemaining, limit: quota.dailyLimit, monthlyRemaining: quota.monthlyRemaining, monthlyLimit: quota.monthlyLimit });
  } catch (error) {
    if (reservationId) await db().query("UPDATE ai_usage SET status='failed' WHERE id=? AND user_id=?", [reservationId, user.id]);
    const aborted = error instanceof Error && error.name === "AbortError";
    return NextResponse.json({ error: aborted ? "This request took too long. Try a smaller file." : "We couldn’t process that request. Check the file and try again." }, { status: aborted ? 504 : 500 });
  }
}
