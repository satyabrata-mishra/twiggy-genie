"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { api, type ApiError } from "./api";
import { ALLERGY_ERROR, inputCls, ProfileFields, type ProfileDraft } from "./profile-fields";
import { Spinner } from "./spinner";
import { btn, errorBox } from "./ui";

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
  const [step, setStep] = useState<1 | 2>(1);
  const [showPassword, setShowPassword] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [profile, setProfile] = useState<ProfileDraft>({ diet: "veg", allergens: null, city: "Bengaluru", address: "", budget: 500 });
  const [emailError, setEmailError] = useState<string | null>(null);
  const [allergyError, setAllergyError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(path: string, body: unknown) {
    setBusy(true);
    setError(null);
    try {
      await api(path, { method: "POST", body });
      router.refresh();
    } catch (e) {
      setBusy(false);
      if ((e as ApiError).code !== "EMAIL_TAKEN") return setError((e as Error).message);
      // The field to fix is on the first step.
      flushSync(() => {
        setStep(1);
        setEmailError((e as Error).message);
      });
      emailRef.current?.focus();
    }
  }

  /** The form changes in place, so take focus (and screen readers) to its new title. */
  function goTo(next: 1 | 2) {
    flushSync(() => setStep(next));
    headingRef.current?.focus();
  }

  function onSubmit() {
    if (!signup) return submit("/api/auth/login", { email, password });
    setError(null);
    if (step === 1) return goTo(2);
    if (!profile.allergens) return setAllergyError(ALLERGY_ERROR);
    return submit("/api/auth/signup", { email, password, name, profile });
  }

  return (
    <main className="mx-auto grid min-h-dvh max-w-5xl content-start gap-8 px-4 py-6 md:grid-cols-[1.1fr_1fr] md:content-center md:items-center md:gap-12 md:py-12">
      {/* On a phone, sign-up is the only thing on screen. */}
      <section className={signup ? "hidden md:block" : ""}>
        <div className="flex min-h-11 items-center justify-between">
          <p className="font-display text-heading text-leaf">Twiggy Genie</p>
          <button type="button" onClick={() => emailRef.current?.focus()} className="min-h-11 px-2 font-medium text-leaf md:hidden">
            Log in
          </button>
        </div>
        <h1 className="mt-4 font-display text-hero-sm text-balance sm:text-hero">Say what you&apos;re craving. Say yes. Eat.</h1>
        <p className="mt-4 max-w-md text-muted">
          Genie orders from 120 restaurants in 6 cities. Dishes that break your diet or allergies are never offered to you, and nothing is
          ordered until you confirm.
        </p>
        <div className="mt-8 space-y-2">
          <p className="text-sm font-medium">Try a demo account</p>
          {DEMOS.map((d) => (
            <button
              key={d.email}
              disabled={busy}
              onClick={() => submit("/api/auth/login", { email: d.email, password: DEMO_PASSWORD })}
              className="flex w-full max-w-md items-baseline justify-between gap-3 rounded-lg border border-line-strong bg-surface px-4 py-3 text-left hover:border-leaf disabled:opacity-60"
            >
              <span className="font-medium">{d.who}</span>
              <span className="text-sm text-muted">{d.what}</span>
            </button>
          ))}
        </div>
      </section>

      <form
        className="space-y-4 rounded-2xl border border-line bg-surface p-4 lg:p-5"
        onSubmit={(e) => {
          e.preventDefault();
          void onSubmit();
        }}
      >
        <h2 ref={headingRef} tabIndex={-1} className="font-display text-heading">{!signup ? "Log in" : step === 1 ? "Create your account" : "Your food rules"}</h2>
        {signup && <p className="text-sm text-muted">Step {step} of 2{step === 2 && ". Genie checks every dish against these."}</p>}
        {signup && step === 1 && (
          <label className="block text-sm font-medium">
            Name
            <input required maxLength={80} autoComplete="name" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        )}
        {(!signup || step === 1) && (
          <>
            <label className="block text-sm font-medium">
              Email
              <input
                ref={emailRef}
                required
                type="email"
                autoComplete="email"
                aria-invalid={!!emailError}
                aria-describedby={emailError ? "email-error" : undefined}
                className={inputCls}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setEmailError(null);
                }}
              />
              {emailError && (
                <span id="email-error" role="alert" className="mt-2 block font-normal text-chili">
                  {emailError}
                </span>
              )}
            </label>
            <div className="text-sm font-medium">
              <label htmlFor="password">Password</label>
              <div className="relative">
                <input
                  id="password"
                  required
                  type={showPassword ? "text" : "password"}
                  minLength={signup ? 8 : 1}
                  autoComplete={signup ? "new-password" : "current-password"}
                  aria-describedby={signup ? "password-hint" : undefined}
                  className={`${inputCls} pr-16`}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-0 bottom-0 min-h-11 px-3 text-muted hover:text-ink"
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
              {signup && (
                <span id="password-hint" className="mt-1 block font-normal text-muted">
                  At least 8 characters
                </span>
              )}
            </div>
          </>
        )}
        {signup && step === 2 && <ProfileFields value={profile} allergyError={profile.allergens ? null : allergyError} onChange={setProfile} />}
        {error && (
          <p role="alert" className={errorBox}>
            {error}
          </p>
        )}
        {/* On click, before the browser's own checks: those stop at the first empty box and would hide this one. */}
        <button disabled={busy} onClick={() => signup && step === 2 && !profile.allergens && setAllergyError(ALLERGY_ERROR)} className={`w-full ${btn.primary}`}>
          {busy ? <Spinner label="One moment" className="size-5" /> : !signup ? "Log in" : step === 1 ? "Continue" : "Create account"}
        </button>
        <button
          type="button"
          className="min-h-11 w-full text-sm text-muted underline underline-offset-4"
          onClick={() => {
            setError(null);
            if (signup && step === 2) return goTo(1);
            setSignup(!signup);
          }}
        >
          {!signup ? "New here? Create an account" : step === 1 ? "Already have an account? Log in" : "Back"}
        </button>
      </form>
    </main>
  );
}
