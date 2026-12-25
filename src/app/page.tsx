import { AuthForm } from "@/components/auth-form";
import { GenieApp } from "@/components/genie-app";
import { currentUser } from "@/lib/auth/session";
import { savedChat, sharesLogin } from "@/lib/chats";
import { timeSuggestions } from "@/lib/suggestions";

export const dynamic = "force-dynamic";

export default async function Home() {
  const me = await currentUser();
  if (!me) return <AuthForm />;
  const { diet, allergens, city, address, budget } = me.profile;
  const inAccount = !sharesLogin(me.user.email);
  // A chat that can't be read must not keep anyone from ordering.
  const chat = inAccount
    ? await savedChat(me.user.id).catch((e) => {
        console.error("[chat]", e);
        return [];
      })
    : [];
  return <GenieApp key={me.user.id} chat={chat} chatInAccount={inAccount} userId={me.user.id} name={me.user.name} ideas={timeSuggestions()} initialProfile={{ diet, allergens, city, address, budget }} />;
}
