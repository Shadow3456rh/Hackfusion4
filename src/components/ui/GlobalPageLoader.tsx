"use client";

import React, { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { VoiceLoader } from "@/components/ui/VoiceLoader";

export function GlobalPageLoader() {
  const pathname = usePathname();
  const [fadingOut, setFadingOut] = useState(false);
  const [mounted, setMounted] = useState(true);

  useEffect(() => {
    setMounted(true);
    setFadingOut(false);

    const fadeTimer = setTimeout(() => {
      setFadingOut(true);
    }, 320);

    const unmountTimer = setTimeout(() => {
      setMounted(false);
    }, 560);

    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(unmountTimer);
    };
  }, [pathname]);

  if (!mounted) return null;

  return (
    <div
      className={`fixed inset-0 z-[9999] flex items-center justify-center bg-cream-100 transition-opacity duration-200 ease-out will-change-[opacity] ${
        fadingOut ? "opacity-0 pointer-events-none" : "opacity-100"
      }`}
      aria-label="Page loading"
    >
      <div
        className={`transition-transform duration-200 ease-out ${
          fadingOut ? "scale-95" : "scale-100"
        }`}
      >
        <VoiceLoader size="lg" label="Civitas Lens" />
      </div>
    </div>
  );
}
