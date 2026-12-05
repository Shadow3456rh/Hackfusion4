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

type ActivityCategory = "assignment" | "notification" | "escalation";
type ActivityOutcome = "Successful" | "Failed" | "Simulated";

interface UnifiedActivityItem {
  id: string;
  kind: ActivityCategory;
  title: string;
  description: string;
  trackingRef: string | null;
  target: string;
  timestamp: string;
  outcome: ActivityOutcome;
  identityMasked: boolean;
  technicalDetails: Record<string, unknown>;
}

function describeWebhookEvent(eventType: string): string {
  const map: Record<string, string> = {
    WORK_ORDER_ROUTED: "Complaint assigned to department",
    WORK_ORDER_OVERRIDE: "Officer updated complaint assignment or status",
    STATUS_UPDATED: "Complaint status update sent to department",
    SLA_ESCALATION: "Deadline escalation alert sent",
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

function describeNotificationChannel(channel: string): string {
  if (channel.includes("WHATSAPP")) return "WhatsApp notice prepared (simulated)";
  if (channel.includes("EMAIL")) return "Email notice prepared (simulated)";
  if (channel.includes("SMS")) return "SMS notice prepared (simulated)";
  return "Citizen notification prepared";
}

function getOutcomeBadge(outcome: ActivityOutcome) {
  if (outcome === "Successful") {
    return {
      icon: <CheckCircle2 className="w-3.5 h-3.5" />,
      className: "bg-emerald-50 text-emerald-700 border border-emerald-200",
    };
  }
  if (outcome === "Failed") {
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

export function OutboxPanel() {
  const [filterKind, setFilterKind] = useState<"all" | ActivityCategory>("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<OutboxNotification[]>([]);
  const [webhookEvents, setWebhookEvents] = useState<OutboxWebhookEvent[]>([]);
  const [escalations, setEscalations] = useState<OutboxEscalation[]>([]);
  const [expandedTechIds, setExpandedTechIds] = useState<Record<string, boolean>>({});

  const loadActivity = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/outbox?limit=150", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to load system activity");
      }
      setNotifications(Array.isArray(json.notifications) ? json.notifications : []);
      setWebhookEvents(Array.isArray(json.webhookEvents) ? json.webhookEvents : []);
      setEscalations(Array.isArray(json.escalations) ? json.escalations : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load system activity");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadActivity();
  }, [loadActivity]);

  const activities = useMemo<UnifiedActivityItem[]>(() => {
    const list: UnifiedActivityItem[] = [];

    for (const w of webhookEvents) {
      const isFailed = w.status !== "DELIVERED" && w.status !== "SUCCESS";
      const outcome: ActivityOutcome = isFailed
        ? "Failed"
        : w.isRealContact
        ? "Successful"
        : "Simulated";

      list.push({
        id: `wh-${w.id}`,
        kind: "assignment",
        title: describeWebhookEvent(w.eventType),
        description: w.isRealContact
          ? `Dispatched update for ${w.category || "complaint"} to department system.`
          : `Simulated department dispatch for ${w.category || "complaint"} (demo mode — no external system called).`,
        trackingRef: w.trackingRef,
        target: w.departmentId ? `Dept: ${w.departmentId}` : "Department System",
        timestamp: w.createdAt,
        outcome,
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
      const isMock = !n.isRealContact || n.channel.startsWith("MOCK");
      const outcome: ActivityOutcome = isFailed
        ? "Failed"
        : isMock
        ? "Simulated"
        : "Successful";

      list.push({
        id: `notif-${n.id}`,
        kind: "notification",
        title: describeNotificationChannel(n.channel),
        description: isMock
          ? `Prepared (not actually delivered to real WhatsApp/email): "${n.body}"`
          : n.body,
        trackingRef: n.trackingRef,
        target: `Recipient: ${n.recipient}`,
        timestamp: n.createdAt,
        outcome,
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
      const outcome: ActivityOutcome =
        e.status === "FAILED" ? "Failed" : "Successful";
      list.push({
        id: `esc-${e.id}`,
        kind: "escalation",
        title: `Supervisor escalation (${e.level})`,
        description: e.reason,
        trackingRef: e.trackingRef,
        target: e.departmentId ? `Dept: ${e.departmentId}` : "Supervisor Queue",
        timestamp: e.createdAt,
        outcome,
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

    return list.sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
  }, [webhookEvents, notifications, escalations]);

  const query = search.trim().toLowerCase();
  const filteredActivities = useMemo(() => {
    return activities.filter((item) => {
      if (filterKind !== "all" && item.kind !== filterKind) return false;
      if (!query) return true;
      return `${item.title} ${item.description} ${item.trackingRef ?? ""} ${item.target} ${item.outcome}`
        .toLowerCase()
        .includes(query);
    });
  }, [activities, filterKind, query]);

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
            Chronological log of complaint assignments, prepared citizen notifications,
            and supervisor escalations. Simulated actions are clearly marked and do not
            send real emails or WhatsApp messages.
          </p>
        </div>

        <button
          type="button"
          onClick={loadActivity}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-gray-200 text-sm font-medium text-gray-700 hover:bg-cream-200 transition-colors self-start"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          <span>{loading ? "Refreshing..." : "Refresh Activity"}</span>
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: "all", label: `All Activity (${activities.length})`, icon: null },
              {
                id: "assignment",
                label: `Assignments (${webhookEvents.length})`,
                icon: <Building2 className="w-3.5 h-3.5" />,
              },
              {
                id: "notification",
                label: `Notifications (${notifications.length})`,
                icon: <Mail className="w-3.5 h-3.5" />,
              },
              {
                id: "escalation",
                label: `Escalations (${escalations.length})`,
                icon: <ShieldAlert className="w-3.5 h-3.5" />,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterKind(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                filterKind === tab.id
                  ? "bg-brand-500 text-white"
                  : "bg-cream-100 text-gray-700 hover:bg-cream-200"
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search complaint ID, department, action..."
          className="sm:w-72 px-3.5 py-2 bg-cream-50 border border-gray-200 rounded-xl text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-500"
        />
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* Chronological Activity List */}
      {filteredActivities.length === 0 ? (
        <div className="bg-white rounded-2xl border border-gray-100 p-8 text-center text-sm text-gray-500">
          No system activity matches the current filter.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredActivities.map((item) => {
            const outcomeMeta = getOutcomeBadge(item.outcome);
            const isExpanded = Boolean(expandedTechIds[item.id]);

            return (
              <div
                key={item.id}
                className="bg-white rounded-2xl shadow-card border border-gray-100 p-4 sm:p-5 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-gray-900">
                      {item.title}
                    </span>
                    {item.trackingRef && (
                      <span className="px-2 py-0.5 rounded-lg bg-cream-200 text-[11px] font-mono font-semibold text-gray-800">
                        {item.trackingRef}
                      </span>
                    )}
                    <span className="text-xs text-gray-600">{item.target}</span>
                    {item.identityMasked && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                        <Lock className="w-3 h-3" /> Privacy Protected
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5 text-[11px]">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-semibold ${outcomeMeta.className}`}
                    >
                      {outcomeMeta.icon}
                      <span>{item.outcome}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 text-gray-500">
                      <Clock className="w-3 h-3" />
                      {new Date(item.timestamp).toLocaleString("en-IN")}
                    </span>
                  </div>
                </div>

                <p className="text-xs text-gray-700 leading-relaxed">
                  {item.description}
                </p>

                {/* Expandable Technical Details */}
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => toggleTech(item.id)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-500 hover:text-brand-600 transition-colors"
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
      )}
    </div>
  );
}
