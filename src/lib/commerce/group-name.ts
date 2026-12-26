import { z } from "zod";
import { mealTime, type MealTime } from "@/lib/kernel";

export const MAX_GROUP_NAME = 40;
export const MAX_REMOVE_NOTE = 200;

const MEAL: Record<MealTime, string> = { breakfast: "Breakfast", lunch: "Lunch", "evening snack": "Snacks", dinner: "Dinner", "late night": "Late-night snacks" };

/** Friends see the host's first name. A full name can say more, like the demo accounts' do. */
export const firstName = (name: string) => name.trim().split(/\s+/)[0].slice(0, 30);

/** "Lunch from Asha", by the time in India. The host can change it. */
export const defaultGroupName = (host: string, now = new Date()) => {
  const meal = `${MEAL[mealTime(now)]} from `;
  return meal + firstName(host).slice(0, MAX_GROUP_NAME - meal.length);
};

/** Other people read these. Invisible characters could make an empty or misleading name. */
const tidy = z
  .string()
  .max(1000)
  .transform((s) => s.replace(/[\p{Cc}\p{Zl}\p{Zp}\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu, " ").replace(/\s+/g, " ").trim());
export const groupName = tidy.pipe(z.string().min(1).max(MAX_GROUP_NAME));
/** What the host says to someone they take out. It may be left empty. */
export const removeNote = tidy.pipe(z.string().max(MAX_REMOVE_NOTE));
