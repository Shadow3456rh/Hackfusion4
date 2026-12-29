"""Singleton model registry loading ONLY non-pickle artifacts (JSON + NPZ allow_pickle=False)."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, Dict, List

from .category_model import CategoryClassifier
from .sla_model import SlaRiskModel


class ModelRegistry:
    """Loads verified ML artifacts once at startup inside the dedicated PyO3 actor thread."""

    def __init__(self, models_dir: str) -> None:
        self.models_dir = Path(models_dir).resolve()
        manifest_path = self.models_dir / "manifest.json"
        if not manifest_path.is_file():
            raise FileNotFoundError(f"Model manifest not found: {manifest_path}")

        with manifest_path.open("r", encoding="utf-8") as f:
            self.manifest: Dict[str, Any] = json.load(f)

        schema_version = self.manifest.get("schema_version")
        if schema_version != 1:
            raise ValueError(f"Unsupported manifest schema_version: {schema_version}")

        self.category_model = CategoryClassifier.from_files(
            meta_path=self._safe_path("category_tfidf_logreg_v1.json"),
            weights_path=self._safe_path("category_weights_v1.npz"),
        )
        self.sla_model = SlaRiskModel.from_files(
            meta_path=self._safe_path("sla_meta_v1.json"),
            weights_path=self._safe_path("sla_weights_v1.npz"),
        )

    def _safe_path(self, filename: str) -> Path:
        if "/" in filename or "\\" in filename or ".." in filename:
            raise ValueError(f"Invalid artifact filename: {filename}")
        resolved = (self.models_dir / filename).resolve()
        if resolved.parent != self.models_dir or not resolved.is_file():
            raise FileNotFoundError(f"Artifact missing or outside models_dir: {filename}")
        return resolved

    def metadata(self) -> Dict[str, Any]:
        return {
            "categoryModelVersion": self.category_model.model_version,
            "slaModelVersion": self.sla_model.model_version,
            "dataOrigin": self.manifest.get("data_origin", "UNKNOWN"),
            "approvedForLiveRouting": bool(self.manifest.get("approved_for_live_routing", False)),
            "recommendedMode": self.manifest.get("recommended_mode", "shadow"),
        }

    def predict_category(self, text: str) -> Dict[str, Any]:
        return self.category_model.predict(text)

    def predict_sla_batch(self, feature_matrix: Any) -> List[float]:
        return self.sla_model.predict_batch(feature_matrix)
