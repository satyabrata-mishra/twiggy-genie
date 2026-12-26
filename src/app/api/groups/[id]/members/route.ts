import { z } from "zod";
import { removeNote } from "@/lib/commerce/group-name";
import { removeMember, viewGroup } from "@/lib/commerce/groups";
import { withVisitor, type GroupContext } from "@/lib/group-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const input = z.object({ note: removeNote.optional() });

/** DELETE ?id=…: a friend leaves, or the host takes someone out, with a message if they like. */
export const DELETE = (req: Request, ctx: GroupContext) =>
  withVisitor(ctx, async (id, visitor) => {
    const { note } = input.parse(JSON.parse((await req.text()) || "{}"));
    await removeMember(id, visitor, z.uuid().parse(new URL(req.url).searchParams.get("id")), note);
    return viewGroup(id, visitor);
  });
