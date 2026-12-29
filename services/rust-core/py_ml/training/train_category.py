"""Offline multi-algorithm comparison & safe artifact export for Grievance Category Classification."""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
from sklearn.calibration import CalibratedClassifierCV
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score
from sklearn.model_selection import GroupKFold
from sklearn.svm import LinearSVC

from prepare_dataset import load_category_master, load_historical_rows


def compute_ece(probs: np.ndarray, y_true: np.ndarray, n_bins: int = 10) -> float:
    confidences = probs.max(axis=1)
    predictions = probs.argmax(axis=1)
    accuracies = (predictions == y_true).astype(np.float64)
    ece = 0.0
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    for lo, hi in zip(bins[:-1], bins[1:]):
        mask = (confidences > lo) & (confidences <= hi)
        if np.any(mask):
            ece += (np.sum(mask) / len(y_true)) * abs(
                float(accuracies[mask].mean()) - float(confidences[mask].mean())
            )
    return round(float(ece), 4)


def top_k_accuracy(probs: np.ndarray, y_true: np.ndarray, k: int = 3) -> float:
    topk = np.argsort(probs, axis=1)[:, -k:]
    hits = sum(1 for i, y in enumerate(y_true) if y in topk[i])
    return round(hits / max(1, len(y_true)), 4)


def fit_temperature(logits: np.ndarray, y_true: np.ndarray) -> float:
    best_t = 1.0
    best_nll = float("inf")
    for t in np.linspace(0.25, 2.5, 46):
        scaled = logits / t
        scaled -= scaled.max(axis=1, keepdims=True)
        exp = np.exp(scaled)
        probs = exp / exp.sum(axis=1, keepdims=True)
        nll = -float(np.mean(np.log(np.clip(probs[np.arange(len(y_true)), y_true], 1e-12, 1.0))))
        if nll < best_nll:
            best_nll = nll
            best_t = float(t)
    return round(best_t, 4)


def softmax_rows(logits: np.ndarray) -> np.ndarray:
    shifted = logits - logits.max(axis=1, keepdims=True)
    exp = np.exp(shifted)
    return exp / exp.sum(axis=1, keepdims=True)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def build_features(
    train_texts: List[str], test_texts: List[str]
) -> Tuple[TfidfVectorizer, TfidfVectorizer, np.ndarray, np.ndarray]:
    from scipy.sparse import hstack

    word_vec = TfidfVectorizer(
        ngram_range=(1, 2),
        sublinear_tf=True,
        min_df=1,
        max_features=4000,
    )
    char_vec = TfidfVectorizer(
        analyzer="char_wb",
        ngram_range=(3, 5),
        sublinear_tf=True,
        min_df=2,
        max_features=6000,
    )
    xw_tr = word_vec.fit_transform(train_texts)
    xc_tr = char_vec.fit_transform(train_texts)
    xw_te = word_vec.transform(test_texts)
    xc_te = char_vec.transform(test_texts)
    return word_vec, char_vec, hstack([xw_tr, xc_tr]).tocsr(), hstack([xw_te, xc_te]).tocsr()


def train_and_export(repo_root: Path, models_dir: Path) -> Dict[str, object]:
    cat_master = load_category_master(repo_root / "grievance_category_master-BBrN-qEO.csv")
    rows, data_stats = load_historical_rows(repo_root / "mock_grievance_history-DQoWAPK0.csv")

    texts = [r["complaint_text_clean"] for r in rows]
    labels_str = [r["category_id"].strip() for r in rows]
    groups = np.array([r["text_group"] for r in rows])

    classes = sorted(set(labels_str))
    cls_to_idx = {c: i for i, c in enumerate(classes)}
    y = np.array([cls_to_idx[c] for c in labels_str], dtype=np.int64)
    sensitive_mask = np.array([cat_master[c]["sensitive"] for c in labels_str], dtype=bool)

    gkf = GroupKFold(n_splits=5)
    oof_lr_logits = np.zeros((len(rows), len(classes)), dtype=np.float64)
    oof_svm_probs = np.zeros((len(rows), len(classes)), dtype=np.float64)

    for tr_idx, va_idx in gkf.split(texts, y, groups):
        tr_texts = [texts[i] for i in tr_idx]
        va_texts = [texts[i] for i in va_idx]
        _, _, x_tr, x_va = build_features(tr_texts, va_texts)
        y_tr = y[tr_idx]

        # Candidate A: Regularized Multinomial Logistic Regression
        lr = LogisticRegression(C=4.0, max_iter=1000, class_weight="balanced")
        lr.fit(x_tr, y_tr)
        lr_raw = lr.decision_function(x_va)
        for j, cls_id in enumerate(lr.classes_):
            oof_lr_logits[va_idx, cls_id] = lr_raw[:, j]

        # Candidate B: Calibrated LinearSVC (sigmoid) — guard against tiny classes like C014 (7 rows total)
        min_cls_count = int(np.bincount(y_tr)[np.bincount(y_tr) > 0].min())
        cal_cv = max(2, min(3, min_cls_count))
        svm = CalibratedClassifierCV(
            LinearSVC(C=1.0, class_weight="balanced", random_state=42),
            method="sigmoid",
            cv=cal_cv,
        )
        svm.fit(x_tr, y_tr)
        for j, cls_id in enumerate(svm.classes_):
            oof_svm_probs[va_idx, cls_id] = svm.predict_proba(x_va)[:, j]

    # Temperature calibration on OOF logits (for pure numpy export)
    temperature = fit_temperature(oof_lr_logits, y)
    oof_lr_probs = softmax_rows(oof_lr_logits / temperature)

    def summarize(probs: np.ndarray) -> Dict[str, float]:
        preds = probs.argmax(axis=1)
        sens_acc = float((preds[sensitive_mask] == y[sensitive_mask]).mean())
        return {
            "accuracy": round(float(accuracy_score(y, preds)), 4),
            "macro_f1": round(float(f1_score(y, preds, average="macro")), 4),
            "weighted_f1": round(float(f1_score(y, preds, average="weighted")), 4),
            "top3_accuracy": top_k_accuracy(probs, y, 3),
            "ece": compute_ece(probs, y),
            "sensitive_recall": round(sens_acc, 4),
        }

    lr_metrics = summarize(oof_lr_probs)
    svm_metrics = summarize(oof_svm_probs)

    # Fit final portable Logistic Regression (pickle-free JSON + NPZ) on full synthetic baseline
    from scipy.sparse import hstack

    word_vec = TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True, min_df=1, max_features=4000)
    char_vec = TfidfVectorizer(
        analyzer="char_wb", ngram_range=(3, 5), sublinear_tf=True, min_df=2, max_features=6000
    )
    xw = word_vec.fit_transform(texts)
    xc = char_vec.fit_transform(texts)
    x_full = hstack([xw, xc]).tocsr()

    final_lr = LogisticRegression(C=4.0, max_iter=1000, class_weight="balanced")
    final_lr.fit(x_full, y)

    models_dir.mkdir(parents=True, exist_ok=True)
    meta_path = models_dir / "category_tfidf_logreg_v1.json"
    weights_path = models_dir / "category_weights_v1.npz"

    meta = {
        "model_version": "category-tfidf-logreg-v1.0.0",
        "data_origin": "SYNTHETIC_DEMO_BASELINE",
        "classes": classes,
        "word_vocab": {k: int(v) for k, v in word_vec.vocabulary_.items()},
        "char_vocab": {k: int(v) for k, v in char_vec.vocabulary_.items()},
        "word_ngram_max": 2,
        "char_ngram_min": 3,
        "char_ngram_max": 5,
        "temperature": temperature,
        "ood_vocab_threshold": 0.15,
        "ood_prob_threshold": 0.20,
        "data_stats": data_stats,
        "cv_comparison": {
            "tfidf_logreg_calibrated": lr_metrics,
            "tfidf_linearsvc_calibrated": svm_metrics,
        },
        "note": "Synthetic English-only baseline (800 rows, 0 Indic rows). Shadow mode ONLY until officer-verified multilingual labels are collected.",
    }
    with meta_path.open("w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)

    np.savez_compressed(
        weights_path,
        word_idf=word_vec.idf_.astype(np.float32),
        char_idf=char_vec.idf_.astype(np.float32),
        coef=final_lr.coef_.astype(np.float32),
        intercept=final_lr.intercept_.astype(np.float32),
    )

    return {
        "meta_file": meta_path.name,
        "meta_sha256": sha256_file(meta_path),
        "weights_file": weights_path.name,
        "weights_sha256": sha256_file(weights_path),
        "model_version": meta["model_version"],
        "cv_comparison": meta["cv_comparison"],
        "temperature": temperature,
    }


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[4]
    out_dir = Path(__file__).resolve().parents[2] / "models"
    result = train_and_export(root, out_dir)
    print(json.dumps(result, indent=2))
