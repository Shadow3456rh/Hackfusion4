import type { Metadata } from "next";
import { GlobalPageLoader } from "@/components/ui/GlobalPageLoader";
import { SessionMonitor } from "@/components/auth/SessionMonitor";
import "./globals.css";

export const metadata: Metadata = {
  title: "Civitas Lens — Speak naturally. Be understood better.",
  description:
    "Voice-first, multilingual civic incident reporting assistant. Report local issues by speaking in your language.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen bg-cream-100 font-body" suppressHydrationWarning>
        <GlobalPageLoader />
        <SessionMonitor />
        {children}
      </body>
    </html>
  );
}
