import { cookies } from "next/headers";
import { currentUser } from "@/lib/auth/session";
import type { Visitor } from "@/lib/commerce/groups";
import { handleError, json } from "./http";

/** Only sent to this group's own routes, so one group can't see that someone is in another. */
const cookieOf = (id: string) => ({ name: `tg_group_${id.replace(/[^\w-]/g, "")}`, path: `/api/groups/${id.replace(/[^\w-]/g, "")}` });

export async function rememberFriend(id: string, token: string) {
  const { name, path } = cookieOf(id);
  (await cookies()).set(name, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path, maxAge: 86_400 });
}

export type GroupContext = { params: Promise<{ id: string }> };

/** The host is known by their login, never by an API token. A friend is known by the cookie from joining. */
export async function withVisitor(ctx: GroupContext, fn: (id: string, visitor: Visitor) => Promise<unknown>) {
  try {
    const { id } = await ctx.params;
    const me = await currentUser();
    return json(await fn(id, { userId: me?.user.id, token: (await cookies()).get(cookieOf(id).name)?.value }));
  } catch (e) {
    return handleError(e);
  }
}
