import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { StartGroup } from "@/components/start-group";
import { currentUser } from "@/lib/auth/session";
import { searchRestaurants, viewCart } from "@/lib/commerce";
import { defaultGroupName } from "@/lib/commerce/group-name";
import { GROUP_MINUTES, openGroupOf } from "@/lib/commerce/groups";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Start a group order · Twiggy Genie" };

export default async function StartGroupPage() {
  const me = await currentUser();
  if (!me) redirect("/");
  const actor = { userId: me.user.id, profile: me.profile };
  const [found, cart, open] = await Promise.all([searchRestaurants(actor, { sort: "rating", limit: 25 }), viewCart(actor), openGroupOf(me.user.id)]);
  const places = found.restaurants.map((r) => ({ id: r.restaurant_id, name: r.name, cuisine: r.cuisine, rating: r.rating, note: r.hours_warning ?? null }));
  return <StartGroup name={defaultGroupName(me.user.name)} minutes={GROUP_MINUTES} places={places} city={me.profile.city} budget={me.profile.budget} cart={cart.items.length ? { restaurant: cart.restaurant!.restaurant_id, items: cart.item_count } : null} open={open} />;
}
