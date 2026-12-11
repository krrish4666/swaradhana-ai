"""FastAPI backend for uploading songs, tracking processing, and streaming audio."""

from __future__ import annotations

import json
import os
import queue
import re
import threading
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Callable

from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .config import DEFAULT_SEPARATION_MODEL, PipelineConfig
from .pipeline import run_pipeline

ALLOWED_AUDIO_EXTENSIONS = {".mp3", ".wav", ".flac", ".m4a", ".ogg"}
ALLOWED_TRACKS = {"original", "vocals", "instrumental"}
RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")


class SongPatch(BaseModel):
    sa_hz: float | None = Field(default=None)
    title: str | None = Field(default=None)
    words: list[dict[str, Any]] | None = Field(default=None)
    notes: list[dict[str, Any]] | None = Field(default=None)


def _atomic_write_json(path: Path, data: Any) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def _iter_file_range(path: Path, start: int, end: int, chunk_size: int = 65536):
    with open(path, "rb") as fh:
        fh.seek(start)
        remaining = end - start + 1
        while remaining > 0:
            chunk = fh.read(min(chunk_size, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


def _range_audio_response(path: Path, range_header: str | None) -> StreamingResponse:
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


def create_app(
    songs_dir: Path | None = None,
    pipeline_runner: Callable[..., Any] | None = None,
    web_dist_dir: Path | None = None,
) -> FastAPI:
    resolved_songs_dir = (
        Path(songs_dir).resolve()
        if songs_dir is not None
        else Path(os.environ.get("SARGAM_SONGS_DIR", Path.cwd() / "songs")).resolve()
    )
    resolved_songs_dir.mkdir(parents=True, exist_ok=True)
    runner = pipeline_runner or run_pipeline

    job_queue: queue.Queue[dict[str, Any] | None] = queue.Queue()
    jobs_lock = threading.Lock()
    jobs_state: dict[str, dict[str, Any]] = {}

    def set_job_state(song_id: str, **updates: Any) -> dict[str, Any]:
        with jobs_lock:
            current = dict(jobs_state.get(song_id, {"id": song_id}))
            current.update(updates)
            jobs_state[song_id] = current
        status_file = resolved_songs_dir / song_id / "status.json"
        if status_file.parent.exists():
            _atomic_write_json(status_file, current)
        return current

    def worker_loop() -> None:
        while True:
            job = job_queue.get()
            if job is None:
                job_queue.task_done()
                break
            song_id = job["song_id"]
            song_dir = resolved_songs_dir / song_id
            try:
                set_job_state(song_id, status="processing", stage="normalize", progress=0, error=None)
                cfg = PipelineConfig(
                    separation_model=job.get("separation_model") or DEFAULT_SEPARATION_MODEL,
                    language=job.get("language") or "hin",
                )
                runner(
                    audio_path=job["audio_path"],
                    lyrics=job["lyrics"],
                    title=job.get("title"),
                    output_dir=song_dir,
                    song_id=song_id,
                    config=cfg,
                    progress_callback=lambda stage, pct: set_job_state(
                        song_id, status="processing", stage=stage, progress=pct, error=None
                    ),
                )
                set_job_state(song_id, status="done", stage="done", progress=100, error=None)
            except Exception as exc:
                set_job_state(song_id, status="error", error=str(exc))
            finally:
                job_queue.task_done()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        thread = threading.Thread(target=worker_loop, name="sargam-worker", daemon=True)
        thread.start()
        try:
            yield
        finally:
            job_queue.put(None)
            thread.join(timeout=5.0)

    app = FastAPI(title="Sargam Visualizer API", version="0.1.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.state.songs_dir = resolved_songs_dir
    app.state.job_queue = job_queue
    app.state.jobs_state = jobs_state

    @app.get("/api/songs")
    def list_songs():
        items: list[dict[str, Any]] = []
        for entry in sorted(resolved_songs_dir.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
            if not entry.is_dir():
                continue
            song_json = entry / "song.json"
            status_json = entry / "status.json"
            if song_json.exists():
                data = json.loads(song_json.read_text(encoding="utf-8"))
                items.append(
                    {
                        "id": data.get("id", entry.name),
                        "title": data.get("title", entry.name),
                        "duration": data.get("duration", 0),
                        "status": "done",
                    }
                )
            elif status_json.exists():
                st = json.loads(status_json.read_text(encoding="utf-8"))
                items.append(
                    {
                        "id": entry.name,
                        "title": entry.name,
                        "duration": 0,
                        "status": st.get("status", "unknown"),
                    }
                )
        return {"songs": items}

    @app.post("/api/songs")
    async def upload_song(
        audio: UploadFile = File(...),
        lyrics: str = Form(""),
        title: str | None = Form(None),
        separation_model: str | None = Form(None),
        language: str = Form("hin"),
    ):
        orig_name = audio.filename or "upload.wav"
        ext = Path(orig_name).suffix.lower() or ".wav"
        if ext not in ALLOWED_AUDIO_EXTENSIONS:
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported audio format {ext!r}. Upload MP3 or WAV.",
            )

        song_id = uuid.uuid4().hex[:8]
        song_dir = resolved_songs_dir / song_id
        song_dir.mkdir(parents=True, exist_ok=True)
        upload_path = song_dir / f"upload{ext}"

        content = await audio.read()
        if not content:
            raise HTTPException(status_code=400, detail="Uploaded audio file is empty.")
        upload_path.write_bytes(content)

        resolved_title = (title or "").strip() or Path(orig_name).stem
        set_job_state(song_id, status="queued", stage="queued", progress=0, error=None)
        job_queue.put(
            {
                "song_id": song_id,
                "audio_path": upload_path,
                "lyrics": lyrics,
                "title": resolved_title,
                "separation_model": separation_model,
                "language": language,
            }
        )
        return JSONResponse({"id": song_id}, status_code=202)

    @app.get("/api/songs/{song_id}/status")
    def get_song_status(song_id: str):
        with jobs_lock:
            if song_id in jobs_state:
                return dict(jobs_state[song_id])

        song_dir = resolved_songs_dir / song_id
        song_json = song_dir / "song.json"
        if song_json.exists():
            return {"id": song_id, "status": "done", "stage": "done", "progress": 100, "error": None}
        status_json = song_dir / "status.json"
        if status_json.exists():
            return json.loads(status_json.read_text(encoding="utf-8"))
        raise HTTPException(status_code=404, detail=f"Song {song_id!r} not found.")

    @app.get("/api/songs/{song_id}")
    def get_song(song_id: str):
        song_json = resolved_songs_dir / song_id / "song.json"
        if not song_json.exists():
            raise HTTPException(status_code=404, detail=f"song.json not ready for {song_id!r}.")
        return json.loads(song_json.read_text(encoding="utf-8"))

    @app.patch("/api/songs/{song_id}")
    def patch_song(song_id: str, patch: SongPatch):
        song_json = resolved_songs_dir / song_id / "song.json"
        if not song_json.exists():
            raise HTTPException(status_code=404, detail=f"Song {song_id!r} not found.")

        data = json.loads(song_json.read_text(encoding="utf-8"))
        updates = patch.model_dump(exclude_unset=True)
        if "sa_hz" in updates and updates["sa_hz"] is not None and updates["sa_hz"] <= 0:
            raise HTTPException(status_code=400, detail="sa_hz must be positive.")
        data.update(updates)
        _atomic_write_json(song_json, data)
        return data

    @app.get("/api/songs/{song_id}/audio")
    def get_song_audio(
        song_id: str,
        request: Request,
        track: str = Query("original"),
    ):
        if track not in ALLOWED_TRACKS:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid track {track!r}. Must be one of {sorted(ALLOWED_TRACKS)}.",
            )
        audio_file = resolved_songs_dir / song_id / f"{track}.wav"
        if not audio_file.exists():
            raise HTTPException(status_code=404, detail=f"Track {track!r} not found for {song_id!r}.")
        return _range_audio_response(audio_file, request.headers.get("range"))

    dist_path = web_dist_dir or (Path(__file__).resolve().parent.parent / "web" / "dist")
    if dist_path.exists():
        app.mount("/", StaticFiles(directory=str(dist_path), html=True), name="web")

    return app


app = create_app()
