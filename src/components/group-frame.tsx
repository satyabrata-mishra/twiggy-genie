import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeft } from "./icons";

/** `back`: they have an account, so there is a chat to go back to. A friend who opened the link has none. */
export function GroupFrame({ back, children }: { back: boolean; children: ReactNode }) {
  return (
    <div className="mx-auto min-h-dvh max-w-(--shell) px-[min(1rem,5vw)] pb-12">
      <header className="flex h-14 items-center lg:h-16">
        {back && (
          // Not history.back(): someone who came by a link would leave the app.
          <Link href="/" aria-label="Back to Genie" className="-ml-3 grid size-11 shrink-0 place-items-center rounded-lg text-muted hover:text-ink">
            <ArrowLeft />
          </Link>
        )}
        <Link href="/" className="font-display text-heading text-leaf">
          Twiggy Genie
        </Link>
      </header>
      {children}
    </div>
  );
}

export const card = "rounded-2xl border border-line bg-surface p-[min(1rem,5vw)] lg:p-5";
