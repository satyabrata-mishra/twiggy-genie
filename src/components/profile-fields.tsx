"use client";

export type ProfileForm = { diet: string; allergens: string[]; city: string; address: string; budget: number };

const DIETS = [
  ["veg", "Vegetarian"],
  ["jain", "Jain"],
  ["eggetarian", "Eggetarian"],
  ["nonveg", "Non-veg"],
] as const;
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];
const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];

export const inputCls = "mt-1.5 w-full rounded-lg border border-line bg-surface px-3 py-2 font-normal text-ink placeholder:text-muted";
const chip = (on: boolean) =>
  `rounded-full border px-3 py-1.5 text-sm transition-colors ${on ? "border-leaf bg-leaf text-leaf-ink" : "border-line bg-surface hover:border-leaf"}`;

export function ProfileFields({ value, onChange }: { value: ProfileForm; onChange: (p: ProfileForm) => void }) {
  const set = (patch: Partial<ProfileForm>) => onChange({ ...value, ...patch });
  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Diet</legend>
        <div className="flex flex-wrap gap-2">
          {DIETS.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={value.diet === k} onClick={() => set({ diet: k })} className={chip(value.diet === k)}>
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Allergies</legend>
        <div className="flex flex-wrap gap-2">
          {ALLERGENS.map((a) => {
            const on = value.allergens.includes(a);
            const next = on ? value.allergens.filter((x) => x !== a) : [...value.allergens, a];
            return (
              <button key={a} type="button" aria-pressed={on} onClick={() => set({ allergens: next })} className={chip(on)}>
                {a.replace("_", " ")}
              </button>
            );
          })}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm font-medium">
          City
          <select className={inputCls} value={value.city} onChange={(e) => set({ city: e.target.value })}>
            {CITIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium">
          Budget per order (₹)
          <input
            type="number"
            min={1}
            max={100000}
            required
            className={inputCls}
            value={value.budget || ""}
            onChange={(e) => set({ budget: Number(e.target.value) })}
          />
        </label>
      </div>
      <label className="block text-sm font-medium">
        Delivery address
        <input
          required
          maxLength={300}
          className={inputCls}
          placeholder="Flat, street, area"
          value={value.address}
          onChange={(e) => set({ address: e.target.value })}
        />
      </label>
    </div>
  );
}
