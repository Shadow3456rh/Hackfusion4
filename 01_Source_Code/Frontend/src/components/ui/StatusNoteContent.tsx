"use client";

import React from "react";

const EVIDENCE_TAG_RE = /\[Evidence:\s*([^\]]+?)\s*\]/gi;

function isSafeImageUrl(raw: string): boolean {
  const url = raw.trim();
  if (!url) return false;
  if (url.startsWith("/uploads/")) return true;
  if (url.startsWith("https://") || url.startsWith("http://")) {
    return true;
  }
  return false;
}

export function parseNoteEvidence(note: string): {
  text: string;
  imageUrls: string[];
} {
  const imageUrls: string[] = [];
  const text = note
    .replace(EVIDENCE_TAG_RE, (_match, rawUrl: string) => {
      const cleaned = rawUrl.trim();
      if (isSafeImageUrl(cleaned) && !imageUrls.includes(cleaned)) {
        imageUrls.push(cleaned);
      }
      return "";
    })
    .replace(/\s{2,}/g, " ")
    .trim();

  return { text, imageUrls };
}

export function StatusNoteContent({
  note,
  onImageClick,
  textClassName = "text-xs text-[#4B5563] mt-0.5",
}: {
  note: string;
  onImageClick?: (url: string) => void;
  textClassName?: string;
}) {
  const { text, imageUrls } = parseNoteEvidence(note);

  return (
    <div className="space-y-1.5">
      {text && <p className={textClassName}>{text}</p>}
      {imageUrls.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-0.5">
          {imageUrls.map((url, idx) =>
            onImageClick ? (
              <button
                key={`${url}-${idx}`}
                type="button"
                onClick={() => onImageClick(url)}
                className="group relative rounded-xl overflow-hidden border border-gray-200 bg-gray-50 cursor-zoom-in"
                title="Click to enlarge repair photo"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={url}
                  alt={`Repair evidence ${idx + 1}`}
                  className="w-36 h-24 object-cover group-hover:scale-105 transition-transform duration-200"
                />
                <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/60 text-white text-[10px] font-medium">
                  Repair / Progress Photo
                </span>
              </button>
            ) : (
              <a
                key={`${url}-${idx}`}
                href={url}
                target="_blank"
                rel="noreferrer"
                className="group relative rounded-xl overflow-hidden border border-gray-200 bg-gray-50 block"
                title="Open repair photo"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={url}
                  alt={`Repair evidence ${idx + 1}`}
                  className="w-36 h-24 object-cover group-hover:scale-105 transition-transform duration-200"
                />
                <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/60 text-white text-[10px] font-medium">
                  Repair / Progress Photo
                </span>
              </a>
            )
          )}
        </div>
      )}
    </div>
  );
}
