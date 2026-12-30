"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  Plus,
  Minus,
  RotateCcw,
  LocateFixed,
  Maximize2,
  Minimize2,
  Search,
  X,
  Loader2,
} from "lucide-react";

interface SearchResult {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
}

interface MapControlsBarProps {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetView: () => void;
  onLocateUser: () => void;
  isLocating: boolean;
  locateError: string | null;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onSelectLocation: (lat: number, lng: number, label: string) => void;
}

export function MapControlsBar({
  onZoomIn,
  onZoomOut,
  onResetView,
  onLocateUser,
  isLocating,
  locateError,
  isFullscreen,
  onToggleFullscreen,
  onSelectLocation,
}: MapControlsBarProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 3) {
      setResults([]);
      setSearchError(null);
      setSearching(false);
      return;
    }

    const timer = window.setTimeout(async () => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setSearching(true);
      setSearchError(null);

      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(
            trimmed
          )}`,
          {
            signal: ctrl.signal,
            headers: { Accept: "application/json" },
          }
        );
        if (!res.ok) throw new Error("Search unavailable");
        const data = (await res.json()) as SearchResult[];
        setResults(Array.isArray(data) ? data : []);
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        setResults([]);
        setSearchError("Location search temporarily unavailable.");
      } finally {
        setSearching(false);
      }
    }, 450);

    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [query]);

  return (
    <>
      {/* Top-left Location Search */}
      <div className="absolute top-3 left-3 z-[900] w-[calc(100%-6.5rem)] sm:w-[270px] max-w-[300px]">
        <div className="relative flex items-center rounded-xl bg-white/95 backdrop-blur-md border border-[#DCE3E1] shadow-[0_8px_22px_-10px_rgba(15,23,42,0.28)] px-2.5 py-1.5">
          {searching ? (
            <Loader2 className="w-3.5 h-3.5 text-[#F97316] animate-spin shrink-0 mr-2" />
          ) : (
            <Search className="w-3.5 h-3.5 text-[#64748B] shrink-0 mr-2" />
          )}
          <input
            type="text"
            value={query}
            onFocus={() => setSearchOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setSearchOpen(true);
            }}
            placeholder="Search area or landmark…"
            aria-label="Search map location"
            className="w-full bg-transparent text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setResults([]);
                setSearchError(null);
              }}
              aria-label="Clear location search"
              className="p-0.5 text-[#64748B] hover:text-[#0F172A] shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {searchOpen && (results.length > 0 || searchError) && (
          <div className="mt-1.5 rounded-xl bg-white/95 backdrop-blur-md border border-[#DCE3E1] shadow-[0_14px_30px_-10px_rgba(15,23,42,0.3)] overflow-hidden">
            {searchError ? (
              <p className="px-3 py-2 text-[11px] text-[#64748B]">{searchError}</p>
            ) : (
              <ul className="divide-y divide-[#DCE3E1]/60 max-h-52 overflow-y-auto">
                {results.map((r) => (
                  <li key={r.place_id}>
                    <button
                      type="button"
                      onClick={() => {
                        const lat = Number(r.lat);
                        const lng = Number(r.lon);
                        if (Number.isFinite(lat) && Number.isFinite(lng)) {
                          onSelectLocation(lat, lng, r.display_name);
                        }
                        setQuery(r.display_name.split(",")[0] || r.display_name);
                        setSearchOpen(false);
                      }}
                      className="w-full text-left px-3 py-2 text-[11px] text-[#0F172A] hover:bg-[#F1F5F4] transition-colors line-clamp-2"
                    >
                      {r.display_name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Right-middle floating action stack (Zoom, Reset, Locate, Fullscreen) */}
      <div className="absolute right-3 bottom-16 sm:bottom-14 z-[900] flex flex-col items-end gap-1.5">
        {locateError && (
          <div className="max-w-[200px] px-2.5 py-1.5 rounded-lg bg-[#0F172A]/90 text-white text-[10px] shadow-md">
            {locateError}
          </div>
        )}

        <div className="flex flex-col rounded-xl bg-white/95 backdrop-blur-md border border-[#DCE3E1] shadow-[0_8px_22px_-10px_rgba(15,23,42,0.28)] overflow-hidden divide-y divide-[#DCE3E1]/80">
          <button
            type="button"
            onClick={onZoomIn}
            aria-label="Zoom in"
            title="Zoom in"
            className="w-8 h-8 flex items-center justify-center text-[#0F172A] hover:bg-[#F1F5F4] transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onZoomOut}
            aria-label="Zoom out"
            title="Zoom out"
            className="w-8 h-8 flex items-center justify-center text-[#0F172A] hover:bg-[#F1F5F4] transition-colors"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onResetView}
            aria-label="Reset map view"
            title="Reset map view"
            className="w-8 h-8 flex items-center justify-center text-[#0F172A] hover:bg-[#F1F5F4] transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onLocateUser}
            disabled={isLocating}
            aria-label="Current location"
            title="Go to my location"
            className="w-8 h-8 flex items-center justify-center text-[#0F172A] hover:bg-[#F1F5F4] disabled:opacity-50 transition-colors"
          >
            {isLocating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F97316]" />
            ) : (
              <LocateFixed className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            className="w-8 h-8 flex items-center justify-center text-[#0F172A] hover:bg-[#F1F5F4] transition-colors"
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>
    </>
  );
}
