"""
PaakkuCount AI - OpenCV + YOLOv8 Bucket Detection & Duplicate-Free Tracking
Configurable for custom-trained bucket weights (e.g., models/paakku_bucket_best.pt).
Uses ByteTrack/Centroid tracking + virtual counting-zone line crossing so each
bucket is counted strictly once.
"""

from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple

import cv2
import numpy as np

try:
    from ultralytics import YOLO
except ImportError:
    YOLO = None  # Falls back gracefully to OpenCV MOG2 contour tracker if ultralytics not installed


@dataclass
class DetectionConfig:
    model_path: str = "yolov8n.pt"  # Replace with custom trained weights: "models/paakku_bucket_best.pt"
    confidence_threshold: float = 0.35
    line_position_ratio: float = 0.5  # 0.2 to 0.8 of frame width (or height)
    direction: str = "left-to-right"  # left-to-right | right-to-left | top-to-bottom | both
    min_contour_area: int = 1800
    target_class_names: Tuple[str, ...] = ("bucket", "bowl", "cup", "potted plant", "vase", "bottle")


class BucketVideoCounter:
    def __init__(self, config: Optional[DetectionConfig] = None) -> None:
        self.config = config or DetectionConfig()
        self.model = None
        if YOLO is not None and Path(self.config.model_path).exists():
            self.model = YOLO(self.config.model_path)

    def process_video(
        self,
        video_path: str,
        output_annotated_path: Optional[str] = None,
    ) -> Dict[str, object]:
        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            raise ValueError(f"Could not open video file: {video_path}")

        fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        duration_seconds = total_frames / fps if fps > 0 else 0.0

        writer = None
        if output_annotated_path:
            fourcc = cv2.VideoWriter_fourcc(*"mp4v")
            writer = cv2.VideoWriter(output_annotated_path, fourcc, fps, (width, height))

        # Tracked object state: track_id -> previous side of counting line (-1 or +1)
        track_prev_side: Dict[int, int] = {}
        counted_ids: Set[int] = set()

        # Fallback OpenCV motion + centroid tracker state when custom YOLO weights are absent
        bg_subtractor = cv2.createBackgroundSubtractorMOG2(history=200, varThreshold=40, detectShadows=False)
        next_track_id = 1
        active_centroids: Dict[int, Tuple[float, float, int]] = {}  # id -> (cx, cy, missed_frames)

        is_vertical_line = self.config.direction in ("left-to-right", "right-to-left", "both")
        line_coord = int((width if is_vertical_line else height) * self.config.line_position_ratio)

        frame_idx = 0
        try:
            while True:
                ret, frame = cap.read()
                if not ret:
                    break
                frame_idx += 1

                detections: List[Tuple[int, int, int, int, int]] = []  # (track_id, x1, y1, x2, y2)

                if self.model is not None:
                    # YOLOv8 built-in ByteTrack multi-object tracking
                    results = self.model.track(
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
                            # If using custom single-class bucket model, accept all classes
                            if len(names) > 1 and label not in self.config.target_class_names:
                                continue
                            x1, y1, x2, y2 = map(int, box)
                            detections.append((int(tid), x1, y1, x2, y2))
                else:
                    # OpenCV foreground contour + nearest-centroid tracker (zero external weights)
                    fg_mask = bg_subtractor.apply(frame)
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

                    # Match current centroids to active tracks
                    matched_ids: Set[int] = set()
                    for x1, y1, x2, y2, cx, cy in current_boxes:
                        best_id = None
                        best_dist = 85.0
                        for tid, (px, py, _missed) in active_centroids.items():
                            if tid in matched_ids:
                                continue
                            dist = float(np.hypot(cx - px, cy - py))
                            if dist < best_dist:
                                best_dist = dist
                                best_id = tid

                        if best_id is None:
                            best_id = next_track_id
                            next_track_id += 1

                        matched_ids.add(best_id)
                        active_centroids[best_id] = (cx, cy, 0)
                        detections.append((best_id, x1, y1, x2, y2))

                    # Expire disappeared tracks
                    for tid in list(active_centroids.keys()):
                        if tid not in matched_ids:
                            px, py, missed = active_centroids[tid]
                            if missed > 12:
                                del active_centroids[tid]
                            else:
                                active_centroids[tid] = (px, py, missed + 1)

                # Evaluate counting-zone crossing with strict duplicate prevention
                for tid, x1, y1, x2, y2 in detections:
                    cx = (x1 + x2) / 2.0
                    cy = (y1 + y2) / 2.0
                    coord = cx if is_vertical_line else cy
                    curr_side = -1 if coord < line_coord else 1

                    if tid in track_prev_side and tid not in counted_ids:
                        prev_side = track_prev_side[tid]
                        crossed = False
                        if self.config.direction == "left-to-right" and prev_side == -1 and curr_side == 1:
                            crossed = True
                        elif self.config.direction == "right-to-left" and prev_side == 1 and curr_side == -1:
                            crossed = True
                        elif self.config.direction == "top-to-bottom" and prev_side == -1 and curr_side == 1:
                            crossed = True
                        elif self.config.direction == "both" and prev_side != curr_side:
                            crossed = True

                        if crossed:
                            counted_ids.add(tid)

                    track_prev_side[tid] = curr_side

                    if writer is not None:
                        color = (34, 197, 94) if tid in counted_ids else (163, 230, 53)
                        cv2.rectangle(frame, (x1, y1), (x2, y2), color, 2)
                        cv2.putText(
                            frame,
                            f"Bucket #{tid}",
                            (x1, max(18, y1 - 6)),
                            cv2.FONT_HERSHEY_SIMPLEX,
                            0.55,
                            color,
                            2,
                        )

                if writer is not None:
                    if is_vertical_line:
                        cv2.line(frame, (line_coord, 0), (line_coord, height), (34, 197, 94), 2)
                    else:
                        cv2.line(frame, (0, line_coord), (width, line_coord), (34, 197, 94), 2)
                    cv2.putText(
                        frame,
                        f"Buckets: {len(counted_ids)} | Paakku: {len(counted_ids) * 10}",
                        (18, 36),
                        cv2.FONT_HERSHEY_SIMPLEX,
                        0.85,
                        (240, 253, 244),
                        2,
                    )
                    writer.write(frame)
        finally:
            cap.release()
            if writer is not None:
                writer.release()

        bucket_count = len(counted_ids)
        return {
            "aiBucketCount": bucket_count,
            "paakkuCount": bucket_count * 10,
            "framesProcessed": frame_idx,
            "durationSeconds": round(duration_seconds, 1),
            "engine": "yolov8-bytetrack" if self.model is not None else "opencv-mog2-centroid",
        }
