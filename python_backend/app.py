"""
PaakkuCount AI - Local Flask API Server
Supports MP4, MOV, and AVI uploads, runs OpenCV + YOLOv8 bucket detection,
and persists sessions and cumulative totals in SQLite.
"""

import os
from pathlib import Path
from flask import Flask, jsonify, request
from flask_cors import CORS
from werkzeug.utils import secure_filename

import database
from detector import BucketVideoCounter, DetectionConfig

ALLOWED_EXTENSIONS = {"mp4", "mov", "avi"}
UPLOAD_DIR = Path(__file__).resolve().parent / "uploads"
UPLOAD_DIR.mkdir(exist_ok=True)

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 500 * 1024 * 1024  # 500 MB max video size
CORS(app, origins=["http://localhost:3000", "http://127.0.0.1:3000"])

database.init_db()


def allowed_file(filename: str) -> bool:
    return "." in filename and filename.rsplit(".", 1)[1].lower() in ALLOWED_EXTENSIONS


@app.get("/api/dashboard")
def api_dashboard():
    return jsonify(database.get_dashboard_data())


@app.post("/api/analyze-video")
def api_analyze_video():
    if "video" not in request.files:
        return jsonify({"error": "No video file uploaded under field 'video'."}), 400

    file = request.files["video"]
    if not file.filename or not allowed_file(file.filename):
        return jsonify({"error": "Unsupported format. Upload MP4, MOV, or AVI."}), 400

    safe_name = secure_filename(file.filename)
    saved_path = UPLOAD_DIR / safe_name
    file.save(str(saved_path))

    try:
        direction = request.form.get("direction", "left-to-right")
        line_ratio = float(request.form.get("linePosition", 0.5))
        line_ratio = max(0.2, min(0.8, line_ratio))
        model_path = os.environ.get("PAAKKU_YOLO_WEIGHTS", "yolov8n.pt")

        counter = BucketVideoCounter(
            DetectionConfig(
                model_path=model_path,
                line_position_ratio=line_ratio,
                direction=direction,
            )
        )
        result = counter.process_video(str(saved_path))
        result["videoFilename"] = safe_name
        return jsonify(result)
    except Exception as exc:
        return jsonify({"error": f"Video processing failed: {exc}"}), 422
    finally:
        if saved_path.exists():
            saved_path.unlink(missing_ok=True)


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


@app.post("/api/sessions")
def api_create_session():
    data = request.get_json(silent=True) or {}
    video_filename = secure_filename(str(data.get("videoFilename", "video.mp4"))) or "video.mp4"
    ai_count = int(data.get("aiBucketCount", 0))
    corrected = data.get("correctedBucketCount")
    corrected_int = int(corrected) if corrected is not None else None
    duration = float(data.get("durationSeconds", 0.0))
    notes = str(data.get("notes", "")).strip()

    if ai_count < 0 or (corrected_int is not None and corrected_int < 0):
        return jsonify({"error": "Bucket counts must be non-negative integers."}), 400

    session = database.save_session(
        video_filename=video_filename,
        ai_bucket_count=ai_count,
        corrected_bucket_count=corrected_int,
        duration_seconds=duration,
        notes=notes,
    )
    return jsonify({"session": session, "dashboard": database.get_dashboard_data()}), 201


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
        return jsonify({"error": "Confirmation flag required to reset totals."}), 400
    reset_at = database.reset_cumulative_totals()
    return jsonify({"resetAt": reset_at, "dashboard": database.get_dashboard_data()})


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True)
