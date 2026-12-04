import React from "react";

interface CivicWatermarkProps {
  variant?: "report" | "track";
}

/**
 * Distinct, subtle background decor for /report (acoustic contour waves)
 * and /track (route-waypoint constellation arcs).
 */
export function CivicWatermark({ variant = "report" }: CivicWatermarkProps) {
  if (variant === "track") {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none select-none absolute inset-x-0 top-0 h-[360px] overflow-hidden z-0"
      >
        <div className="absolute -top-24 right-[-60px] w-[460px] h-[460px] rounded-full bg-gradient-to-bl from-amber-200/30 via-brand-100/20 to-transparent blur-3xl" />

        {/* Route-waypoint arcs & subtle compass grid */}
        <svg
          viewBox="0 0 600 360"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="absolute top-0 right-0 w-[460px] sm:w-[580px] h-auto opacity-[0.28]"
        >
          <defs>
            <radialGradient id="trackFade" cx="76%" cy="32%" r="62%">
              <stop offset="0%" stopColor="#EA580C" stopOpacity="0.45" />
              <stop offset="65%" stopColor="#F59E0B" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#FFFBF5" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Subtle orbital tracking arcs */}
          <path
            d="M210 20 Q360 175 560 95"
            stroke="url(#trackFade)"
            strokeWidth="1.2"
            strokeDasharray="5 5"
          />
          <path
            d="M260 220 Q410 110 580 185"
            stroke="url(#trackFade)"
            strokeWidth="1.1"
          />
          <path
            d="M310 -10 Q420 120 495 270"
            stroke="url(#trackFade)"
            strokeWidth="1"
            strokeDasharray="3 5"
          />

          {/* Compass crosshairs */}
          <circle cx="445" cy="118" r="68" stroke="url(#trackFade)" strokeWidth="0.9" />
          <circle
            cx="445"
            cy="118"
            r="112"
            stroke="url(#trackFade)"
            strokeWidth="0.8"
            strokeDasharray="4 6"
          />
          <line x1="445" y1="36" x2="445" y2="200" stroke="url(#trackFade)" strokeWidth="0.8" />
          <line x1="363" y1="118" x2="527" y2="118" stroke="url(#trackFade)" strokeWidth="0.8" />

          {/* Milestone waypoint nodes */}
          <circle cx="322" cy="98" r="4" fill="#F97316" fillOpacity="0.35" />
          <circle cx="445" cy="118" r="5.5" fill="#F97316" fillOpacity="0.45" />
          <circle cx="445" cy="118" r="11" stroke="#F97316" strokeOpacity="0.25" strokeWidth="1.2" />
          <circle cx="534" cy="158" r="3.5" fill="#F59E0B" fillOpacity="0.35" />
          <circle cx="395" cy="156" r="3" fill="#EA580C" fillOpacity="0.3" />
        </svg>
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none select-none absolute inset-x-0 top-0 h-[360px] overflow-hidden z-0"
    >
      <div className="absolute -top-24 right-[-60px] w-[460px] h-[460px] rounded-full bg-gradient-to-bl from-brand-200/30 via-orange-100/20 to-transparent blur-3xl" />

      {/* Acoustic contour ribbons & subtle voice-pulse ticks */}
      <svg
        viewBox="0 0 600 360"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="absolute top-0 right-0 w-[460px] sm:w-[580px] h-auto opacity-[0.28]"
      >
        <defs>
          <linearGradient id="waveFade" x1="180" y1="40" x2="580" y2="240" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFFBF5" stopOpacity="0" />
            <stop offset="45%" stopColor="#F97316" stopOpacity="0.35" />
            <stop offset="85%" stopColor="#EA580C" stopOpacity="0.5" />
            <stop offset="100%" stopColor="#FFFBF5" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Flowing acoustic wave ribbons */}
        <path
          d="M190 120 C260 65, 320 175, 395 115 C460 62, 515 155, 590 95"
          stroke="url(#waveFade)"
          strokeWidth="1.4"
        />
        <path
          d="M210 148 C280 92, 340 202, 415 142 C480 88, 535 182, 600 122"
          stroke="url(#waveFade)"
          strokeWidth="1.1"
        />
        <path
          d="M235 176 C305 122, 360 226, 435 168 C500 116, 550 205, 605 150"
          stroke="url(#waveFade)"
          strokeWidth="0.9"
          strokeDasharray="4 4"
        />

        {/* Subtle equalizer / voice-pulse ticks */}
        <g stroke="#F97316" strokeOpacity="0.28" strokeWidth="2.5" strokeLinecap="round">
          <line x1="395" y1="88" x2="395" y2="104" />
          <line x1="407" y1="76" x2="407" y2="116" />
          <line x1="419" y1="84" x2="419" y2="108" />
          <line x1="431" y1="70" x2="431" y2="122" />
          <line x1="443" y1="82" x2="443" y2="110" />
          <line x1="455" y1="90" x2="455" y2="102" />
        </g>
      </svg>
    </div>
  );
}
