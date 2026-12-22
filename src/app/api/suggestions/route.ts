import { withActor } from "@/lib/http";
import { timeSuggestions, weatherIn, weatherSuggestion } from "@/lib/suggestions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withActor(req, async ({ profile }) => ({
    ideas: timeSuggestions(),
    weather: weatherSuggestion(await weatherIn(profile.city), profile.city),
  }));
}
