import { AuthForm } from "@/components/auth-form";
import { GenieApp } from "@/components/genie-app";
import { currentUser } from "@/lib/auth/session";
import { timeSuggestions } from "@/lib/suggestions";

export const dynamic = "force-dynamic";

export default async function Home() {
  const me = await currentUser();
  if (!me) return <AuthForm />;
  const { diet, allergens, city, address, budget } = me.profile;
  return <GenieApp key={me.user.id} userId={me.user.id} name={me.user.name} ideas={timeSuggestions()} initialProfile={{ diet, allergens, city, address, budget }} />;
}
