"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { MapPin, Calendar, AlertTriangle, ShieldAlert } from "lucide-react";
import { CivitasLogo } from "@/components/ui/CivitasLogo";
import { CategoryIcon } from "@/components/ui/CategoryIcon";

export interface PrintableReportData {
  trackingRef: string;
  category: string;
  subcategory?: string | null;
  status: string;
  severity?: number;
  locationText?: string | null;
  durationText?: string | null;
  structuredDescription: string;
  originalText?: string | null;
  emotionTags?: string[];
  emotionIntensity?: string | null;
  urgencyReason?: string | null;
  safetyRisk?: boolean;
  abusiveLanguage?: boolean;
  escalationFlag?: boolean;
  createdAt?: string;
  photoUrls?: string[];
  statusUpdates?: Array<{
    status: string;
    note: string | null;
    createdAt: string;
  }>;
  clusterReportCount?: number;
}

interface PrintableReportModalProps {
  report: PrintableReportData;
  onClose: () => void;
}

function getSeverityText(sev: number = 3) {
  if (sev >= 5) return "5/5 — Critical";
  if (sev === 4) return "4/5 — High";
  if (sev === 3) return "3/5 — Medium";
  return `${sev}/5 — Low`;
}

export function PrintableReportModal({ report, onClose }: PrintableReportModalProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) return;

    const handleAfterPrint = () => {
      onClose();
    };
    window.addEventListener("afterprint", handleAfterPrint);

    // Wait briefly so images/fonts in the hidden print root render before dialog opens
    const printTimer = setTimeout(() => {
      window.print();
    }, 120);

    return () => {
      clearTimeout(printTimer);
      window.removeEventListener("afterprint", handleAfterPrint);
    };
  }, [mounted, onClose]);

  if (!mounted) return null;

  const formattedDate = report.createdAt
    ? new Date(report.createdAt).toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : new Date().toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });

  return createPortal(
    <div id="civitas-print-root" className="hidden print:block">
      <div
        id="civitas-printable-report"
        className="w-full space-y-3.5 bg-white text-gray-900 text-xs"
      >
        {/* Document Header */}
        <div className="flex items-center justify-between gap-4 pb-3 border-b-2 border-brand-500">
          <div>
            <CivitasLogo size="sm" />
            <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-gray-500 mt-1">
              Official Civic Incident Report
            </p>
          </div>

          <div className="text-right">
            <p className="font-mono text-sm font-bold text-brand-600">
              {report.trackingRef}
            </p>
            <p className="text-[11px] text-gray-500 inline-flex items-center gap-1 justify-end mt-0.5">
              <Calendar className="w-3 h-3 text-gray-400" />
              <span>{formattedDate}</span>
            </p>
          </div>
        </div>

        {/* Key Metadata Grid */}
        <div className="grid grid-cols-4 gap-2.5">
          <div className="rounded-lg bg-cream-100 border border-orange-100 p-2.5">
            <p className="text-[9px] font-mono uppercase tracking-wider text-gray-500">
              Category
            </p>
            <p className="mt-0.5 text-xs font-semibold text-gray-900 flex items-center gap-1">
              <CategoryIcon category={report.category} className="w-3.5 h-3.5 text-brand-500" />
              <span>{report.category}</span>
            </p>
          </div>

          <div className="rounded-lg bg-cream-100 border border-orange-100 p-2.5">
            <p className="text-[9px] font-mono uppercase tracking-wider text-gray-500">
              Status
            </p>
            <p className="mt-0.5 text-xs font-semibold text-brand-700">
              {report.status.replace("_", " ")}
            </p>
          </div>

          <div className="rounded-lg bg-cream-100 border border-orange-100 p-2.5">
            <p className="text-[9px] font-mono uppercase tracking-wider text-gray-500">
              Severity
            </p>
            <p className="mt-0.5 text-xs font-semibold text-gray-900">
              {getSeverityText(report.severity ?? 3)}
            </p>
          </div>

          <div className="rounded-lg bg-cream-100 border border-orange-100 p-2.5">
            <p className="text-[9px] font-mono uppercase tracking-wider text-gray-500">
              Cluster
            </p>
            <p className="mt-0.5 text-xs font-semibold text-gray-900">
              {report.clusterReportCount || 1} linked
            </p>
          </div>
        </div>

        {/* Location & Flags */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-cream-50 border border-gray-200 px-3 py-2 text-xs">
          <div className="flex items-center gap-1.5 text-gray-800">
            <MapPin className="w-3.5 h-3.5 text-brand-500 shrink-0" />
            <span className="font-medium">
              {report.locationText || "Location not specified"}
            </span>
            {report.durationText && (
              <span className="text-gray-500">· Duration: {report.durationText}</span>
            )}
          </div>

          <div className="flex gap-1.5">
            {report.safetyRisk && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-red-50 text-red-700 border border-red-200">
                <AlertTriangle className="w-3 h-3" />
                Safety Risk (AI-generated, unverified)
              </span>
            )}
            {report.escalationFlag && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-red-100 text-red-800 border border-red-300">
                <ShieldAlert className="w-3 h-3" />
                Escalation
              </span>
            )}
          </div>
        </div>

        {/* Section 1: Authority-Ready Summary */}
        <div className="space-y-1">
          <h3 className="text-[10px] font-mono uppercase tracking-wider text-gray-500">
            1. Authority-Ready Summary (AI-generated, unverified)
          </h3>
          <div className="rounded-lg border border-gray-200 bg-white p-3 text-xs text-gray-800 leading-relaxed">
            {report.structuredDescription}
          </div>
        </div>

        {/* Section 2: Citizen Voice & Urgency Signal */}
        {(report.originalText ||
          report.urgencyReason ||
          (report.emotionTags && report.emotionTags.length > 0)) && (
          <div className="space-y-1">
            <h3 className="text-[10px] font-mono uppercase tracking-wider text-gray-500">
              2. Citizen Voice &amp; Urgency Signal
            </h3>
            <div className="rounded-lg border border-orange-100 bg-cream-100/70 p-3 space-y-1.5">
              {report.originalText && (
                <p className="text-xs italic text-gray-800 leading-relaxed">
                  &ldquo;{report.originalText}&rdquo;
                </p>
              )}
              {report.urgencyReason && (
                <p className="text-[11px] text-gray-600">
                  <span className="font-semibold text-gray-800">Urgency Note: </span>
                  {report.urgencyReason}
                </p>
              )}
              {report.emotionTags && report.emotionTags.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {report.emotionTags.map((tag) => (
                    <span
                      key={tag}
                      className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-white border border-orange-200 text-brand-700"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Section 3: Status Timeline (compact max 4 entries to fit 1 page) */}
        {report.statusUpdates && report.statusUpdates.length > 0 && (
          <div className="space-y-1">
            <h3 className="text-[10px] font-mono uppercase tracking-wider text-gray-500">
              3. Status Timeline
            </h3>
            <div className="rounded-lg border border-gray-200 divide-y divide-gray-100">
              {report.statusUpdates.slice(0, 4).map((su, idx) => (
                <div
                  key={idx}
                  className="px-3 py-1.5 flex items-center justify-between gap-3 text-[11px]"
                >
                  <div>
                    <span className="font-semibold text-gray-900">
                      {su.status.replace("_", " ")}
                    </span>
                    {su.note && <span className="text-gray-600"> — {su.note}</span>}
                  </div>
                  <span className="text-gray-400 shrink-0">
                    {new Date(su.createdAt).toLocaleString("en-IN", {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Section 4: Photo Evidence */}
        {report.photoUrls && report.photoUrls.length > 0 && (
          <div className="space-y-1">
            <h3 className="text-[10px] font-mono uppercase tracking-wider text-gray-500">
              4. Evidence Photos
            </h3>
            <div className="grid grid-cols-3 gap-2">
              {report.photoUrls.slice(0, 3).map((url, idx) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={`${url}-${idx}`}
                  src={url}
                  alt={`Evidence ${idx + 1}`}
                  className="w-full h-28 object-cover rounded-lg border border-gray-200"
                />
              ))}
            </div>
          </div>
        )}

        {/* Document Footer */}
        <div className="pt-2.5 border-t border-gray-200 flex items-center justify-between text-[10px] text-gray-500">
          <span>Civitas Lens — Speak naturally. Be understood better.</span>
          <span>Ref: {report.trackingRef}</span>
        </div>
      </div>
    </div>,
    document.body
  );
}
