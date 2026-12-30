# CSV Data-Swap Test (`docs/hackfusion/SWAP_TEST.md`)

**Objective:** Verify zero data-specific hardcoding (`AGENTS.md` Rule #1) by modifying the source CSVs (changing SLA, adding a new taluka, and adding a brand-new unseen category), re-seeding PostgreSQL, and running the live LLM grievance pipeline with **zero edits to any `src/` file**.

---

## 1. CSV Modifications Tested

Swapped CSV copies were placed outside the source tree (`scratch/swap-data/`) and loaded via `DEPARTMENT_DIRECTORY_CSV`, `CATEGORY_MASTER_CSV`, and `GRIEVANCE_HISTORY_CSV`:

- **`department_directory.csv` diff (added new taluka `Kalamnuri` to `D008`):**
  ```diff
  - ...; Himayatnagar; Mukhed,...
  + ...; Himayatnagar; Mukhed; Kalamnuri,...
  ```
- **`grievance_category_master.csv` diff (changed `C001` SLA `5 -> 2` and added `C031`):**
  ```diff
  < C001,Roads and Infrastructure,Potholes / damaged roads,D001,Public Works Department,Public Works Department - Duty Officer (Demo),5,False,False,HIGH,True,AI may recommend routing; closure must follow configured policy and human/customer confirmation.
  > C001,Roads and Infrastructure,Potholes / damaged roads,D001,Public Works Department,Public Works Department - Duty Officer (Demo),2,False,False,HIGH,True,AI may recommend routing; closure must follow configured policy and human/customer confirmation.
  > C031,Smart Street Assets,Solar smart kiosk outage,D008,Municipal Administration,Municipal Administration - Duty Officer (Demo),4,False,False,HIGH,True,AI may recommend routing; closure must follow configured policy and human/customer confirmation.
  ```

---

## 2. Re-Seed Output & Zero-Code-Change Guarantee

- **`git status --short src/` before & after test:** Identical (no source file modified during swap test).
- **`npm run db:seed` output (swapped CSVs):**
  ```text
  Loading 20 departments from ...\swap-data\department_directory.csv...
  Loading 31 categories from ...\swap-data\grievance_category_master.csv...
  Loading 800 historical grievances from ...\swap-data\mock_grievance_history.csv...
  Skipping demo report creation (15 reports already exist).
  Seed complete: 20 departments (DB: 20), 31 categories (DB: 31), 800 historical grievances (DB: 800).
  ```

---

## 3. Full Pipeline Run on New Unseen Category (`C031`) & New Taluka (`Kalamnuri`)

- **Input Transcript:** `"Solar smart kiosk outage near Kalamnuri bus stand for 2 days, emergency panic button not lighting up."` (Location: `"Kalamnuri"`, no category hint provided).
- **Observed Pipeline Output:**
  ```json
  {
    "c001UpdatedSlaDays": 2,
    "d008IncludesKalamnuri": true,
    "c031Category": "Smart Street Assets",
    "trackingRef": "CL-2026-NGP-00016",
    "traceId": "fdd391c194c0946cdc77436a1d2ce6ab",
    "extractedCategoryId": "C031",
    "extractedCategory": "Smart Street Assets",
    "extractedSubcategory": "Solar smart kiosk outage",
    "extractedModel": "gemini-3.5-flash-lite",
    "policyDecision": "AUTO_RESOLVE",
    "policyReason": "RULE_AUTO_RESOLVE",
    "assignedDepartmentId": "D008",
    "slaDueAt": "2026-12-08T19:19:39.828Z"
  }
  ```

---

## 4. Restoration Check

After capturing the output above, temporary test rows (`CL-2026-NGP-00016`, `C031`) were removed and `npm run db:seed` restored the original baseline (`20 departments, 30 categories, 800 historical grievances`).

**Result:** **PASS** — New category, updated SLA, and new taluka worked end-to-end with zero source code modifications.
