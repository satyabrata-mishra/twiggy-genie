"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "./api";
import { inputCls, ProfileFields, type ProfileForm } from "./profile-fields";

// Public demo accounts created by `npm run db:setup` (documented in the README).
const DEMO_PASSWORD = "twiggy-demo-2026";
const DEMOS = [
  { email: "veg.peanut@demo.twiggy.dev", who: "Asha", what: "Veg, peanut allergy, Bengaluru" },
  { email: "jain@demo.twiggy.dev", who: "Rohan", what: "Jain, Mumbai" },
  { email: "nonveg.shellfish@demo.twiggy.dev", who: "Kavya", what: "Non-veg, shellfish allergy, Chennai" },
];

export function AuthForm() {
  const router = useRouter();
  const [signup, setSignup] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [profile, setProfile] = useState<ProfileForm>({ diet: "veg", allergens: [], city: "Bengaluru", address: "", budget: 500 });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(path: string, body: unknown) {
    setBusy(true);
    setError(null);
    try {
      await api(path, { method: "POST", body });
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto grid min-h-dvh max-w-5xl items-center gap-10 px-5 py-10 md:grid-cols-[1.1fr_1fr]">
      <section>
        <p className="font-display text-xl font-bold text-leaf">Twiggy Genie</p>
        <h1 className="mt-4 font-display text-4xl leading-[1.05] font-bold text-balance sm:text-5xl">Say what you&apos;re craving. Say yes. Eat.</h1>
        <p className="mt-4 max-w-md text-lg text-muted">
          Genie orders from 120 restaurants in 6 cities. Dishes that break your diet or allergies are blocked by the server, and nothing is
          ordered until you confirm.
        </p>
        <div className="mt-8 space-y-2">
          <p className="text-sm font-medium">Try a demo account</p>
          {DEMOS.map((d) => (
            <button
              key={d.email}
              disabled={busy}
              onClick={() => submit("/api/auth/login", { email: d.email, password: DEMO_PASSWORD })}
              className="flex w-full max-w-md items-baseline justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3 text-left hover:border-leaf disabled:opacity-60"
            >
              <span className="font-medium">{d.who}</span>
              <span className="text-sm text-muted">{d.what}</span>
            </button>
          ))}
        </div>
      </section>

      <form
        className="space-y-4 rounded-2xl border border-line bg-surface p-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (signup) submit("/api/auth/signup", { email, password, name, profile });
          else submit("/api/auth/login", { email, password });
        }}
      >
        <h2 className="font-display text-2xl font-bold">{signup ? "Create your account" : "Log in"}</h2>
        {signup && (
          <label className="block text-sm font-medium">
            Name
            <input required maxLength={80} autoComplete="name" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        )}
        <label className="block text-sm font-medium">
          Email
          <input required type="email" autoComplete="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="block text-sm font-medium">
          Password
          <input
            required
            type="password"
            minLength={signup ? 8 : 1}
            autoComplete={signup ? "new-password" : "current-password"}
            className={inputCls}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {signup && <span className="mt-1 block font-normal text-muted">At least 8 characters</span>}
        </label>
        {signup && <ProfileFields value={profile} onChange={setProfile} />}
        {error && (
          <p role="alert" className="rounded-lg bg-chili-soft px-3 py-2 text-sm text-chili">
            {error}
          </p>
        )}
        <button disabled={busy} className="w-full rounded-lg bg-leaf px-4 py-2.5 font-medium text-leaf-ink disabled:opacity-60">
          {busy ? "One moment…" : signup ? "Create account" : "Log in"}
        </button>
        <button
          type="button"
          className="w-full text-sm text-muted underline underline-offset-4"
          onClick={() => {
            setSignup(!signup);
            setError(null);
          }}
        >
          {signup ? "Already have an account? Log in" : "New here? Create an account"}
        </button>
      </form>
    </main>
  );
}
