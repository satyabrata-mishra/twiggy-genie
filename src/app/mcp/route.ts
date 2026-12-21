import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { bearerFrom } from "@/lib/auth/session";
import { resolveToken } from "@/lib/auth/users";
import { buildMcpServer } from "@/lib/mcp/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Twiggy MCP server — Streamable HTTP, stateless.
 *
 * Every POST is authenticated with `Authorization: Bearer <token>` (from
 * POST /api/eval/token or POST /api/tokens) and gets a fresh McpServer bound to
 * that user. Stateless mode = no session affinity, so it scales on serverless;
 * all state (carts, confirmation ids, orders) lives in Postgres.
 */
function unauthorized(message: string) {
  return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32001, message }, id: null }), {
    status: 401,
    headers: {
      "content-type": "application/json",
      "www-authenticate": `Bearer realm="twiggy", error="invalid_token", error_description="${message}"`,
    },
  });
}

export async function POST(req: Request) {
  const token = bearerFrom(req);
  if (!token) return unauthorized("Missing bearer token. Get one from POST /api/eval/token.");
  const authed = await resolveToken(token, "api");
  if (!authed) return unauthorized("Invalid or expired token.");

  const server = buildMcpServer({ userId: authed.user.id, profile: authed.profile });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless
    enableJsonResponse: true, // plain JSON responses: simplest and most robust on serverless
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req, {
      authInfo: { token, clientId: authed.user.id, scopes: ["orders"], extra: { userId: authed.user.id } },
    });
  } finally {
    void server.close();
  }
}

// Stateless server: no standalone SSE stream and no sessions to delete.
function methodNotAllowed() {
  return new Response(
    JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed. Use POST." }, id: null }),
    { status: 405, headers: { "content-type": "application/json", allow: "POST" } },
  );
}
export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;
