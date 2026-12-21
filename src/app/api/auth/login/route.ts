import { z } from "zod";
import { verifyLogin } from "@/lib/auth/users";
import { startSession } from "@/lib/auth/session";
import { handleError, json } from "@/lib/http";

export const runtime = "nodejs";

const loginSchema = z.object({ email: z.string().trim().min(1), password: z.string().min(1) });

export async function POST(req: Request) {
  try {
    const { email, password } = loginSchema.parse(await req.json());
    const user = await verifyLogin(email, password);
    await startSession(user.id);
    return json({ user: { id: user.id, email: user.email, name: user.name } });
  } catch (e) {
    return handleError(e);
  }
}
