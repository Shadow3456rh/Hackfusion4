"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  Mail,
  Building2,
  ShieldAlert,
  RefreshCw,
  Lock,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  XCircle,
  FlaskConical,
  Clock,
  UserCheck,
} from "lucide-react";

interface OutboxNotification {
  id: string;
  reportId: string;
  trackingRef: string;
  channel: string;
  recipient: string;
  subject: string | null;
  body: string;
  status: string;
  identityMasked: boolean;
  isRealContact: boolean;
  createdAt: string;
  category: string | null;
  departmentId: string | null;
}

interface OutboxWebhookEvent {
  id: string;
  reportId: string | null;
  trackingRef: string | null;
  category: string | null;
  departmentId: string | null;
  mockWebhookId: string;
  eventType: string;
  status: string;
  httpStatus: number | null;
  isRealContact: boolean;
  identityHidden: boolean;
  requestPayload: unknown;
  responsePayload: unknown;
  createdAt: string;
}

interface OutboxEscalation {
  id: string;
  reportId: string;
  trackingRef: string;
  reason: string;
  severity: number;
  level: string;
  departmentId: string | null;
  mockWebhookId: string | null;
  actor: string;
  status: string;
  createdAt: string;
}

interface DepartmentOption {
  department_id: string;
  department_name: string;
}

type ActivityCategory = "assignment" | "notification" | "escalation";
type ActivityResult = "Recorded" | "Prepared (Simulated)" | "Failed";

interface TimelineEntry {
  id: string;
  kind: ActivityCategory;
  title: string;
  summary: string;
  trackingRef: string | null;
  actorLabel: string;
  targetLabel: string | null;
  timestamp: string;
  result: ActivityResult;
  identityMasked: boolean;
  technicalDetails: Record<string, unknown>;
}

function getWebhookTitle(eventType: string): string {
  const map: Record<string, string> = {
    WORK_ORDER_ROUTED: "Complaint assigned to department",
    WORK_ORDER_OVERRIDE: "Complaint assignment or decision updated",
    STATUS_UPDATED: "Complaint status updated",
    SLA_ESCALATION: "Complaint escalated to supervisor",
    GRIEVANCE_CREATED: "New complaint registered",
  };
  return (
    map[eventType] ||
    eventType
      .replace(/_/g, " ")
      .toLowerCase()
      .replace(/^\w/, (c) => c.toUpperCase())
  );
}

function getNotificationTitle(channel: string): string {
  if (channel.includes("WHATSAPP")) return "Citizen notification prepared (WhatsApp demo)";
  if (channel.includes("EMAIL")) return "Citizen notification prepared (Email demo)";
  if (channel.includes("SMS")) return "Citizen notification prepared (SMS demo)";
  return "Citizen notification prepared";
}

function getResultBadge(result: ActivityResult) {
  if (result === "Recorded") {
    return {
      icon: <CheckCircle2 className="w-3.5 h-3.5" />,
      className: "bg-emerald-50 text-emerald-700 border border-emerald-200",
    };
  }
  if (result === "Failed") {
    return {
      icon: <XCircle className="w-3.5 h-3.5" />,
      className: "bg-red-50 text-red-700 border border-red-200",
    };
  }
  return {
    icon: <FlaskConical className="w-3.5 h-3.5" />,
    className: "bg-amber-50 text-amber-800 border border-amber-200",
  };
}

function getTimelineNodeStyle(kind: ActivityCategory) {
  if (kind === "escalation") {
    return {
      icon: <ShieldAlert className="w-4 h-4 text-red-600" />,
      bg: "bg-red-50 border-red-200",
    };
  }
  if (kind === "notification") {
    return {
      icon: <Mail className="w-4 h-4 text-amber-700" />,
      bg: "bg-amber-50 border-amber-200",
    };
  }
  return {
    icon: <Building2 className="w-4 h-4 text-brand-600" />,
    bg: "bg-orange-50 border-orange-200",
  };
}

export function OutboxPanel() {
  const [filterKind, setFilterKind] = useState<"all" | ActivityCategory>("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<OutboxNotification[]>([]);
  const [webhookEvents, setWebhookEvents] = useState<OutboxWebhookEvent[]>([]);
  const [escalations, setEscalations] = useState<OutboxEscalation[]>([]);
  const [securityEvents, setSecurityEvents] = useState<
    Array<{
      id: string;
      eventType: string;
      severity: string;
      blockedAction: string | null;
      sanitizedNote: string;
      createdAt: string;
    }>
  >([]);
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [expandedTechIds, setExpandedTechIds] = useState<Record<string, boolean>>({});

  const loadActivity = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [outboxRes, deptRes] = await Promise.all([
        fetch("/api/outbox?limit=150", { cache: "no-store" }),
        fetch("/api/mock/departments", { cache: "no-store" }),
      ]);
      const [json, deptJson] = await Promise.all([
        outboxRes.json(),
        deptRes.json(),
      ]);
      if (!outboxRes.ok || !json.success) {
        throw new Error(json.error || "Failed to load system activity");
      }
      setNotifications(Array.isArray(json.notifications) ? json.notifications : []);
      setWebhookEvents(Array.isArray(json.webhookEvents) ? json.webhookEvents : []);
      setEscalations(Array.isArray(json.escalations) ? json.escalations : []);
      if (deptRes.ok && deptJson.success && Array.isArray(deptJson.data)) {
        setDepartments(deptJson.data);
      }
      fetch("/api/security/events?limit=25", { cache: "no-store" })
        .then((r) => r.json())
        .then((j) => {
          if (j?.success && Array.isArray(j.data)) setSecurityEvents(j.data);
        })
        .catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load system activity");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadActivity();
  }, [loadActivity]);

  const deptNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of departments) {
      map.set(d.department_id, d.department_name);
    }
    return map;
  }, [departments]);

  const timeline = useMemo<TimelineEntry[]>(() => {
    const entries: TimelineEntry[] = [];

    for (const w of webhookEvents) {
      const isFailed = w.status !== "DELIVERED" && w.status !== "SUCCESS";
      const result: ActivityResult = isFailed
        ? "Failed"
        : w.isRealContact
        ? "Recorded"
        : "Prepared (Simulated)";

      const deptName = w.departmentId
        ? deptNameById.get(w.departmentId) || w.departmentId
        : null;

      entries.push({
        id: `wh-${w.id}`,
        kind: w.eventType === "SLA_ESCALATION" ? "escalation" : "assignment",
        title: getWebhookTitle(w.eventType),
        summary: isFailed
          ? `Could not complete dispatch for ${w.category || "complaint"}.`
          : w.isRealContact
          ? `Recorded and sent update for ${w.category || "complaint"}.`
          : `Recorded in system log (simulated dispatch — no external system was called).`,
        trackingRef: w.trackingRef,
        actorLabel:
          w.eventType === "WORK_ORDER_OVERRIDE" ? "Officer" : "System",
        targetLabel: deptName,
        timestamp: w.createdAt,
        result,
        identityMasked: w.identityHidden,
        technicalDetails: {
          type: "Webhook Event",
          eventType: w.eventType,
          endpoint: `/api/mock/webhook/${w.mockWebhookId}`,
          mockWebhookId: w.mockWebhookId,
          status: w.status,
          httpStatus: w.httpStatus,
          isRealContact: w.isRealContact,
          requestPayload: w.requestPayload,
          responsePayload: w.responsePayload,
        },
      });
    }

    for (const n of notifications) {
      const isFailed = n.status === "FAILED" || n.status === "ERROR";
      const isSimulated = !n.isRealContact || n.channel.startsWith("MOCK");
      const result: ActivityResult = isFailed
        ? "Failed"
        : isSimulated
        ? "Prepared (Simulated)"
        : "Recorded";

      const isCitizenClarification =
        n.body.includes("Citizen clarification:") ||
        (n.subject ?? "").includes("Citizen clarification");

      entries.push({
        id: `notif-${n.id}`,
        kind: "notification",
        title: isCitizenClarification
          ? "Citizen answered officer info request"
          : getNotificationTitle(n.channel),
        summary: isCitizenClarification
          ? n.body
          : isSimulated
          ? `Message prepared for preview only (not sent to real WhatsApp or email): "${n.body}"`
          : n.body,
        trackingRef: n.trackingRef,
        actorLabel: isCitizenClarification ? "Citizen" : "System",
        targetLabel: n.recipient,
        timestamp: n.createdAt,
        result,
        identityMasked: n.identityMasked,
        technicalDetails: {
          type: "Notification Outbox",
          channel: n.channel,
          status: n.status,
          isRealContact: n.isRealContact,
          subject: n.subject,
          recipient: n.recipient,
          departmentId: n.departmentId,
        },
      });
    }

    for (const e of escalations) {
      const result: ActivityResult =
        e.status === "FAILED" ? "Failed" : "Recorded";
      const deptName = e.departmentId
        ? deptNameById.get(e.departmentId) || e.departmentId
        : "Supervisor Queue";

      entries.push({
        id: `esc-${e.id}`,
        kind: "escalation",
        title: `Complaint escalated to supervisor (${e.level})`,
        summary: e.reason,
        trackingRef: e.trackingRef,
        actorLabel: e.actor === "HUMAN_OFFICER" ? "Officer" : "System",
        targetLabel: deptName,
        timestamp: e.createdAt,
        result,
        identityMasked: false,
        technicalDetails: {
          type: "Escalation",
          level: e.level,
          actor: e.actor,
          severity: e.severity,
          mockWebhookId: e.mockWebhookId,
          status: e.status,
        },
      });
    }

    return entries.sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
  }, [webhookEvents, notifications, escalations, deptNameById]);

  const query = search.trim().toLowerCase();
  const filteredTimeline = useMemo(() => {
    return timeline.filter((item) => {
      if (filterKind !== "all" && item.kind !== filterKind) return false;
      if (!query) return true;
      return `${item.title} ${item.summary} ${item.trackingRef ?? ""} ${item.targetLabel ?? ""} ${item.actorLabel} ${item.result}`
        .toLowerCase()
        .includes(query);
    });
  }, [timeline, filterKind, query]);

  const counts = useMemo(
    () => ({
      all: timeline.length,
      assignment: timeline.filter((t) => t.kind === "assignment").length,
      notification: timeline.filter((t) => t.kind === "notification").length,
      escalation: timeline.filter((t) => t.kind === "escalation").length,
    }),
    [timeline]
  );

  const toggleTech = (id: string) => {
    setExpandedTechIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl sm:text-3xl font-bold text-gray-900">
            System Activity
          </h1>
          <p className="text-sm text-gray-600 mt-1">
            Chronological log of complaint assignments, prepared citizen notices, and
            supervisor escalations. Simulated notifications are clearly marked and are not
            sent to real phones or emails.
          </p>
        </div>

        <button
          type="button"
          onClick={loadActivity}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-gray-200 text-sm font-medium text-gray-700 hover:bg-cream-200 transition-colors self-start"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          <span>{loading ? "Refreshing..." : "Refresh"}</span>
        </button>
      </div>

      {/* Simple Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: "all", label: `All (${counts.all})` },
              { id: "assignment", label: `Assignments (${counts.assignment})` },
              { id: "notification", label: `Notifications (${counts.notification})` },
              { id: "escalation", label: `Escalations (${counts.escalation})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterKind(tab.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                filterKind === tab.id
                  ? "bg-brand-500 text-white shadow-sm"
                  : "bg-white border border-gray-200 text-gray-700 hover:bg-cream-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search complaint ID, department, action..."
          className="sm:w-72 px-3.5 py-2 bg-white border border-gray-200 rounded-xl text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-500"
        />
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* Chronological Timeline */}
      {loading && timeline.length === 0 ? (
        <div className="bg-white rounded-2xl border border-gray-100 p-8 text-center text-sm text-gray-500">
          Loading system activity...
        </div>
      ) : filteredTimeline.length === 0 ? (
        <div className="bg-white rounded-2xl border border-gray-100 p-8 text-center text-sm text-gray-500">
          No activity recorded for this filter.
        </div>
      ) : (
        <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-5 sm:p-6">
          <div className="relative pl-7 space-y-6 before:content-[''] before:absolute before:left-[13px] before:top-2 before:bottom-2 before:w-px before:bg-orange-200/80">
            {filteredTimeline.map((item) => {
              const node = getTimelineNodeStyle(item.kind);
              const resultMeta = getResultBadge(item.result);
              const isExpanded = Boolean(expandedTechIds[item.id]);

              return (
                <div key={item.id} className="relative">
                  {/* Timeline Node Icon */}
                  <span
                    className={`absolute -left-7 top-0.5 w-7 h-7 rounded-full border flex items-center justify-center ${node.bg}`}
                  >
                    {node.icon}
                  </span>

                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-gray-900">
                          {item.title}
                        </h3>
                        {item.trackingRef && (
                          <span className="px-2 py-0.5 rounded-md bg-cream-200 text-[11px] font-mono font-semibold text-gray-800">
                            {item.trackingRef}
                          </span>
                        )}
                        {item.identityMasked && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-200">
                            <Lock className="w-3 h-3" /> Privacy Masked
                          </span>
                        )}
                      </div>

                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${resultMeta.className}`}
                      >
                        {resultMeta.icon}
                        <span>{item.result}</span>
                      </span>
                    </div>

                    <p className="text-xs text-gray-700 leading-relaxed">
                      {item.summary}
                    </p>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-gray-500">
                      <span className="inline-flex items-center gap-1">
                        <UserCheck className="w-3 h-3 text-gray-400" />
                        By: {item.actorLabel}
                      </span>
                      {item.targetLabel && (
                        <span>To: {item.targetLabel}</span>
                      )}
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3 text-gray-400" />
                        {new Date(item.timestamp).toLocaleString("en-IN")}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleTech(item.id)}
                        className="inline-flex items-center gap-1 font-semibold text-gray-500 hover:text-brand-600 transition-colors"
                      >
                        {isExpanded ? (
                          <>
                            <ChevronUp className="w-3.5 h-3.5" />
                            <span>Hide Technical Details</span>
                          </>
                        ) : (
                          <>
                            <ChevronDown className="w-3.5 h-3.5" />
                            <span>Technical Details</span>
                          </>
                        )}
                      </button>
                    </div>

                    {isExpanded && (
                      <pre className="mt-2 p-3 rounded-xl bg-gray-900 text-gray-100 text-[11px] overflow-x-auto max-h-60">
                        {JSON.stringify(item.technicalDetails, null, 2)}
                      </pre>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {securityEvents.length > 0 && (
        <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-[#102B4E]">
            <ShieldAlert className="w-4 h-4 text-[#F28A35]" />
            Sanitized Security Events ({securityEvents.length})
          </div>
          <div className="divide-y divide-gray-100 max-h-60 overflow-y-auto">
            {securityEvents.map((ev) => (
              <div key={ev.id} className="py-2 flex items-start justify-between gap-3 text-xs">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-[#102B4E]">{ev.eventType}</span>
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                      {ev.severity}
                    </span>
                  </div>
                  <p className="text-gray-700">{ev.sanitizedNote}</p>
                </div>
                <span className="text-[11px] text-gray-400 whitespace-nowrap">
                  {new Date(ev.createdAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
