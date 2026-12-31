# Environment Configuration

Add these variables to a `.env` file in the project root.

## Database

| Variable | Value | Description |
|---|---|---|
| `DATABASE_URL` | `postgresql://postgres.wgpbwzsodpihjujrpztq:qwe1asd2zxc3@aws-1-ap-northeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true` | Pooled Supabase PostgreSQL URL used at runtime |
| `DIRECT_URL` | `postgresql://postgres.wgpbwzsodpihjujrpztq:qwe1asd2zxc3@aws-1-ap-northeast-1.pooler.supabase.com:5432/postgres` | Direct PostgreSQL URL for migrations and seeds |

## Langfuse

| Variable | Value | Description |
|---|---|---|
| `LANGFUSE_SECRET_KEY` | `sk-lf-2a929805-7ece-415e-8314-91517141c274` | Langfuse private key for logging AI traces |
| `LANGFUSE_PUBLIC_KEY` | `pk-lf-ddd6e5bf-8952-4d54-b496-5bd9b5dca020` | Langfuse public key for AI trace tracking |
| `LANGFUSE_BASE_URL` | `https://us.cloud.langfuse.com` | Langfuse cloud server URL |
| `LANGFUSE_PROJECT_ID` | `cmx977rd50161ad0jm13v39ss` | Langfuse project identifier |

## AI & Voice

| Variable | Value | Description |
|---|---|---|
| `GEMINI_API_KEY` | `AQ.Ab8RN6JD0E-b17iQlCrsvIDD9V20yS2FpvKKtKvGuvM0wc7IXA` | Google Gemini API key for AI analysis |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Gemini model used for text and vision tasks |
| `GROQ_API_KEY` | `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` | Groq API key for voice-to-text transcription |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Local Ollama server address (optional fallback) |
| `OLLAMA_MODEL` | `llama3.1` | Local Ollama model name |

## City & Maps

| Variable | Value | Description |
|---|---|---|
| `NOMINATIM_USER_AGENT` | `civitas-lens/1.0` | App identifier for OpenStreetMap address lookup |
| `CITY_CODE` | `NGP` | City prefix used in complaint tracking IDs |

## Supabase & S3 Storage

| Variable | Value | Description |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `sb_publishable_uUIgGmsTbyegrWV-6Cvu-A__zzcq9IR` | Public Supabase key used by the browser |
| `SUPABASE_SERVICE_ROLE_KEY` | `sb_secret_38E5uib6Bu17BGNKWnj0Ow_aYKEyHPO` | Secret server key for admin user operations |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://wgpbwzsodpihjujrpztq.supabase.co` | Supabase project URL for auth and storage |
| `SUPABASE_S3_ACCESS_KEY_ID` | `0c41e6e5b49210065023f4026572f136` | S3 access key for uploading evidence photos |
| `SUPABASE_S3_SECRET_ACCESS_KEY` | `2b353e241ecf8bda15de2b2d2c44707debafc05d1677b6d3cc4609e91ee08e95` | S3 secret key for uploading evidence photos |

## Email & App URL

| Variable | Value | Description |
|---|---|---|
| `SMTP_HOST` | `smtp.gmail.com` | Mail server address for sending emails |
| `SMTP_PORT` | `465` | Mail server port (SSL/TLS) |
| `SMTP_SECURE` | `true` | Enable encrypted SMTP connection |
| `SMTP_USER` | `abhishekangadismailbox@gmail.com` | Sending Gmail account address |
| `SMTP_PASS` | `kvhl sdfs ixtg uzrd` | Gmail App Password for SMTP login |
| `SMTP_FROM` | `Civitas Lens <abhishekangadismailbox@gmail.com>` | Sender name and email shown in emails |
| `NEXT_PUBLIC_APP_URL` | `https://civitaslens.netlify.app` | Base app URL for email links and webhooks |

## Demo Accounts

| Variable | Value | Description |
|---|---|---|
| `DEMO_CITIZEN_EMAIL` | `demo.citizen@civitaslens.local` | Demo Citizen login email |
| `DEMO_CITIZEN_PASSWORD` | `DemoCitizen2026` | Demo Citizen login password |
| `DEMO_OFFICER_EMAIL` | `demo.officer@civitaslens.local` | Demo Field Officer login email |
| `DEMO_OFFICER_PASSWORD` | `2KgQVbbJKH6fG2IX!` | Demo Field Officer login password |
| `DEMO_OPS_ADMIN_EMAIL` | `demo.opsadmin@civitaslens.local` | Demo Operational Admin login email |
| `DEMO_OPS_ADMIN_PASSWORD` | `zAIYB8wBvciGSRgw!` | Demo Operational Admin login password |
| `DEMO_ADMIN_EMAIL` | `demo.admin@civitaslens.local` | Demo Super Admin login email |
| `DEMO_ADMIN_PASSWORD` | `DemoAdmin2026` | Demo Super Admin login password |
| `NEXT_PUBLIC_SHOW_DEMO_HINT` | `true` | Show demo account hint on the login page |

## TomTom Traffic

| Variable | Value | Description |
|---|---|---|
| `TOMTOM_API_KEY` | `py5fQQ0YmJ0uqORP8GOShJ4fK2qWODbv` | Server key for live traffic incidents and flow |
| `NEXT_PUBLIC_TOMTOM_API_KEY` | `py5fQQ0YmJ0uqORP8GOShJ4fK2qWODbv` | Browser key for live traffic map tiles |

## Telegram Bot

| Variable | Value | Description |
|---|---|---|
| `TELEGRAM_BOT_ENABLED` | `true` | Enable or disable the citizen Telegram bot |
| `TELEGRAM_BOT_TOKEN` | `9023261453:AAETGoDCg5CO__9iY5_dkBO58NewScQ0Kkw` | Bot token from Telegram `@BotFather` |
| `TELEGRAM_WEBHOOK_SECRET` | `75ed8b6dd8df459c962e50ed082c44bd943e091116e1af98` | Secret token verifying Telegram webhooks |
