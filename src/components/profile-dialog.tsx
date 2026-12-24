"use client";

import { useState } from "react";
import { api } from "./api";
import { Dialog } from "./dialog";
import { ALLERGY_ERROR, ProfileFields, type ProfileDraft, type ProfileForm } from "./profile-fields";
import { btn, errorBox } from "./ui";

export function ProfileDialog({ profile, onClose, onSaved }: { profile: ProfileForm; onClose: () => void; onSaved: (p: ProfileForm) => void }) {
  const [form, setForm] = useState<ProfileDraft>(profile);
  const [allergyError, setAllergyError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const moved = form.city !== profile.city;

  /** The old address is in the old city, so a new city needs a new one. */
  function change(next: ProfileDraft) {
    setForm(next.city === form.city ? next : { ...next, address: next.city === profile.city ? profile.address : "" });
  }

  async function save(close: () => void) {
    const { allergens } = form;
    if (!allergens) return setAllergyError(ALLERGY_ERROR);
    setBusy(true);
    setError(null);
    try {
      const next = { ...form, allergens };
      const { profile: saved } = await api<{ profile: ProfileForm }>("/api/me", { method: "PUT", body: next });
      onSaved({ ...next, address: saved.address }); // the server tidies the address
      close();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  return (
    <Dialog title="Your food profile" onClose={onClose}>
      {(close) => (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(close);
          }}
        >
          <ProfileFields value={form} allergyError={form.allergens ? null : allergyError} addressNote={moved ? `Enter your address in ${form.city}.` : null} onChange={change} />
          {error && (
            <p role="alert" className={`mt-4 ${errorBox}`}>
              {error}
            </p>
          )}
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <button type="button" onClick={close} className={btn.quiet}>
              Cancel
            </button>
            <button disabled={busy} onClick={() => !form.allergens && setAllergyError(ALLERGY_ERROR)} className={btn.primary}>
              Save profile
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
