import type { Metadata } from "next";
import { Bricolage_Grotesque, Figtree, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const head = Bricolage_Grotesque({ variable: "--font-head", subsets: ["latin"] });
const body = Figtree({ variable: "--font-body", subsets: ["latin"] });
const ticket = JetBrains_Mono({ variable: "--font-ticket", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description: "Say what you're craving. Genie finds it, checks it against your diet and allergies, and orders when you say yes.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className={`${head.variable} ${body.variable} ${ticket.variable} antialiased`}>{children}</body>
    </html>
  );
}
