"""Pure NumPy calibrated SLA breach probability predictor (zero pickle, zero sklearn runtime)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, List

import numpy as np


def _sigmoid(z: np.ndarray) -> np.ndarray:
    clipped = np.clip(z, -35.0, 35.0)
    return 1.0 / (1.0 + np.exp(-clipped))


class SlaRiskModel:
    """Loads standardized L2 logistic SLA breach model + Platt calibration from JSON + NPZ."""

    def __init__(
        self,
        model_version: str,
        feature_names: List[str],
        scaler_mean: np.ndarray,
        scaler_scale: np.ndarray,
        coef: np.ndarray,
        intercept: float,
        platt_a: float,
        platt_b: float,
    ) -> None:
        self.model_version = model_version
        self.feature_names = feature_names
        self.scaler_mean = scaler_mean.astype(np.float64, copy=False)
        safe_scale = np.where(np.abs(scaler_scale) < 1e-9, 1.0, scaler_scale)
        self.scaler_scale = safe_scale.astype(np.float64, copy=False)
        self.coef = coef.astype(np.float64, copy=False)
        self.intercept = float(intercept)
        self.platt_a = float(platt_a)
        self.platt_b = float(platt_b)

    @classmethod
    def from_files(cls, meta_path: Path, weights_path: Path) -> "SlaRiskModel":
        with meta_path.open("r", encoding="utf-8") as f:
            meta = json.load(f)

        with np.load(weights_path, allow_pickle=False) as data:
            scaler_mean = data["scaler_mean"]
            scaler_scale = data["scaler_scale"]
            coef = data["coef"]
            intercept = float(data["intercept"][0])

        return cls(
            model_version=meta["model_version"],
            feature_names=meta["feature_names"],
            scaler_mean=scaler_mean,
            scaler_scale=scaler_scale,
            coef=coef,
            intercept=intercept,
            platt_a=float(meta.get("platt_a", 1.0)),
            platt_b=float(meta.get("platt_b", 0.0)),
        )

    def predict_batch(self, feature_matrix: Any) -> List[float]:
        x = np.asarray(feature_matrix, dtype=np.float64)
        if x.ndim == 1:
            x = x.reshape(1, -1)
        if x.shape[0] == 0:
            return []
        expected_cols = len(self.feature_names)
        if x.shape[1] != expected_cols:
            raise ValueError(
                f"Expected {expected_cols} SLA features, got {x.shape[1]}"
            )
        if not np.all(np.isfinite(x)):
            raise ValueError("SLA feature matrix contains NaN or Inf")

        scaled = (x - self.scaler_mean) / self.scaler_scale
        raw_logits = scaled @ self.coef + self.intercept
        calibrated_probs = _sigmoid(self.platt_a * raw_logits + self.platt_b)
        return [round(float(np.clip(p, 0.0, 1.0)), 4) for p in calibrated_probs]
