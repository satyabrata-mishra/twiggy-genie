import type { GroupMode } from "@/lib/db/schema";
import { chip } from "./profile-fields";

export const MODES: Record<GroupMode, { name: string; text: string }> = {
  individual: { name: "Individual plates", text: "Each person sees the dishes that are safe for them. Check before you share food." },
  shared: { name: "Shared table", text: "Everyone sees only the dishes that are safe for the whole group." },
};

/** The host picks one when starting the group, and can switch while it is open. */
export function ModeChoice({ value, busy, onChange }: { value: GroupMode; busy?: boolean; onChange: (mode: GroupMode) => void }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium">Who eats what?</legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {(Object.keys(MODES) as GroupMode[]).map((m) => (
          <button key={m} type="button" aria-pressed={value === m} aria-disabled={busy} onClick={() => value !== m && onChange(m)} className={chip(value === m)}>
            {MODES[m].name}
          </button>
        ))}
      </div>
      <p aria-live="polite" className="mt-2 text-sm text-muted">{MODES[value].text}</p>
    </fieldset>
  );
}
