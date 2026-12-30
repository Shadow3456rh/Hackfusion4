"use client";

import React, { useState } from "react";
import { Map as MapIcon, ChevronDown } from "lucide-react";
import { MAP_STYLES, type MapStyleId } from "@/lib/map/config";

interface MapStyleSwitcherProps {
  activeStyle: MapStyleId;
  onChange: (styleId: MapStyleId) => void;
}

export function MapStyleSwitcher({
  activeStyle,
  onChange,
}: MapStyleSwitcherProps) {
  const [open, setOpen] = useState(false);
  const current = MAP_STYLES.find((s) => s.id === activeStyle) ?? MAP_STYLES[0];

  return (
    <div className="relative flex flex-col items-start gap-2">
      {open && (
        <div
          role="menu"
          aria-label="Map styles"
          className="grid grid-cols-2 gap-2 p-2.5 rounded-2xl bg-white/95 backdrop-blur-md border border-[#DCE3E1] shadow-[0_16px_40px_-14px_rgba(15,23,42,0.3)] w-[228px] animate-fade-slide"
        >
          {MAP_STYLES.map((style) => {
            const isSelected = style.id === activeStyle;
            return (
              <button
                key={style.id}
                type="button"
                role="menuitemradio"
                aria-checked={isSelected}
                onClick={() => {
                  onChange(style.id);
                  setOpen(false);
                }}
                className={`group flex flex-col items-start text-left rounded-xl p-1.5 border transition-all duration-150 ${
                  isSelected
                    ? "border-[#F97316] bg-[#FFF7ED]/70 ring-1 ring-[#F97316]/30"
                    : "border-[#DCE3E1] bg-white hover:border-[#0F172A]/30 hover:bg-[#F8FAFC]"
                }`}
              >
                {/* Miniature visual thumbnail */}
                <span
                  aria-hidden="true"
                  className="relative w-full h-11 rounded-lg overflow-hidden border border-black/10 mb-1.5"
                  style={{ background: style.previewBg }}
                >
                  <svg
                    viewBox="0 0 80 44"
                    className="w-full h-full"
                    preserveAspectRatio="none"
                  >
                    <path
                      d="M-2 30 Q26 18 52 24 T84 12"
                      stroke={style.previewLines[0]}
                      strokeWidth="3.2"
                      fill="none"
                      opacity="0.9"
                    />
                    <path
                      d="M16 -2 L28 46"
                      stroke={style.previewLines[1]}
                      strokeWidth="2.2"
                      opacity="0.85"
                    />
                    <path
                      d="M52 -2 L42 46"
                      stroke={style.previewLines[2]}
                      strokeWidth="2"
                      opacity="0.85"
                    />
                    <circle
                      cx="44"
                      cy="22"
                      r="3.2"
                      fill={style.previewAccent}
                    />
                  </svg>
                </span>
                <span className="text-[11px] font-bold text-[#0F172A] leading-tight">
                  {style.label}
                </span>
                <span className="text-[9.5px] text-[#64748B] leading-tight truncate w-full">
                  {style.description}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Switch map style"
        className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white/95 backdrop-blur-md border border-[#DCE3E1] shadow-[0_8px_22px_-10px_rgba(15,23,42,0.28)] hover:border-[#0F172A]/30 transition-all text-xs font-semibold text-[#0F172A]"
      >
        <span
          aria-hidden="true"
          className="w-5 h-5 rounded-md border border-black/15 shrink-0"
          style={{ background: current.previewBg }}
        />
        <MapIcon className="w-3.5 h-3.5 text-[#475569] hidden sm:block" />
        <span>{current.label}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#64748B] transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>
    </div>
  );
}
