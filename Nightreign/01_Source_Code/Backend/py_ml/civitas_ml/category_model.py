"""Pure NumPy TF-IDF + Calibrated Multinomial Logistic Regression (zero pickle, zero sklearn runtime)."""

from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any, Dict, List, Tuple

import numpy as np

_WORD_RE = re.compile(r"(?u)\b\w\w+\b")


def _extract_word_ngrams(text: str, ngram_max: int) -> List[str]:
    tokens = _WORD_RE.findall(text.lower())
    out = list(tokens)
    for n in range(2, ngram_max + 1):
        for i in range(len(tokens) - n + 1):
            out.append(" ".join(tokens[i : i + n]))
    return out


def _extract_char_wb_ngrams(text: str, min_n: int, max_n: int) -> List[str]:
    out: List[str] = []
    for word in text.lower().split():
        padded = f" {word} "
        plen = len(padded)
        for n in range(min_n, max_n + 1):
            if plen >= n:
                for i in range(plen - n + 1):
                    out.append(padded[i : i + n])
    return out


def _softmax(logits: np.ndarray) -> np.ndarray:
    shifted = logits - np.max(logits)
    exp = np.exp(shifted)
    return exp / np.sum(exp)


class CategoryClassifier:
    """Loads calibrated word+char TF-IDF linear classifier from JSON + NPZ (allow_pickle=False)."""

    def __init__(
        self,
        model_version: str,
        classes: List[str],
        word_vocab: Dict[str, int],
        char_vocab: Dict[str, int],
        word_idf: np.ndarray,
        char_idf: np.ndarray,
        coef: np.ndarray,
        intercept: np.ndarray,
        temperature: float,
        ood_vocab_threshold: float,
        ood_prob_threshold: float,
        word_ngram_max: int = 2,
        char_ngram_min: int = 3,
        char_ngram_max: int = 5,
    ) -> None:
        self.model_version = model_version
        self.classes = classes
        self.word_vocab = word_vocab
        self.char_vocab = char_vocab
        self.word_idf = word_idf.astype(np.float64, copy=False)
        self.char_idf = char_idf.astype(np.float64, copy=False)
        self.coef = coef.astype(np.float64, copy=False)
        self.intercept = intercept.astype(np.float64, copy=False)
        self.temperature = max(0.05, float(temperature))
        self.ood_vocab_threshold = float(ood_vocab_threshold)
        self.ood_prob_threshold = float(ood_prob_threshold)
        self.word_ngram_max = int(word_ngram_max)
        self.char_ngram_min = int(char_ngram_min)
        self.char_ngram_max = int(char_ngram_max)

    @classmethod
    def from_files(cls, meta_path: Path, weights_path: Path) -> "CategoryClassifier":
        with meta_path.open("r", encoding="utf-8") as f:
            meta = json.load(f)

        with np.load(weights_path, allow_pickle=False) as data:
            word_idf = data["word_idf"]
            char_idf = data["char_idf"]
            coef = data["coef"]
            intercept = data["intercept"]

        return cls(
            model_version=meta["model_version"],
            classes=meta["classes"],
            word_vocab=meta["word_vocab"],
            char_vocab=meta["char_vocab"],
            word_idf=word_idf,
            char_idf=char_idf,
            coef=coef,
            intercept=intercept,
            temperature=meta.get("temperature", 1.0),
            ood_vocab_threshold=meta.get("ood_vocab_threshold", 0.15),
            ood_prob_threshold=meta.get("ood_prob_threshold", 0.20),
            word_ngram_max=meta.get("word_ngram_max", 2),
            char_ngram_min=meta.get("char_ngram_min", 3),
            char_ngram_max=meta.get("char_ngram_max", 5),
        )

    def _vectorize(self, text: str) -> Tuple[np.ndarray, float]:
        w_dim = len(self.word_idf)
        c_dim = len(self.char_idf)
        w_vec = np.zeros(w_dim, dtype=np.float64)
        c_vec = np.zeros(c_dim, dtype=np.float64)

        word_grams = _extract_word_ngrams(text, self.word_ngram_max)
        unigrams = _WORD_RE.findall(text.lower())
        known_unigrams = sum(1 for tok in unigrams if tok in self.word_vocab)
        vocab_coverage = (known_unigrams / len(unigrams)) if unigrams else 0.0

        for g in word_grams:
            idx = self.word_vocab.get(g)
            if idx is not None and 0 <= idx < w_dim:
                w_vec[idx] += 1.0
        # sublinear_tf + idf + L2 norm (matching scikit-learn TfidfVectorizer(sublinear_tf=True))
        nz_w = w_vec > 0
        if np.any(nz_w):
            w_vec[nz_w] = (1.0 + np.log(w_vec[nz_w])) * self.word_idf[nz_w]
            w_norm = float(np.linalg.norm(w_vec))
            if w_norm > 0.0:
                w_vec /= w_norm

        char_grams = _extract_char_wb_ngrams(text, self.char_ngram_min, self.char_ngram_max)
        for g in char_grams:
            idx = self.char_vocab.get(g)
            if idx is not None and 0 <= idx < c_dim:
                c_vec[idx] += 1.0
        nz_c = c_vec > 0
        if np.any(nz_c):
            c_vec[nz_c] = (1.0 + np.log(c_vec[nz_c])) * self.char_idf[nz_c]
            c_norm = float(np.linalg.norm(c_vec))
            if c_norm > 0.0:
                c_vec /= c_norm

        return np.concatenate([w_vec, c_vec]), vocab_coverage

    def predict(self, text: str) -> Dict[str, Any]:
        cleaned = (text or "").strip()
        if not cleaned:
            return {
                "categoryId": self.classes[0],
                "confidence": 0.0,
                "top3": [],
                "vocabCoverage": 0.0,
                "oodScore": 1.0,
                "oodFlag": True,
                "modelVersion": self.model_version,
            }

        x, vocab_coverage = self._vectorize(cleaned)
        logits = self.coef @ x + self.intercept
        calibrated_logits = logits / self.temperature
        probs = _softmax(calibrated_logits)

        order = np.argsort(probs)[::-1]
        top_idx = int(order[0])
        top_prob = float(probs[top_idx])

        n_classes = len(self.classes)
        max_entropy = math.log(n_classes) if n_classes > 1 else 1.0
        entropy = -float(np.sum(probs * np.log(np.clip(probs, 1e-12, 1.0))))
        norm_entropy = min(1.0, max(0.0, entropy / max_entropy))

        ood_score = round(min(1.0, max(0.0, 0.5 * (1.0 - vocab_coverage) + 0.5 * norm_entropy)), 4)
        ood_flag = (vocab_coverage < self.ood_vocab_threshold) or (top_prob < self.ood_prob_threshold)

        top3 = [
            {
                "categoryId": self.classes[int(i)],
                "probability": round(min(1.0, max(0.0, float(probs[int(i)]))), 4),
            }
            for i in order[:3]
        ]

        return {
            "categoryId": self.classes[top_idx],
            "confidence": round(min(1.0, max(0.0, top_prob)), 4),
            "top3": top3,
            "vocabCoverage": round(min(1.0, max(0.0, vocab_coverage)), 4),
            "oodScore": ood_score,
            "oodFlag": bool(ood_flag),
            "modelVersion": self.model_version,
        }
