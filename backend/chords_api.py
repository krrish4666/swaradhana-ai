"""Independent FastAPI router for the Chord Finder service (/api/chords/*)."""

from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import uuid
from pathlib import Path
from typing import Any, Callable

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile

from .chords_service import analyze_chords_file
from .http_utils import range_audio_response, safe_rmtree

ALLOWED_CHORD_AUDIO_EXTENSIONS = {
    ".mp3",
    ".wav",
    ".flac",
    ".m4a",
    ".ogg",
    ".opus",
    ".aac",
    ".wma",
    ".webm",
    ".mp4",
}
MAX_CHORD_UPLOAD_BYTES = 30 * 1024 * 1024
CHORD_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")


def _validate_chord_id(chord_id: str) -> str:
    if not CHORD_ID_RE.match(chord_id):
        raise HTTPException(status_code=400, detail="Invalid chord job id.")
    return chord_id


def create_chords_router(
    chords_dir: Path | None = None,
    analyzer: Callable[..., dict[str, Any]] | None = None,
) -> APIRouter:
    """Create an isolated APIRouter for standalone Chord Finder endpoints."""
    resolved_dir = (
        Path(chords_dir).resolve()
        if chords_dir is not None
        else Path(os.environ.get("SARGAM_CHORDS_DIR", Path.cwd() / "chords_jobs")).resolve()
    )
    resolved_dir.mkdir(parents=True, exist_ok=True)
    run_analysis = analyzer or analyze_chords_file
    semaphore = asyncio.Semaphore(2)

    router = APIRouter(prefix="/api/chords", tags=["chords"])

    @router.get("")
    def list_chord_analyses():
        items: list[dict[str, Any]] = []
        for entry in sorted(resolved_dir.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
            if not entry.is_dir():
                continue
            chords_json = entry / "chords.json"
            if not chords_json.exists():
                continue
            try:
                data = json.loads(chords_json.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                continue
            chords_list = data.get("chords") or []
            items.append(
                {
                    "id": data.get("id", entry.name),
                    "title": data.get("title", entry.name),
                    "duration": data.get("duration", 0),
                    "chord_count": len(chords_list),
                    "processing_time_ms": data.get("processing_time_ms", 0),
                }
            )
        return {"analyses": items}

    @router.post("/analyze")
    async def analyze_chords(
        audio: UploadFile = File(...),
        title: str | None = Form(None),
    ):
        orig_name = audio.filename or "upload.wav"
        ext = Path(orig_name).suffix.lower() or ".wav"
        if ext not in ALLOWED_CHORD_AUDIO_EXTENSIONS:
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported audio format {ext!r}. Upload MP3, WAV, M4A, FLAC, OGG, or WebM.",
            )

        content = await audio.read(MAX_CHORD_UPLOAD_BYTES + 1)
        if not content:
            raise HTTPException(status_code=400, detail="Uploaded audio file is empty.")
        if len(content) > MAX_CHORD_UPLOAD_BYTES:
            raise HTTPException(status_code=400, detail="File too large. Maximum size is 30 MB.")

        chord_id = uuid.uuid4().hex[:8]
        job_dir = resolved_dir / chord_id
        job_dir.mkdir(parents=True, exist_ok=True)
        upload_path = job_dir / f"upload{ext}"
        upload_path.write_bytes(content)

        resolved_title = (title or "").strip() or Path(orig_name).stem
        try:
            async with semaphore:
                result = await asyncio.to_thread(
                    run_analysis,
                    audio_path=upload_path,
                    output_dir=job_dir,
                    title=resolved_title,
                    chord_id=chord_id,
                )
            return result
        except ValueError as exc:
            shutil.rmtree(job_dir, ignore_errors=True)
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except RuntimeError as exc:
            shutil.rmtree(job_dir, ignore_errors=True)
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.get("/{chord_id}")
    def get_chord_analysis(chord_id: str):
        safe_id = _validate_chord_id(chord_id)
        chords_json = resolved_dir / safe_id / "chords.json"
        if not chords_json.exists():
            raise HTTPException(status_code=404, detail=f"Chord analysis {safe_id!r} not found.")
        return json.loads(chords_json.read_text(encoding="utf-8"))

    @router.get("/{chord_id}/audio")
    def get_chord_audio(chord_id: str, request: Request):
        safe_id = _validate_chord_id(chord_id)
        audio_file = resolved_dir / safe_id / "original.wav"
        if not audio_file.exists():
            raise HTTPException(status_code=404, detail=f"Audio not found for chord analysis {safe_id!r}.")
        return range_audio_response(audio_file, request.headers.get("range"))

    @router.delete("/{chord_id}")
    def delete_chord_analysis(chord_id: str):
        safe_id = _validate_chord_id(chord_id)
        job_dir = (resolved_dir / safe_id).resolve()
        if job_dir.parent != resolved_dir or not job_dir.is_dir():
            raise HTTPException(status_code=404, detail=f"Chord analysis {safe_id!r} not found.")
        safe_rmtree(job_dir)
        return {"deleted": safe_id}

    return router
