import { currentUser } from "@/lib/auth/session";
import { errorJson, handleError, json } from "@/lib/http";
import { limit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_BYTES = 4_000_000; // Vercel caps request bodies at 4.5 MB; 30 s of speech is far smaller
/** A hint in Roman script, so Hinglish comes back as "kuch halka" rather than Devanagari. */
const HINT = "Food order in English or Hinglish: paneer biryani, masala dosa, kuch halka khana hai, haan, make it two, under 300 rupees.";

/** Speech to text only. The text goes back to the user's message box or chat; nothing is ordered here. */
export async function POST(req: Request) {
  const me = await currentUser();
  if (!me) return errorJson("UNAUTHORIZED", "Sign in first.", 401);
  try {
    await limit("voiceUser", me.user.id);
  } catch (e) {
    return handleError(e);
  }
  const audio = await req
    .formData()
    .then((f) => f.get("audio"))
    .catch(() => null);
  if (!(audio instanceof File) || !audio.size) return errorJson("INVALID_INPUT", "Expected an audio file.", 400);
  if (audio.size > MAX_BYTES) return errorJson("INVALID_INPUT", "That recording is too long. Keep it under 30 seconds.", 413);

  const form = new FormData();
  form.set("file", audio, audio.name || "speech.webm");
  form.set("model", process.env.GENIE_SPEECH_MODEL ?? "whisper-large-v3-turbo");
  form.set("prompt", HINT);
  form.set("temperature", "0");
  try {
    const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: form,
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 429) return errorJson("RATE_LIMITED", "Voice is at its limit right now. Please type instead.", 429);
    if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return json({ text: String((await res.json()).text ?? "").trim() });
  } catch (e) {
    console.error("[voice]", e);
    return errorJson("UPSTREAM", "Couldn't understand that recording. Please try again or type.", 502);
  }
}
