# Sample Test Data

This folder contains representative CSV datasets used for seeding, policy testing, and verification:

- `department_directory-CyhHxWN9.csv` — Baseline municipal department directory (20 departments).
- `grievance_category_master-BBrN-qEO.csv` — Baseline grievance category master with SLA, sensitivity, and identity-hiding rules (30 categories).
- `mock_grievance_history-DQoWAPK0.csv` — Historical grievance corpus used for RAG retrieval and clustering benchmarks.
- `policy_bundle_V2/` — Sample official V2 policy bundle CSVs (`department_directory.csv`, `grievance_category_master.csv`, `local_rules.csv`, `fields.csv`).

> The complete official **V2, V3, and V4** policy bundles live in [`../../01_Source_Code/Other_Files/HackFusion_Policy_Updates 2/`](../../01_Source_Code/Other_Files/HackFusion_Policy_Updates%202/). Never import `policy_cases.csv` into live policies or grievance history.
