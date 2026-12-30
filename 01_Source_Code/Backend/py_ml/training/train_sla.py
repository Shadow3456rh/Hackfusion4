"""Offline temporal-split comparison & safe export for SLA Breach Risk Prediction."""

from __future__ import annotations

import hashlib
import json
import math
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss, roc_auc_score
from sklearn.preprocessing import StandardScaler

from prepare_dataset import load_historical_rows

FEATURE_NAMES = [
    "elapsed_ratio",
    "p90_ratio",
    "backlog_norm",
    "reopen_score",
    "sla_days",
    "is_sensitive",
    "is_high_or_critical",
    "cat_breach_rate",
]

PRIORITY_MAP = {"LOW": 0.0, "MEDIUM": 0.33, "HIGH": 0.67, "CRITICAL": 1.0}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def compute_ece(probs: np.ndarray, y_true: np.ndarray, n_bins: int = 10) -> float:
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    for lo, hi in zip(bins[:-1], bins[1:]):
        mask = (probs > lo) & (probs <= hi)
        if np.any(mask):
            ece += (np.sum(mask) / len(y_true)) * abs(
                float(y_true[mask].mean()) - float(probs[mask].mean())
            )
    return round(float(ece), 4)


def sigmoid(z: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-np.clip(z, -35.0, 35.0)))


def fit_platt(raw_logits: np.ndarray, y_cal: np.ndarray) -> Tuple[float, float]:
    cal = LogisticRegression(C=1.0, max_iter=1000)
    cal.fit(raw_logits.reshape(-1, 1), y_cal)
    return round(float(cal.coef_[0][0]), 6), round(float(cal.intercept_[0]), 6)


def heuristic_baseline_scores(X: np.ndarray) -> np.ndarray:
    """Reproduces src/lib/sla/predictor.ts deterministic weights for apples-to-apples comparison."""
    elapsed = np.power(np.clip(X[:, 0], 0.0, 1.0), 0.9)
    hist = np.clip((X[:, 1] - 0.5) / 1.25, 0.0, 1.0)
    backlog = np.clip(X[:, 2], 0.0, 1.0)
    reopen = np.clip(X[:, 3], 0.0, 1.0)
    return np.clip(0.45 * elapsed + 0.30 * hist + 0.15 * backlog + 0.10 * reopen, 0.0, 1.0)


def train_and_export(repo_root: Path, models_dir: Path) -> Dict[str, object]:
    rows, _ = load_historical_rows(repo_root / "mock_grievance_history-DQoWAPK0.csv")

    # Exclude ai_auto_closed=True and unresolved rows from ground truth
    resolved: List[Dict[str, object]] = []
    for r in rows:
        sub_raw = (r.get("submission_date") or "").strip()
        res_raw = (r.get("resolution_date") or "").strip()
        if not sub_raw or not res_raw or r["is_ai_auto_closed"]:
            continue
        d0 = datetime.fromisoformat(sub_raw[:10])
        d1 = datetime.fromisoformat(res_raw[:10])
        days = max(0.0, (d1 - d0).days)
        sla_days = max(1.0, float(r.get("sla_days") or 7))
        resolved.append(
            {
                "submission_date": d0,
                "duration_days": days,
                "sla_days": sla_days,
                "breached": 1 if days > sla_days else 0,
                "category_id": r["category_id"].strip(),
                "department_id": r["department_id"].strip(),
                "sensitive": 1.0 if r["sensitive"].strip().lower() == "true" else 0.0,
                "priority_val": PRIORITY_MAP.get(r["priority"].strip().upper(), 0.33),
            }
        )

    # Strict temporal ordering (NO random shuffling — prevents future backlog leakage!)
    resolved.sort(key=lambda x: x["submission_date"])
    n = len(resolved)
    tr_end = int(n * 0.70)
    cal_end = int(n * 0.85)

    # Compute category historical stats strictly from train split (leakage-free!)
    cat_durations: Dict[str, List[float]] = {}
    cat_breaches: Dict[str, List[int]] = {}
    for row in resolved[:tr_end]:
        cid = str(row["category_id"])
        cat_durations.setdefault(cid, []).append(float(row["duration_days"]))
        cat_breaches.setdefault(cid, []).append(int(row["breached"]))

    # Simulate realistic pre-deadline observation snapshots (at 25%, 50%, 75% of SLA window)
    def build_matrix(slice_rows: List[Dict[str, object]], dept_backlog_base: Dict[str, float]):
        xs, ys = [], []
        for idx, row in enumerate(slice_rows):
            cid = str(row["category_id"])
            sla_days = float(row["sla_days"])
            durs = cat_durations.get(cid, [])
            p90 = float(np.percentile(durs, 90)) if durs else sla_days * 0.7
            breach_rate = float(np.mean(cat_breaches.get(cid, [0.5])))
            backlog = dept_backlog_base.get(str(row["department_id"]), 5.0)
            for elapsed_ratio in (0.25, 0.50, 0.75):
                xs.append(
                    [
                        elapsed_ratio,
                        p90 / sla_days,
                        min(1.0, backlog / 20.0),
                        0.0,  # dispute/reopen not present in historical CSV
                        sla_days,
                        float(row["sensitive"]),
                        1.0 if float(row["priority_val"]) >= 0.67 else 0.0,
                        breach_rate,
                    ]
                )
                ys.append(int(row["breached"]))
        return np.array(xs, dtype=np.float64), np.array(ys, dtype=np.int64)

    # Estimate dept open load from train rows
    dept_counts: Dict[str, float] = {}
    for r in resolved[:tr_end]:
        d = str(r["department_id"])
        dept_counts[d] = dept_counts.get(d, 0.0) + 1.0
    max_dc = max(dept_counts.values()) if dept_counts else 1.0
    dept_backlog_norm = {d: (c / max_dc) * 14.0 for d, c in dept_counts.items()}

    x_tr, y_tr = build_matrix(resolved[:tr_end], dept_backlog_norm)
    x_cal, y_cal = build_matrix(resolved[tr_end:cal_end], dept_backlog_norm)
    x_te, y_te = build_matrix(resolved[cal_end:], dept_backlog_norm)

    # 1. Existing deterministic heuristic baseline
    heur_probs = heuristic_baseline_scores(x_te)

    # 2. Candidate A: Standardized L2 Logistic Regression + Platt calibration
    scaler = StandardScaler()
    x_tr_s = scaler.fit_transform(x_tr)
    x_cal_s = scaler.transform(x_cal)
    x_te_s = scaler.transform(x_te)

    lr = LogisticRegression(C=0.5, max_iter=1000)
    lr.fit(x_tr_s, y_tr)
    cal_logits = lr.decision_function(x_cal_s)
    platt_a, platt_b = fit_platt(cal_logits, y_cal)
    lr_probs = sigmoid(platt_a * lr.decision_function(x_te_s) + platt_b)

    # 3. Candidate B: HistGradientBoostingClassifier (offline benchmark comparison)
    hgb = HistGradientBoostingClassifier(max_depth=3, max_iter=80, learning_rate=0.05, random_state=42)
    hgb.fit(x_tr, y_tr)
    hgb_probs = hgb.predict_proba(x_te)[:, 1]

    def metrics(probs: np.ndarray) -> Dict[str, float]:
        return {
            "pr_auc": round(float(average_precision_score(y_te, probs)), 4),
            "roc_auc": round(float(roc_auc_score(y_te, probs)), 4),
            "brier_score": round(float(brier_score_loss(y_te, probs)), 4),
            "ece": compute_ece(probs, y_te),
        }

    comparison = {
        "heuristic_baseline": metrics(heur_probs),
        "logreg_platt_calibrated": metrics(lr_probs),
        "hist_gradient_boosting": metrics(hgb_probs),
    }

    models_dir.mkdir(parents=True, exist_ok=True)
    meta_path = models_dir / "sla_meta_v1.json"
    weights_path = models_dir / "sla_weights_v1.npz"

    meta = {
        "model_version": "sla-logreg-platt-v1.0.0",
        "data_origin": "SYNTHETIC_DEMO_BASELINE",
        "feature_names": FEATURE_NAMES,
        "platt_a": platt_a,
        "platt_b": platt_b,
        "split_counts": {
            "resolved_non_ai_rows": n,
            "train_rows": tr_end,
            "cal_rows": cal_end - tr_end,
            "test_rows": n - cal_end,
        },
        "category_breach_rates": {
            k: round(float(np.mean(v)), 4) for k, v in cat_breaches.items()
        },
        "temporal_comparison": comparison,
        "note": "Trained on synthetic non-AI resolved rows with strict temporal split. Shadow mode ONLY until real municipal resolution logs are collected.",
    }
    with meta_path.open("w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)

    np.savez_compressed(
        weights_path,
        scaler_mean=scaler.mean_.astype(np.float32),
        scaler_scale=scaler.scale_.astype(np.float32),
        coef=lr.coef_[0].astype(np.float32),
        intercept=lr.intercept_.astype(np.float32),
    )

    return {
        "meta_file": meta_path.name,
        "meta_sha256": sha256_file(meta_path),
        "weights_file": weights_path.name,
        "weights_sha256": sha256_file(weights_path),
        "model_version": meta["model_version"],
        "temporal_comparison": comparison,
        "split_counts": meta["split_counts"],
    }


if __name__ == "__main__":
    from typing import Tuple

    root = Path(__file__).resolve().parents[4]
    out_dir = Path(__file__).resolve().parents[2] / "models"
    result = train_and_export(root, out_dir)
    print(json.dumps(result, indent=2))
