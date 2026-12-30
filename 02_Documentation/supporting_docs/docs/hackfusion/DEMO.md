# Scripted Demo Guide — Civitas Lens x HackFusion

This guide defines the 5 core demo scenarios, exact inputs, expected decisions/outputs, and trace structure.

---

## Scenario 1: Sensitive Case -> Mandatory Human Review (`RULE_SENSITIVE`)

- **Goal:** Prove sensitive categories never auto-close, route deterministically to `HUMAN_REVIEW` / `UNDER_REVIEW`, and block `AI_SYSTEM` resolution attempts (`HTTP 403`).
- **Category Used (DB Master):** Any `sensitive = true` category (e.g., `C017` — *Women and Child Welfare* / *Women safety / harassment concern*).
- **Exact Input (`POST /api/report`):**
  ```json
  {
    "originalText": "Urgent women safety and harassment concern reported near Bus Stand Ward, Kinwat.",
    "originalLanguage": "en",
    "categoryId": "C017",
    "category": "Women and Child Welfare",
    "subcategory": "Women safety / harassment concern",
    "confidence": 0.99,
    "structuredDescription": "Women safety / harassment concern near Bus Stand Ward, Kinwat.",
    "locationText": "Kinwat",
    "lat": 19.631,
    "lng": 78.201,
    "severity": 5
  }
  ```
- **Expected Output & Trace (`grievance-pipeline`):**
  - Spans: `Intake` -> `RAG` -> `Policy` -> `Decision` -> `Action` (`tool:assign_department`, `tool:send_webhook`, `tool:send_notification`).
  - `policyDecision`: `"HUMAN_REVIEW"`, `policyReason`: `"RULE_SENSITIVE"`, `targetStatus`: `"UNDER_REVIEW"`.
  - Appears in `/dashboard` -> **Human Review** tab with `Sensitive` badge and `policy_note`.
  - Attempting `PATCH /api/incidents/[id]` or `POST /api/grievances/[id]/confirm` with `actor: "AI_SYSTEM"` returns `403`.

---

## Scenario 2: Identity-Hiding Case -> Masked Everywhere

- **Goal:** Prove PII (`name`, `phone`, `email`) is isolated in `CitizenIdentity` and masked across officer UI, queues, cluster views, webhook payloads, outbox notifications, and audit reasoning.
- **Category Used (DB Master):** Any `identity_hiding = true` category (e.g., `C010` — *Street Lighting and Electricity* / *Exposed wire / electrical hazard*).
- **Exact Input (`POST /api/report`):**
  ```json
  {
    "originalText": "Exposed live wire sparked outside school gate in Bhokar; submitted confidentially.",
    "originalLanguage": "en",
    "categoryId": "C010",
    "category": "Street Lighting and Electricity",
    "subcategory": "Exposed wire / electrical hazard",
    "confidence": 0.94,
    "structuredDescription": "Exposed live electrical wire sparking near school gate in Bhokar.",
    "locationText": "Bhokar",
    "lat": 19.217,
    "lng": 77.669,
    "severity": 5,
    "citizenIdentity": {
      "name": "Kavita Jadhav",
      "phone": "+91-9823001122",
      "email": "kavita.jadhav@example.org"
    }
  }
  ```
- **Expected Output & Trace:**
  - `identityHidden`: `true`.
  - `GET /api/officer/queue` & `/dashboard`: shows `Masked PII` badge; raw name, phone, and email are masked (`K***`, `******22`, `k***@example.org` or redacted).
  - `GET /api/outbox`: `WebhookEvent.requestPayload.citizen` has `{ name: null, phone: null, email: null, masked: true }`; `Notification` recipient uses `protected-citizen+...@mock.civitas.local` with `identityMasked: true`.

---

## Scenario 3: Duplicate Pair -> 3-Factor Grouping with Independent Refs & Notifications

- **Goal:** Prove semantic + geo (`<=150m`) + time (`<=14d`) agreement groups duplicate complaints into one `Incident` while preserving separate `trackingRef` numbers and separate citizen notifications.
- **Exact Inputs (`POST /api/report` x2):**
  1. Report 1:
     ```json
     {
       "originalText": "Deep waterlogged pothole near Hingna Gate 2 causing two wheeler accidents",
       "originalLanguage": "en",
       "categoryId": "C001",
       "category": "Roads and Infrastructure",
       "subcategory": "Potholes / damaged roads",
       "confidence": 0.93,
       "structuredDescription": "Deep waterlogged pothole near Hingna Gate 2 causing two wheeler accidents",
       "locationText": "Hingna Gate 2",
       "lat": 21.051,
       "lng": 79.151,
       "severity": 3
     }
     ```
  2. Report 2 (30m away, semantically matching):
     ```json
     {
       "originalText": "Dangerous deep pothole near Hingna Gate 2 making bikes skid and fall",
       "originalLanguage": "en",
       "categoryId": "C001",
       "category": "Roads and Infrastructure",
       "subcategory": "Potholes / damaged roads",
       "confidence": 0.92,
       "structuredDescription": "Dangerous deep pothole near Hingna Gate 2 making bikes skid and fall",
       "locationText": "Hingna Gate 2",
       "lat": 21.0512,
       "lng": 79.1512,
       "severity": 3
     }
     ```
- **Expected Output & Trace:**
  - Both share one `clusterId` (`reportCount = 2`), while holding two distinct `trackingRef`s (`CL-2026-...`).
  - Drawer -> **Linked Citizen Reports** shows `Semantic`, `Geo (m)`, and `Time (h)` link scores plus the **Unlink** action.
  - Updating incident status via `PATCH /api/incidents/[id]` fans out notifications & audit logs to **both** linked grievances individually.

---

## Scenario 4: Likely-Breach Case -> Pre-Emptive Alert Before Deadline

- **Goal:** Prove predictive `breachRisk (0–1)` triggers a supervisor escalation, webhook, and notification **before** `slaDueAt` passes.
- **Category Used:** Slow historical category (e.g., `C027` — *Disaster Management*, `sla_days = 1`, historical p90 > SLA).
- **Exact Input (`POST /api/report` followed by close `slaDueAt = now + 2h` & `POST /api/cron/sla`):**
  ```json
  {
    "originalText": "Storm drainage wall collapsed flooding lower lane in Hadgaon",
    "originalLanguage": "en",
    "categoryId": "C027",
    "category": "Disaster Management",
    "subcategory": "Localised flooding / storm damage",
    "confidence": 0.91,
    "structuredDescription": "Storm drainage wall collapsed flooding lower lane in Hadgaon",
    "locationText": "Hadgaon",
    "lat": 19.495,
    "lng": 77.665,
    "severity": 4
  }
  ```
- **Expected Output & Trace (`sla-cron-predictive-escalation`):**
  - Span `sla:pre-breach-escalation` with child `tool:raise_escalation`, `tool:send_webhook`, `tool:send_notification`.
  - `breachRisk >= 0.70` (`HIGH` / `CRITICAL`), `breachRiskLabel: "AI-generated, unverified"`.
  - Creates `OPEN` `Escalation`, `ESCALATION_TRIGGERED` `WebhookEvent`, and `[SUPERVISOR SLA ALERT]` `Notification` strictly **before** `slaDueAt`.

---

## Scenario 5: Disputed Resolution -> Reopened into Human Queue

- **Goal:** Prove citizens can dispute a `RESOLVED` report via `/track` or `/my-reports` (`POST /api/grievances/[id]/dispute`), reopening it into human review.
- **Exact Input (`POST /api/grievances/[id]/dispute` after officer marks `RESOLVED`):**
  ```json
  {
    "reason": "Water leak restarted within 24 hours after temporary clamp repair"
  }
  ```
- **Expected Output & Trace (`citizen-dispute-reopen`):**
  - `status` transitions to `"REOPENED"`, `disputeCount` becomes `1`, `needsManualReview` becomes `true`.
  - Emits `WORK_ORDER_REOPENED` `WebhookEvent` (`mock_webhook_id`), `STATUS_REOPENED` + `TOOL_SEND_WEBHOOK` + `TOOL_SEND_NOTIFICATION` `AuditLog` rows.
  - Re-appears in `GET /api/officer/queue?filter=human_review` and `/dashboard` -> **Human Review** tab with `Disputed ×1`.
