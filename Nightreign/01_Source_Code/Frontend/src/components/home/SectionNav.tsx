"use client";

import React, { useEffect, useRef, useState } from "react";

interface SectionNavItem {
  id: string;
  label: string;
}

const SECTION_ITEMS: SectionNavItem[] = [
  { id: "hero", label: "Overview" },
  { id: "highlights", label: "Highlights" },
  { id: "process", label: "How It Works" },
  { id: "compare", label: "Compare" },
  { id: "impact", label: "Impact" },
  { id: "vision", label: "Vision" },
];

// Exact circular orbit geometry (single source of truth for arc, wheel & dots)
const RAIL_WIDTH = 64;
const RAIL_HEIGHT = 340;
const CENTER_Y = RAIL_HEIGHT / 2;
const APEX_X = 44; // rightmost point of the orbit (active dot)
const ORBIT_R = 300; // true circle radius
const ORBIT_CX = APEX_X - ORBIT_R; // circle center x (-256)
const STEP_ANGLE = 0.11; // ~6.3deg => uniform ~33px arc spacing between dots

function pointOnOrbit(angle: number) {
  return {
    x: ORBIT_CX + ORBIT_R * Math.cos(angle),
    y: CENTER_Y + ORBIT_R * Math.sin(angle),
  };
}

export function SectionNav() {
  const [activeId, setActiveId] = useState<string>("hero");
  const [onDark, setOnDark] = useState<boolean>(false);
  const lockTimerRef = useRef<number | null>(null);
  const isNavigatingRef = useRef<boolean>(false);

  const activeIndex = Math.max(
    0,
    SECTION_ITEMS.findIndex((item) => item.id === activeId)
  );
  const wheelAngle = -activeIndex * STEP_ANGLE;

  // Orbit line endpoints span symmetrically just past the furthest possible dot
  const maxArcAngle = (SECTION_ITEMS.length - 1) * STEP_ANGLE + 0.04;
  const arcStart = pointOnOrbit(-maxArcAngle);
  const arcEnd = pointOnOrbit(maxArcAngle);
  const orbitPath = `M ${arcStart.x.toFixed(2)} ${arcStart.y.toFixed(2)} A ${ORBIT_R} ${ORBIT_R} 0 0 1 ${arcEnd.x.toFixed(2)} ${arcEnd.y.toFixed(2)}`;

  useEffect(() => {
    let rafId: number | null = null;

    const updateFromScroll = () => {
      rafId = null;
      const scrollY = window.scrollY;
      const midY = window.innerHeight * 0.5;

      // Keep inactive dots legible when the dial sits over dark sections
      const darkEls = [
        document.getElementById("compare"),
        document.querySelector("footer"),
      ];
      const isOverDark = darkEls.some((el) => {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.top <= midY && r.bottom >= midY;
      });
      setOnDark(isOverDark);

      // Avoid intermediate scroll-spy jumps while a click-triggered smooth scroll runs
      if (isNavigatingRef.current) return;

      if (scrollY < 120) {
        setActiveId("hero");
        return;
      }

      const anchor = window.innerHeight * 0.38;
      let current = SECTION_ITEMS[0].id;

      for (const item of SECTION_ITEMS) {
        const el = document.getElementById(item.id);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= anchor) {
          current = item.id;
        }
      }

      if (window.innerHeight + scrollY >= document.documentElement.scrollHeight - 160) {
        current = SECTION_ITEMS[SECTION_ITEMS.length - 1].id;
      }

      setActiveId(current);
    };

    const handleScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(updateFromScroll);
    };

    const handleScrollEnd = () => {
      if (!isNavigatingRef.current) return;
      isNavigatingRef.current = false;
      if (lockTimerRef.current !== null) {
        window.clearTimeout(lockTimerRef.current);
        lockTimerRef.current = null;
      }
      updateFromScroll();
    };

    updateFromScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("resize", handleScroll, { passive: true });
    window.addEventListener("scrollend", handleScrollEnd, { passive: true });

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (lockTimerRef.current !== null) window.clearTimeout(lockTimerRef.current);
      window.removeEventListener("scroll", handleScroll);
      window.removeEventListener("resize", handleScroll);
      window.removeEventListener("scrollend", handleScrollEnd);
    };
  }, []);

  const handleNavigate = (id: string) => {
    setActiveId(id);

    // Lock scroll-spy briefly so the wheel rotates in one smooth sweep
    isNavigatingRef.current = true;
    if (lockTimerRef.current !== null) window.clearTimeout(lockTimerRef.current);
    lockTimerRef.current = window.setTimeout(() => {
      isNavigatingRef.current = false;
      lockTimerRef.current = null;
    }, 900);

    const targetIdx = SECTION_ITEMS.findIndex((item) => item.id === id);
    if (targetIdx >= 0) {
      for (let i = 0; i <= targetIdx; i++) {
        const node = document.getElementById(SECTION_ITEMS[i].id);
        if (node && node.hasAttribute("data-reveal")) {
          node.classList.add("is-visible");
        }
      }
    }

    if (id === "hero") {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    const el = document.getElementById(id);
    if (el) {
      el.classList.add("is-visible");
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <nav
      aria-label="Page sections"
      style={{ width: `${RAIL_WIDTH}px`, height: `${RAIL_HEIGHT}px` }}
      className="hidden lg:block fixed left-2 xl:left-3 top-1/2 -translate-y-1/2 z-40 overflow-visible"
    >
      {/* True circular orbit path */}
      <svg
        viewBox={`0 0 ${RAIL_WIDTH} ${RAIL_HEIGHT}`}
        fill="none"
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 w-full h-full overflow-visible transition-colors duration-300 ${
          onDark ? "text-white/20" : "text-[#0B1525]/15"
        }`}
      >
        <path
          d={orbitPath}
          stroke="currentColor"
          strokeWidth="1"
          strokeDasharray="2 6"
          strokeLinecap="round"
        />
      </svg>

      {/* Stationary pulsing wave rings anchored at the active apex */}
      <span
        aria-hidden="true"
        style={{ left: `${APEX_X}px`, top: `${CENTER_Y}px` }}
        className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 flex items-center justify-center w-3 h-3"
      >
        <span
          className="absolute w-3 h-3 rounded-full border border-[#FF6500]/75 animate-ping"
          style={{ animationDuration: "2.4s" }}
        />
        <span
          className="absolute w-3 h-3 rounded-full border border-[#FF6500]/45 animate-ping"
          style={{ animationDuration: "2.4s", animationDelay: "1.2s" }}
        />
      </span>

      {/* Rotating wheel: all dots stay locked on the true circular arc while gliding */}
      <div
        style={{
          transformOrigin: `${ORBIT_CX}px ${CENTER_Y}px`,
          transform: `rotate(${wheelAngle}rad)`,
          transition: "transform 650ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
        className="absolute inset-0 will-change-transform"
      >
        {SECTION_ITEMS.map((item, idx) => {
          const isActive = activeId === item.id;
          const absDelta = Math.abs(idx - activeIndex);
          const pos = pointOnOrbit(idx * STEP_ANGLE);

          const dotSize = isActive
            ? 12
            : absDelta === 1
              ? 8
              : absDelta === 2
                ? 6.5
                : absDelta === 3
                  ? 5.5
                  : 4.5;
          const inactiveOpacity =
            absDelta === 1
              ? 0.85
              : absDelta === 2
                ? 0.65
                : absDelta === 3
                  ? 0.48
                  : 0.34;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavigate(item.id)}
              aria-label={item.label}
              aria-current={isActive ? "true" : undefined}
              style={{
                left: `${pos.x.toFixed(2)}px`,
                top: `${pos.y.toFixed(2)}px`,
                transform: `translate(-50%, -50%) rotate(${-wheelAngle}rad)`,
                transition: "transform 650ms cubic-bezier(0.22, 1, 0.36, 1)",
              }}
              className="group absolute flex items-center justify-center w-7 h-7 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6500] focus-visible:ring-offset-1"
            >
              <span
                style={{
                  width: `${dotSize}px`,
                  height: `${dotSize}px`,
                  opacity: isActive ? 1 : inactiveOpacity,
                  transition:
                    "width 500ms cubic-bezier(0.22, 1, 0.36, 1), height 500ms cubic-bezier(0.22, 1, 0.36, 1), opacity 500ms cubic-bezier(0.22, 1, 0.36, 1), background-color 450ms ease, transform 200ms ease",
                }}
                className={`relative rounded-full ${
                  isActive
                    ? "bg-[#FF6500]"
                    : onDark
                      ? "bg-white group-hover:opacity-100 group-hover:scale-125"
                      : "bg-[#0B1525] group-hover:opacity-100 group-hover:scale-125"
                }`}
              />

              <span
                role="tooltip"
                className={`pointer-events-none absolute left-full ml-2 top-1/2 -translate-y-1/2 -translate-x-1 opacity-0 group-hover:opacity-100 group-hover:translate-x-0 group-focus-visible:opacity-100 group-focus-visible:translate-x-0 transition-all duration-150 px-2 py-0.5 rounded-md text-[11px] font-medium whitespace-nowrap ${
                  onDark
                    ? "bg-white text-[#0B1525] shadow-md"
                    : "bg-[#0B1525] text-white shadow-md"
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
