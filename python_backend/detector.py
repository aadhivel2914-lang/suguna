"""
PaakkuCount AI - Real-Time Live Camera Bucket Detector & Tracker
Uses OpenCV VideoCapture (live webcam) + Ultralytics YOLOv8 ByteTrack (or OpenCV MOG2
centroid fallback when custom weights are not yet trained).

Counts each bucket strictly once when its centroid crosses the configured counting line
in the configured direction. 1 bucket = 10 paakku kannu.
"""

from dataclasses import dataclass
from pathlib import Path
import threading
import time
from typing import Any, Dict, List, Optional, Set, Tuple

try:
    import cv2
except ImportError:
    cv2 = None

try:
    import numpy as np
except ImportError:
    np = None

try:
    from ultralytics import YOLO
except ImportError:
    YOLO = None

PAAKKU_PER_BUCKET = 10


@dataclass
class LiveCameraConfig:
    camera_index: int = 0
    model_path: str = "models/paakku_bucket_best.pt"  # Train custom weights for reliable shop accuracy
    fallback_model_path: str = "yolov8n.pt"
    confidence_threshold: float = 0.35
    line_position_ratio: float = 0.52  # 0.2 to 0.8
    direction: str = "left-to-right"  # left-to-right | right-to-left | top-to-bottom | bottom-to-top | both
    min_contour_area: int = 2200
    target_class_names: Tuple[str, ...] = ("bucket", "bowl", "cup", "potted plant", "vase")


class LiveCameraBucketCounter:
    def __init__(self, config: Optional[LiveCameraConfig] = None) -> None:
        self.config = config or LiveCameraConfig()
        self._lock = threading.Lock()
        self._running = False
        self._thread: Optional[threading.Thread] = None
        self._cap: Optional[Any] = None
        self._latest_jpeg: Optional[bytes] = None

        self._session_buckets = 0
        self._active_tracks_count = 0
        self._status = "stopped"  # stopped | starting | detecting | error
        self._error_message: Optional[str] = None
        self._engine_name = "opencv-mog2-centroid" if cv2 is not None else "browser-webrtc-only"

        # Tracking state (protected by _lock)
        self._track_prev_side: Dict[int, int] = {}
        self._counted_ids: Set[int] = set()
        self._bg_subtractor = (
            cv2.createBackgroundSubtractorMOG2(history=240, varThreshold=42, detectShadows=False)
            if cv2 is not None
            else None
        )
        self._next_track_id = 1
        self._active_centroids: Dict[int, Tuple[float, float, int]] = {}

        # Load custom YOLOv8 weights if available, otherwise optional pretrained weights
        self._model = None
        if YOLO is not None:
            if Path(self.config.model_path).exists():
                self._model = YOLO(self.config.model_path)
                self._engine_name = f"yolov8-custom ({Path(self.config.model_path).name})"
            elif Path(self.config.fallback_model_path).exists():
                self._model = YOLO(self.config.fallback_model_path)
                self._engine_name = "yolov8n-coco-bytetrack"

    def start(self, camera_index: Optional[int] = None) -> Tuple[bool, str]:
        if cv2 is None:
            msg = (
                "Server-side OpenCV webcam capture is unavailable in this environment. "
                "Use the live browser webcam in the web UI or run python_backend locally with OpenCV installed."
            )
            with self._lock:
                self._status = "error"
                self._error_message = msg
            return False, msg

        with self._lock:
            if self._running:
                return True, "Camera is already running."
            if camera_index is not None:
                self.config.camera_index = camera_index
            self._status = "starting"
            self._error_message = None

        # On Windows, CAP_DSHOW avoids slow webcam initialization delays
        cap = cv2.VideoCapture(self.config.camera_index, cv2.CAP_DSHOW)
        if not cap.isOpened():
            cap = cv2.VideoCapture(self.config.camera_index)

        if not cap.isOpened():
            with self._lock:
                self._status = "error"
                self._error_message = (
                    f"Unable to open webcam index {self.config.camera_index}. "
                    "Verify camera permissions in Windows Settings and ensure no other app is using the webcam."
                )
            return False, self._error_message

        cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)

        with self._lock:
            self._cap = cap
            self._running = True
            self._status = "detecting"
            self._thread = threading.Thread(target=self._capture_loop, daemon=True)
            self._thread.start()

        return True, "Live camera started."

    def stop(self) -> None:
        with self._lock:
            self._running = False
            self._status = "stopped"
            self._active_tracks_count = 0
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=2.0)
        with self._lock:
            if self._cap is not None:
                self._cap.release()
                self._cap = None

    def refresh_session_count(self) -> None:
        """Resets ONLY the active session count and tracker IDs to zero."""
        with self._lock:
            self._session_buckets = 0
            self._track_prev_side.clear()
            self._counted_ids.clear()
            self._active_centroids.clear()
            self._next_track_id = 1
            if cv2 is not None:
                self._bg_subtractor = cv2.createBackgroundSubtractorMOG2(
                    history=240, varThreshold=42, detectShadows=False
                )

    def update_settings(
        self,
        line_position_ratio: Optional[float] = None,
        direction: Optional[str] = None,
    ) -> None:
        with self._lock:
            if line_position_ratio is not None:
                self.config.line_position_ratio = max(0.2, min(0.8, float(line_position_ratio)))
            if direction in (
                "left-to-right",
                "right-to-left",
                "top-to-bottom",
                "bottom-to-top",
                "both",
            ):
                self.config.direction = direction

    def get_state(self) -> Dict[str, object]:
        with self._lock:
            return {
                "running": self._running,
                "status": self._status,
                "errorMessage": self._error_message,
                "engine": self._engine_name,
                "sessionBuckets": self._session_buckets,
                "sessionPaakku": self._session_buckets * PAAKKU_PER_BUCKET,
                "activeTracks": self._active_tracks_count,
                "linePosition": self.config.line_position_ratio,
                "direction": self.config.direction,
            }

    def get_latest_jpeg(self) -> Optional[bytes]:
        with self._lock:
            return self._latest_jpeg

    def _capture_loop(self) -> None:
        while True:
            with self._lock:
                if not self._running or self._cap is None:
                    break
                cap = self._cap
                line_ratio = self.config.line_position_ratio
                direction = self.config.direction

            ret, frame = cap.read()
            if not ret or frame is None:
                time.sleep(0.03)
                continue

            annotated = self._process_frame(frame, line_ratio, direction)
            ok, encoded = cv2.imencode(".jpg", annotated, [int(cv2.IMWRITE_JPEG_QUALITY), 82])
            if ok:
                with self._lock:
                    self._latest_jpeg = encoded.tobytes()

    def _process_frame(
        self, frame: Any, line_ratio: float, direction: str
    ) -> Any:
        height, width = frame.shape[:2]
        is_vertical = direction in ("left-to-right", "right-to-left", "both")
        line_coord = int((width if is_vertical else height) * line_ratio)

        detections: List[Tuple[int, int, int, int, int]] = []

        if self._model is not None:
            results = self._model.track(
                frame,
                persist=True,
                conf=self.config.confidence_threshold,
                tracker="bytetrack.yaml",
                verbose=False,
            )
            boxes = results[0].boxes
            if boxes is not None and boxes.id is not None:
                names = results[0].names
                for box, tid, cls_id in zip(
                    boxes.xyxy.cpu().numpy(),
                    boxes.id.cpu().numpy().astype(int),
                    boxes.cls.cpu().numpy().astype(int),
                ):
                    label = str(names.get(cls_id, "")).lower()
                    if len(names) > 1 and label not in self.config.target_class_names:
                        continue
                    x1, y1, x2, y2 = map(int, box)
                    detections.append((int(tid), x1, y1, x2, y2))
        else:
            fg_mask = self._bg_subtractor.apply(frame)
            kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))
            fg_mask = cv2.morphologyEx(fg_mask, cv2.MORPH_OPEN, kernel)
            fg_mask = cv2.morphologyEx(fg_mask, cv2.MORPH_CLOSE, kernel)
            contours, _ = cv2.findContours(fg_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

            current_boxes: List[Tuple[int, int, int, int, float, float]] = []
            for cnt in contours:
                if cv2.contourArea(cnt) < self.config.min_contour_area:
                    continue
                x, y, w, h = cv2.boundingRect(cnt)
                current_boxes.append((x, y, x + w, y + h, x + w / 2.0, y + h / 2.0))

            matched_ids: Set[int] = set()
            for x1, y1, x2, y2, cx, cy in current_boxes:
                best_id = None
                best_dist = 95.0
                for tid, (px, py, _missed) in self._active_centroids.items():
                    if tid in matched_ids:
                        continue
                    dist = float(np.hypot(cx - px, cy - py))
                    if dist < best_dist:
                        best_dist = dist
                        best_id = tid

                if best_id is None:
                    best_id = self._next_track_id
                    self._next_track_id += 1

                matched_ids.add(best_id)
                self._active_centroids[best_id] = (cx, cy, 0)
                detections.append((best_id, x1, y1, x2, y2))

            for tid in list(self._active_centroids.keys()):
                if tid not in matched_ids:
                    px, py, missed = self._active_centroids[tid]
                    if missed > 12:
                        del self._active_centroids[tid]
                    else:
                        self._active_centroids[tid] = (px, py, missed + 1)

        with self._lock:
            for tid, x1, y1, x2, y2 in detections:
                cx = (x1 + x2) / 2.0
                cy = (y1 + y2) / 2.0
                coord = cx if is_vertical else cy
                curr_side = -1 if coord < line_coord else 1

                if tid in self._track_prev_side and tid not in self._counted_ids:
                    prev_side = self._track_prev_side[tid]
                    crossed = False
                    if direction in ("left-to-right", "top-to-bottom") and prev_side == -1 and curr_side == 1:
                        crossed = True
                    elif direction in ("right-to-left", "bottom-to-top") and prev_side == 1 and curr_side == -1:
                        crossed = True
                    elif direction == "both" and prev_side != curr_side:
                        crossed = True

                    if crossed:
                        self._counted_ids.add(tid)
                        self._session_buckets = len(self._counted_ids)

                self._track_prev_side[tid] = curr_side

                color = (34, 197, 94) if tid in self._counted_ids else (0, 210, 255)
                cv2.rectangle(frame, (x1, y1), (x2, y2), color, 2)
                tag = f"Bucket #{tid} OK" if tid in self._counted_ids else f"Bucket #{tid}"
                cv2.putText(
                    frame,
                    tag,
                    (x1, max(22, y1 - 8)),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.55,
                    color,
                    2,
                )

            self._active_tracks_count = len(detections)
            buckets_now = self._session_buckets

        # Draw counting line on live feed
        if is_vertical:
            cv2.line(frame, (line_coord, 0), (line_coord, height), (34, 197, 94), 3)
        else:
            cv2.line(frame, (0, line_coord), (width, line_coord), (34, 197, 94), 3)

        # Draw live bucket and paakku overlays directly on the camera feed
        cv2.rectangle(frame, (14, height - 56), (480, height - 14), (7, 15, 10), -1)
        cv2.rectangle(frame, (14, height - 56), (480, height - 14), (34, 197, 94), 2)
        cv2.putText(
            frame,
            f"BUCKETS: {buckets_now}   |   PAAKKU: {buckets_now * PAAKKU_PER_BUCKET}",
            (26, height - 28),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.72,
            (240, 253, 244),
            2,
        )
        return frame
