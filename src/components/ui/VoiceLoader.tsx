import React from "react";

interface VoiceLoaderProps {
  label?: string;
  size?: "sm" | "md" | "lg";
}

export function VoiceLoader({ label, size = "md" }: VoiceLoaderProps) {
  const barHeights = {
    sm: "h-4",
    md: "h-7",
    lg: "h-12",
  };

  const barWidths = {
    sm: "w-1",
    md: "w-1.5",
    lg: "w-2",
  };

  const delays = [0, 150, 300, 450, 600];

  return (
    <div
      className="inline-flex flex-col items-center justify-center gap-3 select-none"
      role="status"
      aria-live="polite"
      aria-label={label || "Loading"}
    >
      <div className="flex items-center justify-center gap-1.5">
        {delays.map((delay, idx) => (
          <span
            key={idx}
            className={`${barWidths[size]} ${barHeights[size]} block rounded-full bg-brand-500 animate-voice-wave`}
            style={{ animationDelay: `${delay}ms` }}
          />
        ))}
      </div>
      {label && (
        <span className="text-xs font-medium text-gray-600 tracking-wide">
          {label}
        </span>
      )}
    </div>
  );
}
