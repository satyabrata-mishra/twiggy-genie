import type { Metadata } from "next";
import { GroupRoom } from "@/components/group-room";
import { currentUser } from "@/lib/auth/session";

export const dynamic = "force-dynamic";
// The link is the key to the group, so it must not be indexed or passed on to other sites.
export const metadata: Metadata = { title: "Group order · Twiggy Genie", robots: { index: false }, referrer: "no-referrer" };

/** Friends need no account. If they happen to have one, the form starts with their own food rules. */
export default async function GroupPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await currentUser();
  return <GroupRoom id={id} me={me && { name: me.user.name.split(" ")[0], diet: me.profile.diet, allergens: me.profile.allergens }} />;
}
