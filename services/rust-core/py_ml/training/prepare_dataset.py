"""PII-scrubbed, leakage-checked dataset preparation for Civitas Lens ML training."""

from __future__ import annotations

import csv
import hashlib
import re
from pathlib import Path
from typing import Dict, List, Tuple

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
AADHAAR_RE = re.compile(r"\b\d{4}[\s\-]?\d{4}[\s\-]?\d{4}\b")
PHONE_RE = re.compile(r"(?:\+91[\s\-]?)?\b[6-9]\d{9}\b")


def scrub_pii(text: str) -> str:
    if not text:
        return ""
    s = EMAIL_RE.sub("[REDACTED_EMAIL]", text)
    s = AADHAAR_RE.sub("[REDACTED_ID]", s)
    s = PHONE_RE.sub("[REDACTED_PHONE]", s)
    return s.strip()


def normalize_text_group(text: str) -> str:
    cleaned = re.sub(r"\s+", " ", (text or "").strip().lower())
    return hashlib.sha256(cleaned.encode("utf-8")).hexdigest()[:16]


def load_category_master(csv_path: Path) -> Dict[str, Dict[str, str]]:
    out: Dict[str, Dict[str, str]] = {}
    with csv_path.open("r", encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            cid = row["category_id"].strip()
            out[cid] = {
                "category_id": cid,
                "category": row["category"].strip(),
                "subcategory": row["subcategory"].strip(),
                "sensitive": row["sensitive"].strip().lower() == "true",
                "sla_days": int(row["sla_days"]),
                "department_id": row["responsible_department_id"].strip(),
            }
    return out


def load_historical_rows(csv_path: Path) -> Tuple[List[Dict[str, str]], Dict[str, int]]:
    rows: List[Dict[str, str]] = []
    stats = {
        "total": 0,
        "synthetic_demo": 0,
        "ai_auto_closed": 0,
        "missing_resolution_date": 0,
        "unique_text_groups": 0,
    }
    groups = set()
    with csv_path.open("r", encoding="utf-8-sig") as f:
        for raw in csv.DictReader(f):
            stats["total"] += 1
            origin = (raw.get("data_origin") or "").strip()
            if origin == "SYNTHETIC_DEMO":
                stats["synthetic_demo"] += 1
            ai_closed = (raw.get("ai_auto_closed") or "").strip().lower() == "true"
            if ai_closed:
                stats["ai_auto_closed"] += 1
            if not (raw.get("resolution_date") or "").strip():
                stats["missing_resolution_date"] += 1

            scrubbed_text = scrub_pii(raw.get("complaint_text") or "")
            group_id = normalize_text_group(scrubbed_text)
            groups.add(group_id)

            row = dict(raw)
            row["complaint_text_clean"] = scrubbed_text
            row["text_group"] = group_id
            row["is_ai_auto_closed"] = ai_closed
            rows.append(row)

    stats["unique_text_groups"] = len(groups)
    return rows, stats
