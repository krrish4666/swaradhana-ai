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

import httpx
from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .chords_api import create_chords_router
from .config import DEFAULT_SEPARATION_MODEL, PipelineConfig
from .http_utils import atomic_write_json as _atomic_write_json
from .http_utils import range_audio_response as _range_audio_response
from .http_utils import safe_rmtree as _safe_rmtree
from .pipeline import run_pipeline

ALLOWED_AUDIO_EXTENSIONS = {".mp3", ".wav", ".flac", ".m4a", ".ogg"}
ALLOWED_TRACKS = {"original", "vocals", "instrumental"}
SONG_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")


def _validate_song_id(song_id: str) -> str:
    if not SONG_ID_RE.match(song_id):
        raise HTTPException(status_code=400, detail="Invalid song id.")
    return song_id


class SongPatch(BaseModel):
    sa_hz: float | None = Field(default=None)
    title: str | None = Field(default=None)
    notes: list[dict[str, Any]] | None = Field(default=None)


def create_app(
    songs_dir: Path | None = None,
    pipeline_runner: Callable[..., Any] | None = None,
    web_dist_dir: Path | None = None,
    chords_dir: Path | None = None,
    chords_analyzer: Callable[..., Any] | None = None,
    dev_mode: bool = False,
) -> FastAPI:
    resolved_songs_dir = (
        Path(songs_dir).resolve()
        if songs_dir is not None
        else Path(os.environ.get("SARGAM_SONGS_DIR", Path.cwd() / "songs")).resolve()
    )
    resolved_songs_dir.mkdir(parents=True, exist_ok=True)
    runner = pipeline_runner or run_pipeline

    vite_dev_server = os.environ.get("VITE_DEV_SERVER", "http://127.0.0.1:5173")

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
                )
                runner(
                    audio_path=job["audio_path"],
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
        if dev_mode:
            app.state.http_client = httpx.AsyncClient(base_url=vite_dev_server, timeout=30.0)
        try:
            yield
        finally:
            job_queue.put(None)
            thread.join(timeout=5.0)
            if dev_mode:
                await app.state.http_client.aclose()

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
        title: str | None = Form(None),
        separation_model: str | None = Form(None),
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
                "title": resolved_title,
                "separation_model": separation_model,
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

    @app.delete("/api/songs/{song_id}")
    def delete_song(song_id: str):
        safe_id = _validate_song_id(song_id)
        with jobs_lock:
            state = jobs_state.get(safe_id)
            if state and state.get("status") in ("queued", "processing"):
                raise HTTPException(
                    status_code=409,
                    detail="Cannot delete a song while it is currently processing.",
                )

        song_dir = (resolved_songs_dir / safe_id).resolve()
        if song_dir.parent != resolved_songs_dir or not song_dir.is_dir():
            raise HTTPException(status_code=404, detail=f"Song {safe_id!r} not found.")

        _safe_rmtree(song_dir)
        with jobs_lock:
            jobs_state.pop(safe_id, None)
        return {"deleted": safe_id}

    app.include_router(
        create_chords_router(chords_dir=chords_dir, analyzer=chords_analyzer)
    )

    if dev_mode:
        @app.api_route("/{full_path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"])
        async def proxy_to_vite(request: Request, full_path: str):
            if full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="Not found")
            
            url = f"/{full_path}" if full_path else "/"
            client: httpx.AsyncClient = request.app.state.http_client
            
            headers = dict(request.headers)
            headers.pop("host", None)
            
            body = await request.body()
            
            resp = await client.request(
                method=request.method,
                url=url,
                headers=headers,
                content=body,
                params=request.query_params,
                follow_redirects=False,
            )
            
            response_headers = dict(resp.headers)
            response_headers.pop("content-encoding", None)
            response_headers.pop("transfer-encoding", None)
            
            return StreamingResponse(
                resp.aiter_bytes(),
                status_code=resp.status_code,
                headers=response_headers,
                media_type=resp.headers.get("content-type"),
            )
    else:
        dist_path = (
            Path(web_dist_dir).resolve()
            if web_dist_dir is not None
            else (Path(__file__).resolve().parent.parent / "web" / "dist")
        )
        if dist_path.exists():
            class _NoCacheHTMLStaticFiles(StaticFiles):
                async def get_response(self, path: str, scope):
                    response = await super().get_response(path, scope)
                    content_type = response.headers.get("content-type", "")
                    if "text/html" in content_type or path == "" or path.endswith(".html"):
                        response.headers["Cache-Control"] = "no-store"
                    return response

            app.mount("/", _NoCacheHTMLStaticFiles(directory=str(dist_path), html=True), name="web")

    return app


dev_mode = os.environ.get("SARGAM_DEV_MODE", "").lower() in ("1", "true", "yes")
app = create_app(dev_mode=dev_mode)
