import React from "react";

interface VoiceLoaderProps {
  label?: string;
  size?: "xs" | "sm" | "md" | "lg";
  inline?: boolean;
  barClassName?: string;
}

export function VoiceLoader({
  label,
  size = "md",
  inline = false,
  barClassName = "bg-brand-500",
}: VoiceLoaderProps) {
  const barHeights = {
    xs: "h-3",
    sm: "h-4",
    md: "h-7",
    lg: "h-12",
  };

  const barWidths = {
    xs: "w-0.5",
    sm: "w-1",
    md: "w-1.5",
    lg: "w-2",
  };

  const delays = [0, 150, 300, 450, 600];

  if (inline) {
    return (
      <span
        className="inline-flex items-center gap-0.5 select-none"
        role="status"
        aria-live="polite"
        aria-label={label || "Loading"}
      >
        {delays.slice(0, 4).map((delay, idx) => (
          <span
            key={idx}
            className={`${barWidths[size]} ${barHeights[size]} inline-block rounded-full ${barClassName} animate-voice-wave`}
            style={{ animationDelay: `${delay}ms` }}
          />
        ))}
      </span>
    );
  }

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
            className={`${barWidths[size]} ${barHeights[size]} block rounded-full ${barClassName} animate-voice-wave`}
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
