import Link from "next/link";
import type { ReactNode } from "react";

export function GroupFrame({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto min-h-dvh max-w-(--shell) px-[min(1rem,5vw)] pb-12">
      <header className="flex h-14 items-center lg:h-16">
        <Link href="/" className="font-display text-heading text-leaf">
          Twiggy Genie
        </Link>
      </header>
      {children}
    </div>
  );
}

export const card = "rounded-2xl border border-line bg-surface p-[min(1rem,5vw)] lg:p-5";
