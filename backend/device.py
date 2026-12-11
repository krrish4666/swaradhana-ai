"""Device detection and runtime execution provider helpers."""

from __future__ import annotations

import os


def resolve_device(override: str | None = None) -> str:
    """Resolve compute device ('cpu' or 'cuda') from override, DEVICE env var, or auto-detect."""
    raw = override if override is not None else os.environ.get("DEVICE", "auto")
    choice = raw.strip().lower() if raw else "auto"

    if choice in ("", "auto"):
        import torch

        return "cuda" if torch.cuda.is_available() else "cpu"
    if choice == "cpu":
        return "cpu"
    if choice in ("cuda", "gpu"):
        import torch

        if not torch.cuda.is_available():
            raise RuntimeError("DEVICE='cuda' was requested, but CUDA is not available.")
        return "cuda"
    raise ValueError(f"Unsupported DEVICE value: {raw!r}. Expected 'auto', 'cpu', or 'cuda'.")


def onnx_providers(device: str) -> list[str]:
    """Return ONNX Runtime execution providers matching the resolved device."""
    import onnxruntime as ort

    available = ort.get_available_providers()
    if device == "cuda" and "CUDAExecutionProvider" in available:
        return ["CUDAExecutionProvider", "CPUExecutionProvider"]
    return ["CPUExecutionProvider"]
