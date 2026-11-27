"""
PaakkuCount AI - Real-Time Live Camera Flask Server (Localhost / Windows)
Exposes live MJPEG webcam feed with OpenCV/YOLOv8 overlays, Start/Stop Camera,
Refresh Count, Save Session, and confirmed Reset All Totals backed by SQLite.
"""

import time
from flask import Flask, Response, jsonify, request
from flask_cors import CORS

import database
from detector import LiveCameraBucketCounter, LiveCameraConfig

app = Flask(__name__)
CORS(app, origins=["http://localhost:3000", "http://127.0.0.1:3000", "http://localhost:5000", "http://127.0.0.1:5000"])

database.init_db()
camera_counter = LiveCameraBucketCounter(LiveCameraConfig())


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


@app.post("/api/sessions")
def api_save_session():
    data = request.get_json(silent=True) or {}
    cam_state = camera_counter.get_state()
    ai_count = int(data.get("aiBucketCount", cam_state["sessionBuckets"]))
    corrected = data.get("correctedBucketCount")
    corrected_int = int(corrected) if corrected is not None else None
    source_name = str(data.get("videoFilename", "Live Webcam Feed")).strip()[:180] or "Live Webcam Feed"
    duration = float(data.get("durationSeconds", 0.0))
    notes = str(data.get("notes", "")).strip()

    if ai_count < 0 or (corrected_int is not None and corrected_int < 0):
        return jsonify({"error": "Bucket counts must be non-negative integers."}), 400

    session = database.save_session(
        video_filename=source_name,
        ai_bucket_count=ai_count,
        corrected_bucket_count=corrected_int,
        duration_seconds=duration,
        notes=notes,
    )
    return jsonify({"session": session, "dashboard": database.get_dashboard_data()}), 201


@app.get("/api/dashboard")
def api_dashboard():
    return jsonify(database.get_dashboard_data())


@app.get("/api/sessions")
def api_list_sessions():
    search = request.args.get("q", "").strip()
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


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True, threaded=True)
