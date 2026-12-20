"""Shared HTTP and atomic JSON helpers for FastAPI routers."""

from __future__ import annotations

import json
import re
import shutil
import time
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from fastapi.responses import StreamingResponse

RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")


def atomic_write_json(path: Path, data: Any) -> None:
    """Atomically write JSON via a sibling temporary file."""
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def safe_rmtree(path: Path, retries: int = 15, delay_s: float = 0.05) -> None:
    """Remove a directory tree, retrying brief Windows locks from closing audio streams."""
    last_exc: PermissionError | None = None
    for attempt in range(retries):
        try:
            shutil.rmtree(path)
            return
        except PermissionError as exc:
            last_exc = exc
            if attempt + 1 < retries:
                time.sleep(delay_s)
    raise HTTPException(
        status_code=409,
        detail="Audio file is currently in use. Pause playback and try deleting again.",
    ) from last_exc


def _iter_file_range(path: Path, start: int, end: int, chunk_size: int = 262144):
    offset = start
    remaining = end - start + 1
    while remaining > 0:
        to_read = min(chunk_size, remaining)
        try:
            with open(path, "rb") as fh:
                fh.seek(offset)
                chunk = fh.read(to_read)
        except FileNotFoundError:
            break
        if not chunk:
            break
        offset += len(chunk)
        remaining -= len(chunk)
        yield chunk


def range_audio_response(path: Path, range_header: str | None) -> StreamingResponse:
    """Serve a WAV file with HTTP 206 byte-range support for audio seeking."""
    file_size = path.stat().st_size
    base_headers = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-cache",
    }

    if not range_header:
        headers = {**base_headers, "Content-Length": str(file_size)}
        return StreamingResponse(
            _iter_file_range(path, 0, file_size - 1),
            status_code=200,
            media_type="audio/wav",
            headers=headers,
        )

    match = RANGE_RE.match(range_header.strip())
    if not match:
        raise HTTPException(
            status_code=416,
            detail="Invalid Range header",
            headers={"Content-Range": f"bytes */{file_size}"},
        )

    raw_start, raw_end = match.group(1), match.group(2)
    if not raw_start and not raw_end:
        raise HTTPException(
            status_code=416,
            detail="Empty Range header",
            headers={"Content-Range": f"bytes */{file_size}"},
        )

    if not raw_start:
        suffix_len = int(raw_end)
        if suffix_len <= 0:
            raise HTTPException(
                status_code=416,
                detail="Invalid suffix length",
                headers={"Content-Range": f"bytes */{file_size}"},
            )
        start = max(0, file_size - suffix_len)
        end = file_size - 1
    else:
        start = int(raw_start)
        end = int(raw_end) if raw_end else file_size - 1

    if start >= file_size or end < start or start < 0:
        raise HTTPException(
            status_code=416,
            detail="Requested range not satisfiable",
            headers={"Content-Range": f"bytes */{file_size}"},
        )
    end = min(end, file_size - 1)
    content_length = end - start + 1

    headers = {
        **base_headers,
        "Content-Range": f"bytes {start}-{end}/{file_size}",
        "Content-Length": str(content_length),
    }
    return StreamingResponse(
        _iter_file_range(path, start, end),
        status_code=206,
        media_type="audio/wav",
        headers=headers,
    )
