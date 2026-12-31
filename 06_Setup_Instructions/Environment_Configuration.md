# Environment Configuration

Copy [`../01_Source_Code/Other_Files/.env.example`](../01_Source_Code/Other_Files/.env.example) to `.env` in the project root and replace the placeholder values with your own.

## Database

| Variable | Example Value | Description |
|---|---|---|
| `DATABASE_URL` | `postgresql://postgres.YOUR_PROJECT_REF:YOUR_PASSWORD@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true` | Pooled Supabase PostgreSQL URL used at runtime |
| `DIRECT_URL` | `postgresql://postgres.YOUR_PROJECT_REF:YOUR_PASSWORD@aws-0-ap-south-1.pooler.supabase.com:5432/postgres` | Direct PostgreSQL URL for migrations and seeds |

## Langfuse

| Variable | Example Value | Description |
|---|---|---|
| `LANGFUSE_SECRET_KEY` | `sk-lf-your-secret-key` | Langfuse private key for logging AI traces |
| `LANGFUSE_PUBLIC_KEY` | `pk-lf-your-public-key` | Langfuse public key for AI trace tracking |
| `LANGFUSE_BASE_URL` | `https://us.cloud.langfuse.com` | Langfuse cloud server URL |
| `LANGFUSE_PROJECT_ID` | `your-langfuse-project-id` | Langfuse project identifier |

## AI & Voice

| Variable | Example Value | Description |
|---|---|---|
| `GEMINI_API_KEY` | `your-gemini-api-key-here` | Google Gemini API key for AI analysis |
| `GEMINI_MODEL` | `gemini-2.0-flash` | Gemini model used for text and vision tasks |
| `GROQ_API_KEY` | `your-groq-api-key-here` | Groq API key for voice-to-text transcription |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Local Ollama server address (optional fallback) |
| `OLLAMA_MODEL` | `llama3.1` | Local Ollama model name |

## City & Maps

| Variable | Example Value | Description |
|---|---|---|
| `NOMINATIM_USER_AGENT` | `civitas-lens/1.0` | App identifier for OpenStreetMap address lookup |
| `CITY_CODE` | `CIV` | City prefix used in complaint tracking IDs |

## Supabase & S3 Storage

| Variable | Example Value | Description |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `your-supabase-anon-key-here` | Public Supabase key used by the browser |
| `SUPABASE_SERVICE_ROLE_KEY` | `your-supabase-service-role-key-here` | Secret server key for admin user operations |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://YOUR_PROJECT_REF.supabase.co` | Supabase project URL for auth and storage |
| `SUPABASE_S3_ACCESS_KEY_ID` | `your-supabase-s3-access-key-id` | S3 access key for uploading evidence photos |
| `SUPABASE_S3_SECRET_ACCESS_KEY` | `your-supabase-s3-secret-access-key` | S3 secret key for uploading evidence photos |

## Email & App URL

| Variable | Example Value | Description |
|---|---|---|
| `SMTP_HOST` | `smtp.gmail.com` | Mail server address for sending emails |
| `SMTP_PORT` | `465` | Mail server port (SSL/TLS) |
| `SMTP_SECURE` | `true` | Enable encrypted SMTP connection |
| `SMTP_USER` | `your-gmail-address@gmail.com` | Sending Gmail account address |
| `SMTP_PASS` | `your-16-char-gmail-app-password` | Gmail App Password for SMTP login |
| `SMTP_FROM` | `Civitas Lens <your-gmail-address@gmail.com>` | Sender name and email shown in emails |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` | Base app URL for email links and webhooks |

## Demo Accounts

| Variable | Example Value | Description |
|---|---|---|
| `DEMO_CITIZEN_EMAIL` | `your-demo-citizen@example.com` | Demo Citizen login email |
| `DEMO_CITIZEN_PASSWORD` | `replace-with-demo-citizen-password` | Demo Citizen login password |
| `DEMO_OFFICER_EMAIL` | `your-demo-officer@example.com` | Demo Field Officer login email |
| `DEMO_OFFICER_PASSWORD` | `replace-with-demo-officer-password` | Demo Field Officer login password |
| `DEMO_OPS_ADMIN_EMAIL` | `your-demo-ops-admin@example.com` | Demo Operational Admin login email |
| `DEMO_OPS_ADMIN_PASSWORD` | `replace-with-demo-ops-admin-password` | Demo Operational Admin login password |
| `DEMO_ADMIN_EMAIL` | `your-demo-admin@example.com` | Demo Super Admin login email |
| `DEMO_ADMIN_PASSWORD` | `replace-with-demo-admin-password` | Demo Super Admin login password |
| `NEXT_PUBLIC_SHOW_DEMO_HINT` | `true` | Show demo account hint on the login page |

## TomTom Traffic

| Variable | Example Value | Description |
|---|---|---|
| `TOMTOM_API_KEY` | `your-tomtom-server-api-key` | Server key for live traffic incidents and flow |
| `NEXT_PUBLIC_TOMTOM_API_KEY` | `your-tomtom-domain-restricted-key` | Browser key for live traffic map tiles |

## Telegram Bot

| Variable | Example Value | Description |
|---|---|---|
| `TELEGRAM_BOT_ENABLED` | `true` | Enable or disable the citizen Telegram bot |
| `TELEGRAM_BOT_TOKEN` | `your-telegram-bot-token` | Bot token from Telegram `@BotFather` |
| `TELEGRAM_WEBHOOK_SECRET` | `replace-with-random-webhook-secret` | Secret token verifying Telegram webhooks |
