# Environment Configuration

Copy [`../01_Source_Code/Other_Files/.env.example`](../01_Source_Code/Other_Files/.env.example) to `.env` in the project root and fill in your values.
Keep real passwords, tokens, and API keys only in your local `.env` — never commit them to Git.

## 1. Database

| Variable | Value / Key Format | Explanation |
|---|---|---|
| `DATABASE_URL` | `postgresql://postgres.YOUR_PROJECT_REF:YOUR_PASSWORD@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true` | Main database URL used while running (pooler, port `6543`) |
| `DIRECT_URL` | `postgresql://postgres.YOUR_PROJECT_REF:YOUR_PASSWORD@aws-0-ap-south-1.pooler.supabase.com:5432/postgres` | Direct database URL for migrations and seeds (port `5432`) |

## 2. Login & Demo Accounts

| Variable | Value / Key Format | Explanation |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://YOUR_PROJECT_REF.supabase.co` | Supabase project URL for logins |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `eyJ...` | Public Supabase key used by the browser |
| `SUPABASE_SERVICE_ROLE_KEY` | `eyJ...` | Secret server key for managing users |
| `ENABLE_PHONE_ONBOARDING` | `true` | Turn phone verification step on/off |
| `PHONE_VERIFICATION_MODE` | `mock` / `supabase` | Demo OTP (`mock`) or real SMS (`supabase`) |
| `PHONE_MOCK_OTP` | `123456` | Test 6-digit OTP in `mock` mode |
| `DEMO_CITIZEN_EMAIL` | `your-demo-citizen@example.com` | Demo Citizen login email |
| `DEMO_CITIZEN_PASSWORD` | `replace-with-demo-citizen-password` | Demo Citizen login password |
| `DEMO_OFFICER_EMAIL` | `your-demo-officer@example.com` | Demo Field Officer login email |
| `DEMO_OFFICER_PASSWORD` | `replace-with-demo-officer-password` | Demo Field Officer login password |
| `DEMO_OPS_ADMIN_EMAIL` | `your-demo-ops-admin@example.com` | Demo Operational Admin login email |
| `DEMO_OPS_ADMIN_PASSWORD` | `replace-with-demo-ops-admin-password` | Demo Operational Admin login password |
| `DEMO_ADMIN_EMAIL` | `your-demo-admin@example.com` | Demo Super Admin login email |
| `DEMO_ADMIN_PASSWORD` | `replace-with-demo-admin-password` | Demo Super Admin login password |
| `NEXT_PUBLIC_SHOW_DEMO_HINT` | `true` | Show demo account hint on `/login` |

## 3. Photo Uploads (Supabase S3)

| Variable | Value / Key Format | Explanation |
|---|---|---|
| `SUPABASE_S3_ACCESS_KEY_ID` | `your-supabase-s3-access-key-id` | Access key for uploading evidence photos |
| `SUPABASE_S3_SECRET_ACCESS_KEY` | `your-supabase-s3-secret-access-key` | Secret key for S3 uploads |
| `SUPABASE_S3_BUCKET` | `grievance-uploads` | Bucket name for uploaded photos |
| `SUPABASE_S3_REGION` | `ap-south-1` | Supabase storage region |
| `SUPABASE_S3_ENDPOINT` | `https://YOUR_PROJECT_REF.storage.supabase.co/storage/v1/s3` | S3 upload endpoint URL |
| `SUPABASE_S3_PUBLIC_BASE_URL` | `https://YOUR_PROJECT_REF.supabase.co` | Optional custom base URL for photo links |
| `SUPABASE_S3_REQUIRED` | `false` | Fail uploads if S3 is missing instead of saving locally |

## 4. AI & Voice

| Variable | Value / Key Format | Explanation |
|---|---|---|
| `LLM_PROVIDER` | `gemini` / `ollama` | Main AI provider |
| `LLM_FALLBACK_PROVIDER` | `gemini` / `ollama` | Backup AI provider |
| `GEMINI_API_KEY` | `AIza...` | Google Gemini key for summaries, vision, and matching |
| `GEMINI_MODEL` | `gemini-2.0-flash` | Gemini model name |
| `EMBEDDING_MODEL` | `gemini-embedding-001` | Text embedding model for similar reports |
| `EMBEDDING_DIM` | `768` | Embedding vector size |
| `GROQ_API_KEY` | `gsk_...` | Groq key for voice-to-text (Hindi, Marathi, English) |
| `GROQ_STT_MODEL` | `whisper-large-v3-turbo` | Groq Whisper model name |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Local Ollama server URL |
| `OLLAMA_MODEL` | `llama3.1` | Local Ollama model name |

## 5. Maps, Traffic & Grouping

| Variable | Value / Key Format | Explanation |
|---|---|---|
| `TOMTOM_API_KEY` | `your-tomtom-server-api-key` | Server key for live traffic and incidents |
| `NEXT_PUBLIC_TOMTOM_API_KEY` | `your-tomtom-domain-restricted-key` | Browser key for live traffic map lines |
| `NEXT_PUBLIC_WARD_BOUNDARIES_URL` | `/data/ward-boundaries.geojson` | Optional ward boundary GeoJSON URL |
| `NOMINATIM_USER_AGENT` | `civitas-lens/1.0` | App label for OpenStreetMap address lookup |
| `CITY_CODE` | `CIV` | Short city prefix used in tracking IDs |
| `GEOCODE_DEFAULT_LAT` | `20.5937` | Default server geocoding latitude |
| `GEOCODE_DEFAULT_LNG` | `78.9629` | Default server geocoding longitude |
| `GEOCODE_SEARCH_SUFFIX` | `India` | Suffix added to keep address search local |
| `NEXT_PUBLIC_DEFAULT_LAT` | `20.5937` | Starting map latitude |
| `NEXT_PUBLIC_DEFAULT_LNG` | `78.9629` | Starting map longitude |
| `DATA_DIR` | `docs/hackfusion/data` | Optional folder for CSV seed files |
| `CATEGORY_MASTER_CSV` | `grievance_category_master-BBrN-qEO.csv` | Optional category CSV filename |
| `DEPARTMENT_DIRECTORY_CSV` | `department_directory-CyhHxWN9.csv` | Optional department CSV filename |
| `GRIEVANCE_HISTORY_CSV` | `mock_grievance_history-DQoWAPK0.csv` | Optional history CSV filename |
| `POLICY_CONFIDENCE_THRESHOLD` | `0.85` | Minimum AI confidence to auto-route |
| `SLA_HIGH_RISK_THRESHOLD` | `0.70` | Score above which a case is flagged high SLA risk |
| `CLUSTER_RADIUS_METERS` | `150` | Max distance (m) to group nearby reports |
| `CLUSTER_TIME_WINDOW_DAYS` | `14` | Max days apart to group reports |
| `CLUSTER_SEMANTIC_THRESHOLD` | `0.87` | Minimum text similarity to group reports |

## 6. Activity Tracking (Langfuse)

| Variable | Value / Key Format | Explanation |
|---|---|---|
| `LANGFUSE_PUBLIC_KEY` | `pk-lf-...` | Langfuse public key for AI logs |
| `LANGFUSE_SECRET_KEY` | `sk-lf-...` | Langfuse secret key |
| `LANGFUSE_BASE_URL` | `https://us.cloud.langfuse.com` | Langfuse server URL |
| `LANGFUSE_HOST` | `https://cloud.langfuse.com` | Optional alias for `LANGFUSE_BASE_URL` |
| `LANGFUSE_PROJECT_ID` | `cm...` | Optional Langfuse project ID |
| `LANGFUSE_PUBLIC_TRACES` | `false` | Make AI trace links public if `true` |

## 7. Email & Telegram Bot

| Variable | Value / Key Format | Explanation |
|---|---|---|
| `SMTP_HOST` | `smtp.gmail.com` | Mail server address |
| `SMTP_PORT` | `465` | Mail server port |
| `SMTP_SECURE` | `true` | Use SSL/TLS encryption |
| `SMTP_USER` | `your-gmail-address@gmail.com` | Sender email address |
| `SMTP_PASS` | `your-16-char-app-password` | 16-character Gmail App Password |
| `SMTP_FROM` | `Civitas Lens <your-gmail-address@gmail.com>` | Sender name and address shown in emails |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` | App base URL for email links and Telegram webhook |
| `TELEGRAM_BOT_ENABLED` | `true` / `false` | Turn `@civitaslens_bot` on/off |
| `TELEGRAM_BOT_TOKEN` | `123456789:ABCdef...` | Secret bot token from `@BotFather` |
| `TELEGRAM_WEBHOOK_SECRET` | `replace-with-random-webhook-secret` | Secret verifying incoming Telegram webhooks |

## 8. Rust Helper & ML Flags

| Variable | Value / Key Format | Explanation |
|---|---|---|
| `RUST_CORE_ENABLED` | `false` | Turn fast Rust helper service on/off |
| `RUST_CORE_URL` | `http://rust-core:4100` | Internal Docker URL for Rust helper |
| `RUST_CORE_TIMEOUT_MS` | `3000` | Timeout (ms) before falling back |
| `RUST_INTERNAL_SECRET` | `replace-with-random-internal-secret` | Shared secret between Next.js and Rust helper |
| `RUST_MEDIA_REQUIRED` | `false` | Reject uploads if Rust sanitizer is down |
| `ML_DETERMINISTIC_STATUS_ENABLED` | `false` | Use rule-based status checks |
| `ML_DETERMINISTIC_CLUSTER_SUMMARY_ENABLED` | `false` | Use rule-based cluster summaries |
| `ML_FOLLOWUP_FSM_ENABLED` | `false` | Use structured follow-up question logic |
| `ML_MEDIA_QUALITY_PRECHECK_ENABLED` | `false` | Catch blurry or blank photos early |
| `ML_CATEGORY_MODE` | `off` / `shadow` / `hybrid` | Lightweight category ML mode |
| `ML_SLA_MODE` | `off` / `shadow` / `active` | Lightweight SLA-risk ML mode |
