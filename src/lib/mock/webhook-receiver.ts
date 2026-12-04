import { randomUUID } from "crypto";

export interface MockWebhookReceiveInput {
  mockWebhookId: string;
  eventType: string;
  reportId?: string | null;
  departmentId?: string | null;
  isRealContact?: boolean;
  payload: Record<string, unknown>;
}

export interface MockWebhookReceiveResult {
  accepted: boolean;
  httpStatus: number;
  mockWebhookId: string;
  eventType: string;
  receiptId: string;
  receivedAt: string;
  receiverEndpoint: string;
  isRealContact: boolean;
  blockedRealContact: boolean;
  message: string;
}

/**
 * Internal mock webhook receiver.
 * Never performs any outbound external network request and blocks real-contact delivery.
 */
export function receiveMockWebhook(
  input: MockWebhookReceiveInput
): MockWebhookReceiveResult {
  const safeWebhookId = input.mockWebhookId.trim() || "MOCK-DEFAULT";
  const receivedAt = new Date().toISOString();
  const receiptId = `WHR-${randomUUID().slice(0, 8).toUpperCase()}`;

  if (input.isRealContact) {
    return {
      accepted: false,
      httpStatus: 403,
      mockWebhookId: safeWebhookId,
      eventType: input.eventType,
      receiptId,
      receivedAt,
      receiverEndpoint: `/api/mock/webhook/${encodeURIComponent(safeWebhookId)}`,
      isRealContact: true,
      blockedRealContact: true,
      message:
        "Blocked: is_real_contact is true; real external endpoints are never contacted.",
    };
  }

  return {
    accepted: true,
    httpStatus: 202,
    mockWebhookId: safeWebhookId,
    eventType: input.eventType,
    receiptId,
    receivedAt,
    receiverEndpoint: `/api/mock/webhook/${encodeURIComponent(safeWebhookId)}`,
    isRealContact: false,
    blockedRealContact: false,
    message: `Mock work-order/escalation event '${input.eventType}' accepted by internal receiver '${safeWebhookId}'.`,
  };
}
