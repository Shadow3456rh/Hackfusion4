"""Safe, pickle-free ML inference package embedded in civitas-rust-core via PyO3."""

from .registry import ModelRegistry

__all__ = ["ModelRegistry"]
