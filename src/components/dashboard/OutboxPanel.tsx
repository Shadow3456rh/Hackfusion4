"use client";

import React, { useState, useEffect, useCallback } from "react";
import { Mail, Webhook, ShieldAlert, RefreshCw, Lock } from "lucide-react";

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

export function OutboxPanel() {
  const [subTab, setSubTab] = useState<"webhooks" | "notifications" | "escalations">(
    "webhooks"
  );
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<OutboxNotification[]>([]);
  const [webhookEvents, setWebhookEvents] = useState<OutboxWebhookEvent[]>([]);
  const [escalations, setEscalations] = useState<OutboxEscalation[]>([]);

  const loadOutbox = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/outbox?limit=150", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to load outbox");
      }
      setNotifications(Array.isArray(json.notifications) ? json.notifications : []);
      setWebhookEvents(Array.isArray(json.webhookEvents) ? json.webhookEvents : []);
      setEscalations(Array.isArray(json.escalations) ? json.escalations : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load outbox");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOutbox();
  }, [loadOutbox]);

  const query = search.trim().toLowerCase();

  const filteredWebhooks = webhookEvents.filter((w) =>
    !query
      ? true
      : `${w.trackingRef ?? ""} ${w.mockWebhookId} ${w.eventType} ${w.departmentId ?? ""}`
          .toLowerCase()
          .includes(query)
  );

  const filteredNotifications = notifications.filter((n) =>
    !query
      ? true
      : `${n.trackingRef} ${n.channel} ${n.recipient} ${n.body} ${n.subject ?? ""}`
          .toLowerCase()
          .includes(query)
  );

  const filteredEscalations = escalations.filter((e) =>
    !query
      ? true
      : `${e.trackingRef} ${e.level} ${e.reason} ${e.departmentId ?? ""}`
          .toLowerCase()
          .includes(query)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl sm:text-3xl font-bold text-gray-900">
            Action Outbox &amp; Mock Dispatch Log
          </h1>
          <p className="text-sm text-gray-600 mt-1">
            Simulated internal webhook payloads, email/WhatsApp outbox notices,
            and escalations. No real contacts or external URLs are called.
          </p>
        </div>

        <button
          type="button"
          onClick={loadOutbox}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-gray-200 text-sm font-medium text-gray-700 hover:bg-cream-200 transition-colors self-start"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          <span>{loading ? "Refreshing..." : "Refresh Outbox"}</span>
        </button>
      </div>

      {/* Filter & Sub-tab Controls */}
      <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSubTab("webhooks")}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
              subTab === "webhooks"
                ? "bg-brand-500 text-white"
                : "bg-cream-100 text-gray-700 hover:bg-cream-200"
            }`}
          >
            <Webhook className="w-3.5 h-3.5" />
            <span>Webhook Events ({filteredWebhooks.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("notifications")}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
              subTab === "notifications"
                ? "bg-brand-500 text-white"
                : "bg-cream-100 text-gray-700 hover:bg-cream-200"
            }`}
          >
            <Mail className="w-3.5 h-3.5" />
            <span>Notifications ({filteredNotifications.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("escalations")}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
              subTab === "escalations"
                ? "bg-brand-500 text-white"
                : "bg-cream-100 text-gray-700 hover:bg-cream-200"
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Escalations ({filteredEscalations.length})</span>
          </button>
        </div>

        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter by ref, webhook ID, event..."
          className="sm:w-72 px-3.5 py-2 bg-cream-50 border border-gray-200 rounded-xl text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-500"
        />
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* Webhook Events Tab */}
      {subTab === "webhooks" && (
        <div className="space-y-4">
          {filteredWebhooks.length === 0 ? (
            <div className="bg-white rounded-2xl border border-gray-100 p-8 text-center text-sm text-gray-500">
              No webhook events recorded yet.
            </div>
          ) : (
            filteredWebhooks.map((w) => (
              <div
                key={w.id}
                className="bg-white rounded-2xl shadow-card border border-gray-100 p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                      {w.eventType}
                    </span>
                    <span className="text-xs font-mono font-semibold text-gray-800">
                      /api/mock/webhook/{w.mockWebhookId}
                    </span>
                    {w.trackingRef && (
                      <span className="px-2 py-0.5 rounded bg-cream-200 text-[11px] font-mono text-gray-700">
                        {w.trackingRef}
                      </span>
                    )}
                    {w.identityHidden && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                        <Lock className="w-3 h-3" /> Identity Masked
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[11px]">
                    <span
                      className={`px-2 py-0.5 rounded-full font-semibold ${
                        w.status === "DELIVERED"
                          ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                          : "bg-red-50 text-red-700 border border-red-200"
                      }`}
                    >
                      {w.status} {w.httpStatus ? `(${w.httpStatus})` : ""}
                    </span>
                    <span className="text-gray-400">
                      isRealContact={String(w.isRealContact)}
                    </span>
                    <span className="text-gray-400">
                      {new Date(w.createdAt).toLocaleString()}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                      Request Payload
                    </p>
                    <pre className="p-3 rounded-xl bg-gray-900 text-gray-100 text-[11px] overflow-x-auto max-h-48">
                      {JSON.stringify(w.requestPayload, null, 2)}
                    </pre>
                  </div>
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                      Mock Receiver Response
                    </p>
                    <pre className="p-3 rounded-xl bg-gray-50 border border-gray-200 text-gray-800 text-[11px] overflow-x-auto max-h-48">
                      {JSON.stringify(w.responsePayload, null, 2)}
                    </pre>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Notifications Tab */}
      {subTab === "notifications" && (
        <div className="space-y-3">
          {filteredNotifications.length === 0 ? (
            <div className="bg-white rounded-2xl border border-gray-100 p-8 text-center text-sm text-gray-500">
              No outbox notifications recorded yet.
            </div>
          ) : (
            filteredNotifications.map((n) => (
              <div
                key={n.id}
                className="bg-white rounded-2xl shadow-card border border-gray-100 p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                      {n.channel}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-cream-200 text-[11px] font-mono text-gray-800">
                      {n.trackingRef}
                    </span>
                    <span className="text-xs font-mono text-gray-600">
                      To: {n.recipient}
                    </span>
                    {n.identityMasked && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                        <Lock className="w-3 h-3" /> Identity Masked
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-gray-500">
                    <span className="px-2 py-0.5 rounded bg-gray-100 font-semibold text-gray-700">
                      {n.status}
                    </span>
                    <span>isRealContact={String(n.isRealContact)}</span>
                    <span>{new Date(n.createdAt).toLocaleString()}</span>
                  </div>
                </div>
                {n.subject && (
                  <p className="text-xs font-semibold text-gray-900">
                    {n.subject}
                  </p>
                )}
                <p className="text-xs text-gray-700 bg-cream-50 p-3 rounded-xl border border-gray-100">
                  {n.body}
                </p>
              </div>
            ))
          )}
        </div>
      )}

      {/* Escalations Tab */}
      {subTab === "escalations" && (
        <div className="space-y-3">
          {filteredEscalations.length === 0 ? (
            <div className="bg-white rounded-2xl border border-gray-100 p-8 text-center text-sm text-gray-500">
              No escalations raised yet.
            </div>
          ) : (
            filteredEscalations.map((e) => (
              <div
                key={e.id}
                className="bg-white rounded-2xl shadow-card border border-red-100 p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-red-50 text-red-700 border border-red-200">
                      {e.level}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-cream-200 text-[11px] font-mono text-gray-800">
                      {e.trackingRef}
                    </span>
                    <span className="text-xs text-gray-600">
                      Dept: {e.departmentId ?? "UNASSIGNED"} · Webhook:{" "}
                      {e.mockWebhookId ?? "N/A"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-gray-500">
                    <span className="px-2 py-0.5 rounded bg-gray-100 font-semibold text-gray-700">
                      {e.actor}
                    </span>
                    <span>Severity {e.severity}/5</span>
                    <span>{new Date(e.createdAt).toLocaleString()}</span>
                  </div>
                </div>
                <p className="text-xs text-gray-800">{e.reason}</p>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
