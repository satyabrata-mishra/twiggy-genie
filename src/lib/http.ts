import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthError } from "@/lib/auth/users";

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

export function errorJson(code: string, message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: { code, message, ...extra } }, { status });
}

/** Map known errors to clean JSON responses; never leak stack traces. */
export function handleError(e: unknown) {
  if (e instanceof ZodError) {
    return errorJson(
      "INVALID_INPUT",
      e.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "),
      400,
    );
  }
  if (e instanceof AuthError) {
    const status = e.code === "EMAIL_TAKEN" ? 409 : 401;
    return errorJson(e.code, e.message, status);
  }
  if (e instanceof SyntaxError) return errorJson("INVALID_JSON", "Request body must be valid JSON.", 400);
  console.error(e);
  return errorJson("INTERNAL", "Something went wrong.", 500);
}
