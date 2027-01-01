import http.client
import json
import os
import shutil
import subprocess
import threading
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

from django.conf import settings

ML_HOST = "127.0.0.1"
ML_PORT = int(os.environ.get("ISL_ML_PORT", "5001"))
ML_BASE_URL = f"http://{ML_HOST}:{ML_PORT}"

_start_lock = threading.Lock()
_ml_process = None


def find_ml_python():
    """Locate the Python 3.10/3.11 interpreter that has TensorFlow and MediaPipe installed."""
    candidates = [
        getattr(settings, "ISL_ML_PYTHON", None),
        os.environ.get("ISL_ML_PYTHON"),
        str(Path.home() / "AppData" / "Local" / "Programs" / "Python" / "Python311" / "python.exe"),
        str(Path.home() / "AppData" / "Local" / "Programs" / "Python" / "Python310" / "python.exe"),
        r"C:\Users\SANKET\AppData\Local\Programs\Python\Python311\python.exe",
        shutil.which("python3.11"),
        shutil.which("python3.10"),
    ]
    for candidate in candidates:
        if candidate and Path(candidate).exists():
            return str(candidate)
    return None


def check_ml_health(timeout=1.0):
    """Return health JSON dict if the ML service is reachable, otherwise None."""
    try:
        with urllib.request.urlopen(f"{ML_BASE_URL}/health", timeout=timeout) as resp:
            if resp.status == 200:
                return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None
    return None


def ensure_ml_service(timeout=35.0):
    """Ensure the Python 3.11 ML inference server is running. Returns (ok, error_message)."""
    global _ml_process

    health = check_ml_health(timeout=0.8)
    if health is not None:
        return True, None

    with _start_lock:
        health = check_ml_health(timeout=0.8)
        if health is not None:
            return True, None

        python_exe = find_ml_python()
        if not python_exe:
            return False, (
                "Python 3.11 runtime for TensorFlow/MediaPipe was not found. "
                "Set ISL_ML_PYTHON or install Python 3.11 with tensorflow & mediapipe."
            )

        server_script = Path(settings.BASE_DIR) / "ml_models" / "isl_inference_server.py"
        if not server_script.exists():
            return False, f"Inference script not found: {server_script}"

        log_path = Path(settings.BASE_DIR) / "ml_models" / "ml_service.log"
        log_file = open(log_path, "ab")

        creation_flags = 0
        if os.name == "nt":
            creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)

        env = os.environ.copy()
        env["ISL_ML_PORT"] = str(ML_PORT)
        env["KERAS_HOME"] = str(server_script.parent / ".keras")

        _ml_process = subprocess.Popen(
            [python_exe, str(server_script)],
            cwd=str(server_script.parent),
            stdout=log_file,
            stderr=subprocess.STDOUT,
            env=env,
            creationflags=creation_flags,
        )

        deadline = time.time() + timeout
        while time.time() < deadline:
            if _ml_process.poll() is not None:
                return False, f"ML service exited unexpectedly (code {_ml_process.returncode}). Check {log_path}."
            health = check_ml_health(timeout=1.0)
            if health is not None:
                return True, None
            time.sleep(0.5)

        return False, "Timed out waiting for ML inference service to start."


def proxy_json(path, method="GET", payload=None, timeout=15.0):
    """Forward a JSON/empty request to the ML service and return (status_code, data_dict)."""
    ok, err = ensure_ml_service()
    if not ok:
        return 503, {"success": False, "error": err}

    body = None
    headers = {}
    if payload is not None:
        body = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"

    req = urllib.request.Request(
        f"{ML_BASE_URL}{path}",
        data=body,
        headers=headers,
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw)
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            return exc.code, json.loads(raw)
        except Exception:
            return exc.code, {"success": False, "error": raw or str(exc)}
    except Exception as exc:
        return 502, {"success": False, "error": str(exc)}


def proxy_upload(uploaded_file, timeout=180.0):
    """Forward a Django UploadedFile to the ML service /upload endpoint."""
    ok, err = ensure_ml_service()
    if not ok:
        return 503, {"success": False, "error": err}

    boundary = f"----DjangoMLBoundary{uuid.uuid4().hex}"
    filename = Path(uploaded_file.name or "video.mp4").name.replace('"', "").replace("\r", "").replace("\n", "")
    content_type = getattr(uploaded_file, "content_type", None) or "application/octet-stream"
    file_bytes = uploaded_file.read()

    parts = [
        f"--{boundary}\r\n".encode("utf-8"),
        f'Content-Disposition: form-data; name="video"; filename="{filename}"\r\n'.encode("utf-8"),
        f"Content-Type: {content_type}\r\n\r\n".encode("utf-8"),
        file_bytes,
        f"\r\n--{boundary}--\r\n".encode("utf-8"),
    ]
    body = b"".join(parts)

    conn = http.client.HTTPConnection(ML_HOST, ML_PORT, timeout=timeout)
    try:
        conn.request(
            "POST",
            "/upload",
            body=body,
            headers={
                "Content-Type": f"multipart/form-data; boundary={boundary}",
                "Content-Length": str(len(body)),
            },
        )
        resp = conn.getresponse()
        raw = resp.read().decode("utf-8", errors="replace")
        try:
            return resp.status, json.loads(raw)
        except Exception:
            return resp.status, {"success": False, "error": raw}
    except Exception as exc:
        return 502, {"success": False, "error": str(exc)}
    finally:
        conn.close()


def stream_video_feed():
    """Generator yielding MJPEG chunks from the ML service /video_feed."""
    conn = http.client.HTTPConnection(ML_HOST, ML_PORT, timeout=30)
    try:
        conn.request("GET", "/video_feed")
        resp = conn.getresponse()
        if resp.status != 200:
            return
        while True:
            chunk = resp.read(8192)
            if not chunk:
                break
            yield chunk
    except Exception:
        return
    finally:
        conn.close()
