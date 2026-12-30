# Civitas Lens — Project Documentation

**Team:** Nightreign  
**Track / Event:** HackFusion 4  
**Tagline:** *Where every voice shapes the city.*

---

## Contents of `02_Documentation/`

- **`README.md`** (this file) — Complete overview, architecture summary, technology stack, and navigation guide.
- **`Project_Overview.pdf`** — Polished multi-page executive & technical brief with embedded architecture diagram.
- **`Architecture_Diagram.png`** — High-resolution 4-layer system architecture diagram.
- **`supporting_docs/`** — Deep-dive technical markdowns, ML & Rust migration reports, change summaries, auth guides, and the original `PITCH_DECK.md`.

---

## 1. Problem Statement

Indian urban local bodies face a dual breakdown in civic grievance handling:
1. **Citizen Exclusion:** Over 70% of urban residents prefer regional languages or code-mixed speech, yet existing portals require formal English/Hindi typing, ward codes, and multi-step forms — leading to high drop-off and suppressed urgency.
2. **Authority Overload:** Single infrastructure failures spawn dozens of duplicate reports across portals and chat apps, lacking GPS coordinates, severity scoring, or safe policy-driven migration when municipal rules evolve.

## 2. Solution Summary

**Civitas Lens** bridges both sides with a dual-layer civic intelligence platform:
- **Empathy Layer (Citizen):** Voice or text input in 12+ Indian languages & Hinglish, read-aloud confirmation, adaptive follow-up questions, opt-in **`Keep Me Anonymous`** PII masking, and access via both **Web Portal** and **Telegram Bot (`@civitaslens_bot`)**.
- **Execution Layer (Authority):** Objective profanity-scrubbed action briefs, 150m geo-temporal-semantic clustering, live **TomTom Traffic + Ward Boundary** incident map, **category-specific Policy Engine (`V1–V4`)** with automatic stale-prompt superseding, and a **Rust Axum + PyO3 CPU-only ML** microservice (`port 4100`).

## 3. Five-Stage Agentic Pipeline

1. **Intake Agent:** Language detection, structured extraction, severity & urgency scoring, profanity scrubbing.
2. **RAG Agent:** Retrieves historically similar resolved cases via `pgvector` embeddings.
3. **Policy Gate:** Applies sensitive-category human review, confidence threshold, identity masking, and active `V1–V4` master/local rules.
4. **Decision Agent:** Computes SLA deadline from original `createdAt`, breach risk score, and escalation level.
5. **Action Tools:** Idempotent DB transaction + post-commit hooks (`AuditLog`, `StatusUpdate`, webhooks, masked notifications/email).

## 4. Technology Stack

| Layer | Technologies |
|---|---|
| Frontend & Web API | Next.js 15 (App Router), React 19, TypeScript 5.6, Tailwind CSS 3.4, Lucide, Recharts |
| Maps & Geospatial | Leaflet 1.9, React-Leaflet 5, OSM/Esri tiles, TomTom Traffic API, Nominatim Geocoding, GeoJSON Wards |
| Performance & ML Service | Rust (Axum, Tokio), PyO3 CPU-only ML worker, NumPy, SciPy (no `pickle`/`joblib`) |
| Database, Auth & Storage | Supabase (PostgreSQL 16 + `pgvector`, GoTrue Auth, S3 Storage), Prisma ORM 6 |
| AI / Voice / Tracing | Google Gemini 2.x + Embeddings, Groq Whisper STT, Ollama fallback, Langfuse v4 OpenTelemetry |
| Messaging & DevOps | Telegram Bot API (polling/webhook), Nodemailer (Gmail SMTP), Docker Compose, Netlify |

## 5. Setup & Environment Variables

See:
- [`../06_Setup_Instructions/Installation_Guide.md`](../06_Setup_Instructions/Installation_Guide.md)
- [`../06_Setup_Instructions/Environment_Configuration.md`](../06_Setup_Instructions/Environment_Configuration.md)
- [`../06_Setup_Instructions/Requirements.txt`](../06_Setup_Instructions/Requirements.txt)

## 6. Key Demo & QA Artifacts

- **Screenshots:** `../03_Demo/Screenshots/` (9 screens covering citizen & authority journeys)
- **Test Cases:** `../04_Test_Cases/Test_Cases.pdf` (all 30 automated test suites + manual QA checks)
- **Sample Data:** `../04_Test_Cases/Sample_Test_Data/` (seed CSVs + sample V2 policy bundle)
- **Presentation:** `../05_Presentation/Project_Presentation.pptx` (13-slide widescreen deck)
