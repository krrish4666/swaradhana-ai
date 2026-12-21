"""Desktop launcher for Swaradhana AI using pywebview and FastAPI/Uvicorn."""

from __future__ import annotations

import logging
import multiprocessing
import os
import socket
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path


def _get_local_app_data_dir() -> Path:
    base = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local"))
    app_dir = base / "SwaradhanaAI"
    app_dir.mkdir(parents=True, exist_ok=True)
    return app_dir


def _configure_logging(log_file: Path | None) -> logging.Logger:
    handlers: list[logging.Handler] = []
    if log_file is not None:
        log_file.parent.mkdir(parents=True, exist_ok=True)
        handlers.append(logging.FileHandler(log_file, encoding="utf-8"))
    stderr_name = getattr(sys.stderr, "name", None)
    stderr_is_log_file = (
        log_file is not None
        and isinstance(stderr_name, str)
        and Path(stderr_name).resolve() == log_file.resolve()
    )
    if sys.stderr is not None and not stderr_is_log_file:
        handlers.append(logging.StreamHandler(sys.stderr))

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        handlers=handlers or None,
        force=True,
    )
    return logging.getLogger("swaradhana.launcher")


def _configure_environment() -> tuple[Path, Path, Path, Path, Path | None]:
    """Configure runtime paths and environment variables before importing backend."""
    is_frozen = getattr(sys, "frozen", False)
    app_data_dir = _get_local_app_data_dir()

    if is_frozen:
        meipass = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
        log_file = app_data_dir / "app.log"

        # --noconsole builds set stdout/stderr to None; redirect so uvicorn logging never crashes on .isatty().
        if sys.stdout is None or sys.stderr is None:
            log_stream = open(log_file, "a", encoding="utf-8", buffering=1)
            if sys.stdout is None:
                sys.stdout = log_stream
            if sys.stderr is None:
                sys.stderr = log_stream

        bin_dir = meipass / "bin"
        if bin_dir.is_dir():
            os.environ["PATH"] = f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}"

        songs_dir = Path(os.environ.setdefault("SARGAM_SONGS_DIR", str(app_data_dir / "songs"))).resolve()
        chords_dir = Path(
            os.environ.setdefault("SARGAM_CHORDS_DIR", str(app_data_dir / "chords_jobs"))
        ).resolve()
        os.environ.setdefault("SARGAM_MODEL_DIR", str(meipass / "models"))
        web_dist_dir = (meipass / "web" / "dist").resolve()
        webview_storage_dir = app_data_dir / "webview"
    else:
        repo_root = Path(__file__).resolve().parent
        log_file = None
        songs_dir = Path(os.environ.setdefault("SARGAM_SONGS_DIR", str(repo_root / "songs"))).resolve()
        chords_dir = Path(
            os.environ.setdefault("SARGAM_CHORDS_DIR", str(repo_root / "chords_jobs"))
        ).resolve()
        web_dist_dir = (repo_root / "web" / "dist").resolve()
        webview_storage_dir = app_data_dir / "webview-dev"

    songs_dir.mkdir(parents=True, exist_ok=True)
    chords_dir.mkdir(parents=True, exist_ok=True)
    webview_storage_dir.mkdir(parents=True, exist_ok=True)
    return songs_dir, chords_dir, web_dist_dir, webview_storage_dir, log_file


def find_free_port(preferred: int = 8000) -> int:
    """Return `preferred` if 127.0.0.1:preferred is free, otherwise an OS-assigned free port."""
    if preferred > 0:
        in_use = False
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            probe.settimeout(0.2)
            if probe.connect_ex(("127.0.0.1", preferred)) == 0:
                in_use = True

        if not in_use:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
                if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
                    sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
                try:
                    sock.bind(("127.0.0.1", preferred))
                    return preferred
                except OSError:
                    pass

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _wait_for_server(
    url: str,
    server_thread: threading.Thread,
    timeout_s: float = 20.0,
) -> None:
    """Poll the backend health URL until HTTP 200 or raise on timeout/crash."""
    deadline = time.monotonic() + timeout_s
    last_error: Exception | None = None

    while time.monotonic() < deadline:
        if not server_thread.is_alive():
            raise RuntimeError("Backend server thread exited unexpectedly during startup.")
        try:
            with urllib.request.urlopen(url, timeout=1.0) as resp:
                if resp.status == 200:
                    return
        except (urllib.error.URLError, OSError) as exc:
            last_error = exc
        time.sleep(0.1)

    raise TimeoutError(f"Backend server did not become ready at {url} within {timeout_s:.1f}s: {last_error}")


def _resolve_icon_path() -> Path | None:
    if getattr(sys, "frozen", False):
        base_dir = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
    else:
        base_dir = Path(__file__).resolve().parent
    candidate = (base_dir / "icon.ico").resolve()
    return candidate if candidate.is_file() else None


def _set_windows_app_user_model_id() -> None:
    if sys.platform != "win32":
        return
    try:
        import ctypes

        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("SwaradhanaAI.Desktop.1.0.0")
    except Exception:
        pass


def _apply_windows_taskbar_icon(window_title: str, icon_path: Path | None) -> None:
    if sys.platform != "win32" or icon_path is None or not icon_path.is_file():
        return
    try:
        import ctypes

        user32 = ctypes.windll.user32
        hwnd = user32.FindWindowW(None, window_title)
        if not hwnd:
            return
        IMAGE_ICON = 1
        LR_LOADFROMFILE = 0x0010
        WM_SETICON = 0x0080
        ICON_SMALL = 0
        ICON_BIG = 1
        hicon_small = user32.LoadImageW(None, str(icon_path), IMAGE_ICON, 32, 32, LR_LOADFROMFILE)
        hicon_big = user32.LoadImageW(None, str(icon_path), IMAGE_ICON, 256, 256, LR_LOADFROMFILE)
        if hicon_small:
            user32.SendMessageW(hwnd, WM_SETICON, ICON_SMALL, hicon_small)
        if hicon_big:
            user32.SendMessageW(hwnd, WM_SETICON, ICON_BIG, hicon_big)
    except Exception:
        pass


def main() -> None:
    songs_dir, chords_dir, web_dist_dir, webview_storage_dir, log_file = _configure_environment()
    logger = _configure_logging(log_file)

    if not (web_dist_dir / "index.html").is_file():
        logger.warning("Frontend bundle not found at %s; static UI may be unavailable.", web_dist_dir)

    import uvicorn
    import webview

    from backend.api import create_app

    port = find_free_port(preferred=8000)
    app = create_app(
        songs_dir=songs_dir,
        chords_dir=chords_dir,
        web_dist_dir=web_dist_dir,
    )

    config = uvicorn.Config(
        app=app,
        host="127.0.0.1",
        port=port,
        log_level="info",
        log_config=None,
    )
    server = uvicorn.Server(config)
    server.install_signal_handlers = lambda: None

    server_error: list[BaseException] = []

    def _run_server() -> None:
        try:
            server.run()
        except BaseException as exc:  # pragma: no cover - surfaced in main thread
            server_error.append(exc)
            logger.exception("Uvicorn server crashed")

    server_thread = threading.Thread(target=_run_server, name="swaradhana-uvicorn", daemon=True)
    server_thread.start()

    base_url = f"http://127.0.0.1:{port}"
    try:
        _wait_for_server(f"{base_url}/api/songs", server_thread, timeout_s=20.0)
    except Exception:
        if server_error:
            logger.error("Server startup error: %s", server_error[0])
        logger.exception("Failed to start Swaradhana AI backend")
        server.should_exit = True
        server_thread.join(timeout=2.0)
        raise

    logger.info("Swaradhana AI listening on %s", base_url)

    _set_windows_app_user_model_id()
    icon_path = _resolve_icon_path()
    window = webview.create_window(
        "Swaradhana AI",
        f"{base_url}/",
        width=1360,
        height=840,
        min_size=(960, 600),
    )
    window.events.shown += lambda: _apply_windows_taskbar_icon("Swaradhana AI", icon_path)

    try:
        webview.start(
            private_mode=False,
            storage_path=str(webview_storage_dir),
            icon=str(icon_path) if icon_path is not None else None,
        )
    finally:
        logger.info("Window closed; shutting down backend server...")
        server.should_exit = True
        server_thread.join(timeout=5.0)
        logger.info("Shutdown complete.")


if __name__ == "__main__":
    multiprocessing.freeze_support()
    main()
