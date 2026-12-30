# RAG Retrieval Verification (`Capability 03`)

## Embedding Configuration

- **Provider**: `gemini` (via `generateEmbedding` / `generateEmbeddingsBatch` in `CivitasLens/src/lib/ai/llm.ts`)
- **Model (Ingest & Query)**: `gemini-embedding-001` (`EMBEDDING_MODEL=gemini-embedding-001`)
- **Dimension**: `768` (`EMBEDDING_DIM=768`)
- **Storage**: Supabase PostgreSQL `pgvector` (`0.8.2`, column `HistoricalGrievance.embedding` of type `vector(768)`), with `embeddingJson` column fallback if `pgvector` is unavailable.
- **Ingest Format**: `[${category} - ${subcategory}] ${complaint_text}`
- **Indexed Rows**: `800 / 800` `HistoricalGrievance` rows (`scripts/embed-history.ts` idempotently skips already-embedded rows on re-run: `Rows needing embedding: 0 | Already embedded (skipped): 800`).

---

## 5-Query Multilingual Retrieval Check (`k = 3` printed)

### Query 1 — Marathi (Water Supply / Pipeline leakage)
- **Query**: `"हदगाव शहराजवळ पाण्याची पाईपलाईन फुटून सतत पाणी वाया जात आहे."`
- **Expected Topic**: `Water Supply` — `Pipeline leakage` near Hadgaon Town
- **Top-3 Retrieved**:
  1. `GRV-00063` | Similarity: `0.9085` | `Water Supply` (`Pipeline leakage`) — *"Water is leaking continuously from a pipeline near Hadgaon Town."*
  2. `GRV-00554` | Similarity: `0.8451` | `Water Supply` (`Pipeline leakage`) — *"A roadside water pipe appears damaged near Hanegaon and water is flowing onto the road."* (`5` days to resolve)
  3. `GRV-00353` | Similarity: `0.8298` | `Water Supply` (`Pipeline leakage`) — *"Water is leaking continuously from a pipeline near Bhokar Town."* (`7` days to resolve)
- **Honest Judgment**: **On-topic (3/3)**. Ranked the exact Hadgaon Town pipeline leakage case first (`0.9085`), followed by two other pipeline leakage cases.

### Query 2 — Marathi (Roads and Infrastructure / Pothole)
- **Query**: `"पाथ्रड जवळ रस्त्यावर मोठा खड्डा पडला आहे आणि दुचाकी घसरत आहेत."`
- **Expected Topic**: `Roads and Infrastructure` — `Potholes / damaged roads` near Pathrad
- **Top-3 Retrieved**:
  1. `GRV-00036` | Similarity: `0.8022` | `Roads and Infrastructure` (`Potholes / damaged roads`) — *"A pothole has developed near Pathrad and two-wheelers are swerving around it."*
  2. `GRV-00634` | Similarity: `0.7559` | `Roads and Infrastructure` (`Footpath / sidewalk damage`) — *"Tiles are loose on the footpath near Pathrad."*
  3. `GRV-00717` | Similarity: `0.7464` | `Roads and Infrastructure` (`Potholes / damaged roads`) — *"A pothole has developed near Thara and two-wheelers are swerving around it."* (`11` days to resolve)
- **Honest Judgment**: **On-topic (3/3)**, with #2 being a slightly broader sibling subcategory (`Footpath / sidewalk damage` in the same locality `Pathrad`), and #1 and #3 matching the exact pothole/two-wheeler issue.

### Query 3 — Hindi (Street Lighting and Electricity / Streetlight)
- **Query**: `"सोनखेड़ के पास गली में दो स्ट्रीटलाइट कई दिनों से बंद हैं, रात में अंधेरा रहता है।"`
- **Expected Topic**: `Street Lighting and Electricity` — `Streetlight not working` near Sonkhed
- **Top-3 Retrieved**:
  1. `GRV-00062` | Similarity: `0.9031` | `Street Lighting and Electricity` (`Streetlight not working`) — *"Two streetlights on the lane near Sonkhed are switched off."* (`11` days to resolve)
  2. `GRV-00381` | Similarity: `0.8566` | `Street Lighting and Electricity` (`Streetlight not working`) — *"Two streetlights on the lane near Bhokar Town are switched off."* (`12` days to resolve)
  3. `GRV-00687` | Similarity: `0.8566` | `Street Lighting and Electricity` (`Streetlight not working`) — *"Two streetlights on the lane near Bhokar Town are switched off."*
- **Honest Judgment**: **On-topic (3/3)**. Exact Sonkhed streetlight match ranked #1 (`0.9031`).

### Query 4 — Hindi (Education / Government school infrastructure)
- **Query**: `"बिलोली शहर के पास सरकारी स्कूल की कक्षा की छत की मरम्मत की जरूरत है।"`
- **Expected Topic**: `Education` — `Government school infrastructure issue` near Biloli Town
- **Top-3 Retrieved**:
  1. `GRV-00044` | Similarity: `0.8944` | `Education` (`Government school infrastructure issue`) — *"The classroom roof at the government school near Biloli Town needs repair."* (`15` days to resolve)
  2. `GRV-00574` | Similarity: `0.8944` | `Education` (`Government school infrastructure issue`) — *"The classroom roof at the government school near Biloli Town needs repair."*
  3. `GRV-00747` | Similarity: `0.8323` | `Education` (`Government school infrastructure issue`) — *"The classroom roof at the government school near Loha Town needs repair."* (`12` days to resolve)
- **Honest Judgment**: **On-topic (3/3)**. Both Biloli Town school roof cases tied at #1/#2 (`0.8944`).

### Query 5 — English (Revenue and Land Records / Delayed certificate)
- **Query**: `"My residence certificate application has been pending for weeks at the Loha Town office."`
- **Expected Topic**: `Revenue and Land Records` — `Delayed certificate / record service` near Loha Town
- **Top-3 Retrieved**:
  1. `GRV-00059` | Similarity: `0.9366` | `Revenue and Land Records` (`Delayed certificate / record service`) — *"My application for a residence certificate has not been updated at the service office in Loha Town."* (`4` days to resolve)
  2. `GRV-00066` | Similarity: `0.8436` | `Revenue and Land Records` (`Delayed certificate / record service`) — *"My application for a residence certificate has not been updated at the service office in Taroda."* (`10` days to resolve)
  3. `GRV-00230` | Similarity: `0.8335` | `Revenue and Land Records` (`Delayed certificate / record service`) — *"My application for a residence certificate has not been updated at the service office in Wai."* (`17` days to resolve)
- **Honest Judgment**: **On-topic (3/3)**. Exact Loha Town match ranked #1 (`0.9366`).

---

## Guardrail & Fallback Checks

- **Empty RAG (`ragDisabled: true`)**: Pipeline completes cleanly with `ragMatchedCount: 0`, `policyDecision: "HUMAN_REVIEW"`, `policyReason: "RULE_MANUAL_FALLBACK"`, `targetStatus: "UNDER_REVIEW"`.
- **`ai_auto_closed = true AND sensitive = true` history rows**: `0` such rows exist in `mock_grievance_history-DQoWAPK0.csv`; synthetic warning test (`GRV-WARN-01`) confirmed `runRagAgent` flags it as `sensitive_auto_closed_warning: true`, sets `supportsResolution: false`, and `runPolicyAgent` returns `HUMAN_REVIEW` (`RULE_SENSITIVE`) while logging that the historical sensitive auto-close was ignored.
- **Langfuse Trace**: Trace `8b5d27d60dc2d802c234ce891ff243a0` recorded `Intake`, `RAG` (with retrieved `grievance_id` + `similarity` scores, `embeddingModel: "gemini-embedding-001"`, `embeddingDim: 768`), `Policy`, `Decision`, and `Action` spans (`flushed: true, enabled: true`).
