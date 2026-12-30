import { EventEmitter } from "node:events";

export interface OverviewChangeEvent {
  eventId: number;
  type:
    | "REPORT_CREATED"
    | "REPORT_ASSIGNED"
    | "REPORT_UPDATED"
    | "REPORT_REJECTED"
    | "REPORT_REOPENED"
    | "REPORT_RESOLVED"
    | "WORK_ORDER_CHANGED"
    | "EVIDENCE_SUBMITTED"
    | "ESCALATION_CHANGED"
    | "POLICY_CHANGED"
    | "SECURITY_EVENT"
    | "CLOCK_CHANGED";
  reportId?: string;
  at: string;
}

const g = globalThis as unknown as {
  __civitasOverviewBus?: EventEmitter;
  __civitasOverviewSeq?: number;
};

const bus = g.__civitasOverviewBus ?? new EventEmitter();
bus.setMaxListeners(100);
g.__civitasOverviewBus = bus;

export function getLatestOverviewEventId(): number {
  return g.__civitasOverviewSeq ?? 0;
}

export function emitOverviewChange(
  type: OverviewChangeEvent["type"],
  reportId?: string
): OverviewChangeEvent {
  const nextId = (g.__civitasOverviewSeq ?? 0) + 1;
  g.__civitasOverviewSeq = nextId;
  const event: OverviewChangeEvent = {
    eventId: nextId,
    type,
    reportId,
    at: new Date().toISOString(),
  };
  bus.emit("change", event);
  return event;
}

export function subscribeOverviewChanges(
  handler: (event: OverviewChangeEvent) => void
): () => void {
  bus.on("change", handler);
  return () => {
    bus.off("change", handler);
  };
}
