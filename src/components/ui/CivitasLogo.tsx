import React from "react";

interface CivitasLogoProps {
  showText?: boolean;
  size?: "sm" | "md" | "lg";
  textColorClassName?: string;
}

export function CivitasLogo({
  showText = true,
  size = "md",
  textColorClassName = "text-[#0F172A]",
}: CivitasLogoProps) {
  const iconSizes = {
    sm: "w-7 h-7",
    md: "w-8 h-8",
    lg: "w-10 h-10",
  };

  const textSizes = {
    sm: "text-lg",
    md: "text-xl",
    lg: "text-2xl",
  };

  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      {/* Minimal geometric lens + voice-wave mark */}
      <svg
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`${iconSizes[size]} shrink-0`}
        aria-hidden="true"
      >
        <rect width="36" height="36" rx="10" fill="#F97316" />
        <circle
          cx="18"
          cy="18"
          r="11"
          stroke="white"
          strokeOpacity="0.35"
          strokeWidth="1.5"
        />
        <rect x="11" y="15" width="2.4" height="6" rx="1.2" fill="white" />
        <rect x="15" y="11" width="2.4" height="14" rx="1.2" fill="white" />
        <rect x="19" y="13" width="2.4" height="10" rx="1.2" fill="white" />
        <rect x="23" y="16" width="2.4" height="4" rx="1.2" fill="white" />
      </svg>

      {showText && (
        <span
          className={`${textSizes[size]} font-heading font-bold ${textColorClassName} tracking-tight`}
        >
          Civitas Lens
        </span>
      )}
    </span>
  );
}
