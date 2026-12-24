import { z } from "zod";
import { profileInputSchema } from "@/lib/auth/profile";
import { createUser } from "@/lib/auth/users";
import { startSession } from "@/lib/auth/session";
import { handleError, json } from "@/lib/http";
import { ipOf, limit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const signupSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8, "password must be at least 8 characters").max(200),
  name: z.string().trim().min(1).max(80),
  profile: profileInputSchema,
});

export async function POST(req: Request) {
  try {
    const body = signupSchema.parse(await req.json());
    await limit("signupIp", ipOf(req));
    const user = await createUser(body);
    await startSession(user.id);
    return json({ user: { id: user.id, email: user.email, name: user.name } }, 201);
  } catch (e) {
    return handleError(e);
  }
}
