# Civitas Lens — Project Documentation (Team NIGHTREIGN)

This folder contains the primary project documentation for **Civitas Lens** (HackFusion 4).

## Contents
- **`README.md`** (this file) — Quick navigation and summary.
- **`Project_Overview.pdf`** — Multi-page executive and technical brief with embedded architecture diagram.
- **`diagrams/`** — Cleaned high-resolution architecture and design PNG diagrams:
  - [`NIGHTREIGN_Full_System_Architecture.png`](diagrams/NIGHTREIGN_Full_System_Architecture.png) — Full System Architecture
  - [`NIGHTREIGN_Pipeline_Flow.png`](diagrams/NIGHTREIGN_Pipeline_Flow.png) — Pipeline Flow
  - [`NIGHTREIGN_High_Level_Design.png`](diagrams/NIGHTREIGN_High_Level_Design.png) — High-Level Design (HLD)
  - [`NIGHTREIGN_Low_Level_Design.png`](diagrams/NIGHTREIGN_Low_Level_Design.png) — Low-Level Design (LLD)
- **`supporting_docs/`** — Deep-dive engineering docs (`features.md`, `tech-implementation.md`, `EXTENSIONS.md`, `IMPLEMENTATION_STATUS.md`, `PITCH_DECK.md`, Rust & ML migration reports, and auth notes).

## Key Highlights
- **Multilingual Voice Intake:** 12+ Indian languages & Hinglish via Groq Whisper (`whisper-large-v3-turbo`) + Web Speech API + Gemini.
- **Dual-Layer Brief & Anonymity:** Preserves citizen urgency alongside an objective brief; `Keep Me Anonymous` masks PII across all roles (`officer`, `admin`, `superadmin`) and `AuditLog`.
- **Dynamic Policy Engine (`V1–V4`):** Official bundles (`V1`: 20 depts/30 cats → `V2`: 28/40/160 rules → `V3`: 28/50/200 rules + `evidence_mode` → `V4`: 28/60/240 rules + `escalation_hours`), category-specific switching/rollback, original `createdAt` SLA math, and automatic superseding of stale `PENDING` missing-info requests.
- **Citizen Telegram Bot (`@civitaslens_bot`):** Citizen-only addon reusing existing DB schema with GoTrue auth, photo upload, anonymity toggle, tracking, and confirm/reopen.
- **Incident Map:** Leaflet + 30-city & India state ward boundaries (pane `z-index: 350`) + clickable TomTom live traffic even while ward boundaries are active.
- **Rust Core + PyO3 ML (`:4100`):** EXIF-free image sanitization, RBAC/rate-limit checks, and CPU-only NumPy/SciPy ML shadow scoring (no `pickle`/`joblib`).

For full setup, environment variables, and testing instructions, see the root [`README.md`](../README.md) and [`../06_Setup_Instructions/`](../06_Setup_Instructions/).
