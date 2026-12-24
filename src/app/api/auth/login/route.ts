import { z } from "zod";
import { verifyLogin } from "@/lib/auth/users";
import { startSession } from "@/lib/auth/session";
import { handleError, json } from "@/lib/http";
import { clearLimit, ipOf, limit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const loginSchema = z.object({ email: z.string().trim().min(1), password: z.string().min(1) });

export async function POST(req: Request) {
  try {
    const { email, password } = loginSchema.parse(await req.json());
    await limit("loginIp", ipOf(req));
    await limit("loginAccount", email);
    const user = await verifyLogin(email, password);
    await clearLimit("loginAccount", email);
    await startSession(user.id);
    return json({ user: { id: user.id, email: user.email, name: user.name } });
  } catch (e) {
    return handleError(e);
  }
}
