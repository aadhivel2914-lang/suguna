"""
PaakkuCount AI - Real-Time Live Camera Flask Server (Vercel Services & Localhost)
Exposes /api/* endpoints for dashboard totals, session persistence, live camera
MJPEG streaming (/video_feed), and local Python source inspection backed by SQLite.
"""

import os
from pathlib import Path
import time
from typing import Optional
from flask import Flask, Response, jsonify, request
from flask_cors import CORS

import database
from detector import LiveCameraBucketCounter, LiveCameraConfig

app = Flask(__name__)


def _build_cors_origins() -> list[str]:
    origins = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5000",
        "http://127.0.0.1:5000",
    ]
    vercel_url = os.environ.get("VERCEL_URL", "").strip()
    if vercel_url:
        origins.append(f"https://{vercel_url}")
    extra = os.environ.get("CORS_ORIGINS", "")
    for item in extra.split(","):
        cleaned = item.strip()
        if cleaned:
            origins.append(cleaned)
    return origins


CORS(app, origins=_build_cors_origins())

database.init_db()
camera_counter = LiveCameraBucketCounter(LiveCameraConfig())

PYTHON_FILES_ALLOWLIST = [
    {
        "filename": "app.py",
        "language": "python",
        "description": "Flask live webcam server with /video_feed MJPEG stream, session save, refresh, and reset endpoints",
    },
    {
        "filename": "detector.py",
        "language": "python",
        "description": "Real-time OpenCV VideoCapture + YOLOv8 ByteTrack live bucket tracker with counting-line deduplication",
    },
    {
        "filename": "database.py",
        "language": "python",
        "description": "Persistent SQLite schema and transactional session/cumulative totals manager",
    },
    {
        "filename": "requirements.txt",
        "language": "text",
        "description": "Python dependencies for local Windows / VS Code live webcam execution",
    },
    {
        "filename": "README_WINDOWS.md",
        "language": "markdown",
        "description": "VS Code & Windows localhost webcam setup, permission troubleshooting, and custom YOLOv8 training guide",
    },
]


def _parse_bucket_int(value: object) -> Optional[int]:
    if isinstance(value, bool) or not isinstance(value, int):
        return None
    if value < 0 or value > 1_000_000:
        return None
    return value


def generate_mjpeg_stream():
    while True:
        state = camera_counter.get_state()
        if not state["running"]:
            break
        frame = camera_counter.get_latest_jpeg()
        if frame is not None:
            yield (
                b"--frame\r\n"
                b"Content-Type: image/jpeg\r\n\r\n" + frame + b"\r\n"
            )
        time.sleep(0.03)


@app.get("/api/health")
def api_health():
    return jsonify(
        {
            "status": "ok",
            "service": "python_backend",
            "database": "sqlite",
            "paakkuPerBucket": database.PAAKKU_PER_BUCKET,
        }
    )


@app.get("/video_feed")
def video_feed():
    return Response(
        generate_mjpeg_stream(),
        mimetype="multipart/x-mixed-replace; boundary=frame",
    )


@app.post("/api/camera/start")
def api_camera_start():
    data = request.get_json(silent=True) or {}
    camera_index = int(data.get("cameraIndex", 0))
    ok, message = camera_counter.start(camera_index=camera_index)
    status_code = 200 if ok else 422
    return jsonify({"ok": ok, "message": message, "camera": camera_counter.get_state()}), status_code


@app.post("/api/camera/stop")
def api_camera_stop():
    camera_counter.stop()
    return jsonify({"ok": True, "camera": camera_counter.get_state()})


@app.post("/api/camera/config")
def api_camera_config():
    data = request.get_json(silent=True) or {}
    camera_counter.update_settings(
        line_position_ratio=data.get("linePosition"),
        direction=data.get("direction"),
    )
    return jsonify({"ok": True, "camera": camera_counter.get_state()})


@app.get("/api/live-stats")
def api_live_stats():
    return jsonify(
        {
            "camera": camera_counter.get_state(),
            "dashboard": database.get_dashboard_data(),
        }
    )


@app.post("/api/count/refresh")
def api_refresh_count():
    """Resets only the active session count to zero. Preserves history and overall totals."""
    camera_counter.refresh_session_count()
    return jsonify({"ok": True, "camera": camera_counter.get_state()})


@app.get("/api/dashboard")
def api_dashboard():
    return jsonify(database.get_dashboard_data())


@app.get("/api/sessions")
def api_list_sessions():
    search = request.args.get("q", "").strip()[:120]
    filter_mode = request.args.get("filter", "all")
    sessions = database.list_sessions(search=search, filter_mode=filter_mode)
    dash = database.get_dashboard_data()
    return jsonify(
        {
            "sessions": sessions,
            "historyTotals": dash["historyTotals"],
            "cumulativeTotals": dash["totals"],
        }
    )


@app.post("/api/sessions")
def api_save_session():
    data = request.get_json(silent=True) or {}
    cam_state = camera_counter.get_state()

    raw_ai = data.get("aiBucketCount", cam_state["sessionBuckets"])
    ai_count = _parse_bucket_int(raw_ai)
    if ai_count is None:
        return jsonify({"error": "aiBucketCount must be a non-negative integer."}), 400

    corrected_int: Optional[int] = None
    if data.get("correctedBucketCount") is not None:
        corrected_int = _parse_bucket_int(data.get("correctedBucketCount"))
        if corrected_int is None:
            return jsonify({"error": "correctedBucketCount must be a non-negative integer or null."}), 400

    source_name = str(data.get("videoFilename", "Live Webcam Feed")).strip()[:180] or "Live Webcam Feed"
    try:
        duration = max(0.0, min(86400.0, float(data.get("durationSeconds", 0.0))))
    except (TypeError, ValueError):
        duration = 0.0
    notes = str(data.get("notes", "")).strip()[:500]

    session = database.save_session(
        video_filename=source_name,
        ai_bucket_count=ai_count,
        corrected_bucket_count=corrected_int,
        duration_seconds=duration,
        notes=notes,
    )
    return jsonify({"session": session, "dashboard": database.get_dashboard_data()}), 201


@app.patch("/api/sessions/<int:session_id>")
def api_update_session(session_id: int):
    data = request.get_json(silent=True) or {}
    corrected_int = _parse_bucket_int(data.get("correctedBucketCount"))
    if corrected_int is None:
        return jsonify({"error": "correctedBucketCount must be a non-negative integer."}), 400

    notes = str(data["notes"]).strip()[:500] if "notes" in data and data["notes"] is not None else None
    updated = database.update_session(session_id, corrected_int, notes=notes)
    if not updated:
        return jsonify({"error": "Counting session not found."}), 404
    return jsonify({"session": updated, "dashboard": database.get_dashboard_data()})


@app.delete("/api/sessions/<int:session_id>")
def api_delete_session(session_id: int):
    subtract = request.args.get("subtractFromTotals", "false").lower() == "true"
    deleted = database.delete_session(session_id, subtract_from_totals=subtract)
    if not deleted:
        return jsonify({"error": "Session not found."}), 404
    return jsonify({"deletedId": session_id, "dashboard": database.get_dashboard_data()})


@app.post("/api/totals/reset")
def api_reset_totals():
    data = request.get_json(silent=True) or {}
    if data.get("confirm") is not True:
        return jsonify({"error": "Explicit confirmation required to reset overall totals."}), 400
    reset_at = database.reset_cumulative_totals()
    return jsonify({"resetAt": reset_at, "dashboard": database.get_dashboard_data()})


@app.get("/api/python-files")
def api_python_files():
    base_dir = Path(__file__).resolve().parent
    files = []
    for entry in PYTHON_FILES_ALLOWLIST:
        resolved = (base_dir / entry["filename"]).resolve()
        if resolved.parent != base_dir:
            return jsonify({"error": "Invalid file path."}), 400
        content = resolved.read_text(encoding="utf-8") if resolved.exists() else ""
        files.append(
            {
                "filename": entry["filename"],
                "path": f"python_backend/{entry['filename']}",
                "language": entry["language"],
                "description": entry["description"],
                "content": content,
            }
        )
    return jsonify({"files": files})


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True, threaded=True)
