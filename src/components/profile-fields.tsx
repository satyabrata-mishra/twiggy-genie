"use client";

import { useState } from "react";
import { allergenLabel } from "./food-rules";
import { Cross } from "./icons";

export type ProfileForm = { diet: string; allergens: string[]; city: string; address: string; budget: number };
/** `allergens: null` means the question isn't answered yet. An empty list is a real answer. */
export type ProfileDraft = Omit<ProfileForm, "allergens"> & { allergens: string[] | null };
export const ALLERGY_ERROR = 'Pick your allergies, or choose "No allergies".';

const DIETS = [
  ["veg", "Vegetarian"],
  ["jain", "Jain"],
  ["eggetarian", "Eggetarian"],
  ["nonveg", "Non-veg"],
] as const;
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];
const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];

export const inputCls = "mt-2 w-full min-h-11 rounded-lg border border-line-strong bg-surface px-3 py-2 text-base font-normal text-ink placeholder:text-muted";
const chipBase = "min-h-11 rounded-3xl border px-4 text-sm";
const chipOff = "border-line-strong bg-surface hover:border-leaf";
export const chip = (on: boolean) => `${chipBase} ${on ? "border-leaf bg-leaf text-leaf-ink" : chipOff}`;
/** Avoided foods look nothing like a choice you want: red with a cross, not green. */
const avoidChip = (on: boolean) => `${chipBase} flex items-center gap-1 ${on ? "border-chili bg-chili-soft font-medium text-chili" : chipOff}`;

type Food = Pick<ProfileDraft, "diet" | "allergens">;

/** Diet and allergies. Also what a friend fills in to join a group order. */
export function FoodFields({ value, allergyError, onChange: set }: { value: Food; allergyError: string | null; onChange: (patch: Partial<Food>) => void }) {
  const [other, setOther] = useState("");
  const own = (value.allergens ?? []).filter((a) => !ALLERGENS.includes(a)); // typed by the user, not on our menus
  const addOther = () => {
    const typed = other.split(/,|\band\b/i).map((a) => a.trim().toLowerCase()).filter(Boolean);
    setOther("");
    if (typed.length) set({ allergens: [...new Set([...(value.allergens ?? []), ...typed])] });
  };
  return (
    <>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Diet</legend>
        <div className="flex flex-wrap gap-2">
          {DIETS.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={value.diet === k} onClick={() => set({ diet: k })} className={chip(value.diet === k)}>
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset aria-describedby={allergyError ? "allergy-error" : undefined}>
        <legend className="mb-2 text-sm font-medium">Allergies: never show me</legend>
        <div className="flex flex-wrap gap-2">
          {[...ALLERGENS, ...own].map((a) => {
            const picked = value.allergens ?? [];
            const on = picked.includes(a);
            const next = on ? picked.filter((x) => x !== a) : [...picked, a];
            return (
              <button key={a} type="button" aria-pressed={on} onClick={() => set({ allergens: next.length ? next : null })} className={avoidChip(on)}>
                {on && <Cross className="-ml-1" />}
                {allergenLabel(a)}
              </button>
            );
          })}
          <button type="button" aria-pressed={value.allergens?.length === 0} onClick={() => set({ allergens: [] })} className={chip(value.allergens?.length === 0)}>
            No allergies
          </button>
        </div>
        <input
          aria-label="Another allergy"
          placeholder="Another allergy, e.g. sesame"
          maxLength={60}
          className={inputCls}
          value={other}
          onChange={(e) => setOther(e.target.value)}
          onBlur={addOther}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault(); // Enter would submit the whole form
            addOther();
          }}
        />
        {own.length > 0 && <p className="mt-2 text-sm text-muted">Restaurants don&apos;t tell us about {own.join(" or ")}, so Genie can&apos;t check dishes for it. Ask the restaurant before you order.</p>}
        {allergyError && (
          <p id="allergy-error" role="alert" className="mt-2 text-sm text-chili">
            {allergyError}
          </p>
        )}
      </fieldset>
    </>
  );
}

export function ProfileFields({ value, allergyError, addressNote, onChange }: { value: ProfileDraft; allergyError: string | null; addressNote?: string | null; onChange: (p: ProfileDraft) => void }) {
  const set = (patch: Partial<ProfileDraft>) => onChange({ ...value, ...patch });
  return (
    <div className="space-y-4">
      <FoodFields value={value} allergyError={allergyError} onChange={set} />
      <div className="grid grid-cols-2 gap-3 tight:grid-cols-1">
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
          aria-describedby={addressNote ? "address-note" : undefined}
          value={value.address}
          onChange={(e) => set({ address: e.target.value })}
        />
      </label>
      {addressNote && (
        <p id="address-note" className="-mt-2 text-sm text-muted">
          {addressNote}
        </p>
      )}
    </div>
  );
}
