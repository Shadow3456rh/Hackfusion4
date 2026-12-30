import type { Metadata, Viewport } from "next";
import { Manrope } from "next/font/google";
import { GlobalPageLoader } from "@/components/ui/GlobalPageLoader";
import { SessionMonitor } from "@/components/auth/SessionMonitor";
import "./globals.css";

const manrope = Manrope({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-manrope",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  title: "Civitas Lens — Where every voice shapes the city",
  description:
    "Voice-first, multilingual civic incident reporting assistant. Report local issues by speaking in your language.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={manrope.variable} suppressHydrationWarning>
      <body className="min-h-screen bg-[#F1F5F4] font-sans antialiased" suppressHydrationWarning>
        <GlobalPageLoader />
        <SessionMonitor />
        {children}
      </body>
    </html>
  );
}
