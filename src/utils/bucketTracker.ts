import { PAAKKU_PER_BUCKET, type CountingDirection } from '../types';

export interface TrackerConfig {
  linePosition: number; // 0.2 to 0.8
  direction: CountingDirection;
  sensitivity: number; // 15 (strict) to 55 (high sensitivity)
  minAreaPercent: number; // 0.5% to 8.0% of frame area
}

export interface TrackedBucket {
  id: number;
  x: number; // normalized 0..1
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  vx: number;
  vy: number;
  prevSide: -1 | 1;
  counted: boolean;
  framesSeen: number;
  missedFrames: number;
  trail: Array<{ x: number; y: number }>;
}

export interface FrameAnalysisResult {
  tracks: TrackedBucket[];
  totalCounted: number;
  newlyCountedIds: number[];
  framesAnalyzed: number;
  warmingUp: boolean;
}

interface RawBlob {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  area: number;
}

const PROC_W = 240;
const PROC_H = 135;
const WARMUP_FRAMES = 14;

/**
 * Real-time local Computer Vision Bucket Detector & Multi-Object Tracker
 * designed for live webcam streams.
 *
 * Pipeline:
 *   1. Adaptive background model (EMA) + foreground segmentation
 *   2. Morphological noise cleanup + 4-connected component bounding boxes
 *   3. Predictive centroid tracking assigning persistent Track IDs
 *   4. Directed counting-line crossing check with Set-based duplicate prevention
 */
export class BucketVisionTracker {
  private procCanvas: HTMLCanvasElement;
  private procCtx: CanvasRenderingContext2D;
  private bgModel: Float32Array | null = null;
  private tracks: Map<number, TrackedBucket> = new Map();
  private countedIds: Set<number> = new Set();
  private nextTrackId = 1;
  private bgFrames = 0;
  private totalFrames = 0;
  private config: TrackerConfig;

  constructor(config: TrackerConfig) {
    this.config = { ...config };
    this.procCanvas = document.createElement('canvas');
    this.procCanvas.width = PROC_W;
    this.procCanvas.height = PROC_H;
    const ctx = this.procCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context for live camera detection.');
    }
    this.procCtx = ctx;
  }

  public updateConfig(partial: Partial<TrackerConfig>): void {
    this.config = { ...this.config, ...partial };
  }

  /** Resets everything including current session counted buckets (for Refresh Count). */
  public resetAll(): void {
    this.bgModel = null;
    this.tracks.clear();
    this.countedIds.clear();
    this.nextTrackId = 1;
    this.bgFrames = 0;
    this.totalFrames = 0;
  }

  /** Re-learns background illumination without resetting the current session bucket count. */
  public recalibrateBackground(): void {
    this.bgModel = null;
    this.tracks.clear();
    this.bgFrames = 0;
  }

  public getTotalCounted(): number {
    return this.countedIds.size;
  }

  public processFrame(video: HTMLVideoElement): FrameAnalysisResult {
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return {
        tracks: Array.from(this.tracks.values()),
        totalCounted: this.countedIds.size,
        newlyCountedIds: [],
        framesAnalyzed: this.totalFrames,
        warmingUp: this.bgFrames < WARMUP_FRAMES,
      };
    }

    this.procCtx.drawImage(video, 0, 0, PROC_W, PROC_H);
    const frameData = this.procCtx.getImageData(0, 0, PROC_W, PROC_H).data;
    const pixelCount = PROC_W * PROC_H;

    if (!this.bgModel) {
      this.bgModel = new Float32Array(pixelCount * 3);
      for (let i = 0; i < pixelCount; i++) {
        this.bgModel[i * 3] = frameData[i * 4];
        this.bgModel[i * 3 + 1] = frameData[i * 4 + 1];
        this.bgModel[i * 3 + 2] = frameData[i * 4 + 2];
      }
      this.bgFrames = 1;
      this.totalFrames += 1;
      return {
        tracks: [],
        totalCounted: this.countedIds.size,
        newlyCountedIds: [],
        framesAnalyzed: this.totalFrames,
        warmingUp: true,
      };
    }

    this.bgFrames += 1;
    this.totalFrames += 1;

    // Warm up background model during the first ~0.5s after camera start/recalibration
    if (this.bgFrames < WARMUP_FRAMES) {
      const warmupAlpha = 0.18;
      for (let i = 0; i < pixelCount; i++) {
        this.bgModel[i * 3] += (frameData[i * 4] - this.bgModel[i * 3]) * warmupAlpha;
        this.bgModel[i * 3 + 1] +=
          (frameData[i * 4 + 1] - this.bgModel[i * 3 + 1]) * warmupAlpha;
        this.bgModel[i * 3 + 2] +=
          (frameData[i * 4 + 2] - this.bgModel[i * 3 + 2]) * warmupAlpha;
      }
      return {
        tracks: [],
        totalCounted: this.countedIds.size,
        newlyCountedIds: [],
        framesAnalyzed: this.totalFrames,
        warmingUp: true,
      };
    }

    const diffThreshold = Math.max(18, 72 - this.config.sensitivity);
    const mask = new Uint8Array(pixelCount);
    const bgAlpha = 0.012;

    for (let i = 0; i < pixelCount; i++) {
      const r = frameData[i * 4];
      const g = frameData[i * 4 + 1];
      const b = frameData[i * 4 + 2];

      const br = this.bgModel[i * 3];
      const bg = this.bgModel[i * 3 + 1];
      const bb = this.bgModel[i * 3 + 2];

      const dist = (Math.abs(r - br) + Math.abs(g - bg) + Math.abs(b - bb)) / 3;
      if (dist > diffThreshold) {
        mask[i] = 1;
      } else {
        this.bgModel[i * 3] = br + (r - br) * bgAlpha;
        this.bgModel[i * 3 + 1] = bg + (g - bg) * bgAlpha;
        this.bgModel[i * 3 + 2] = bb + (b - bb) * bgAlpha;
      }
    }

    const cleaned = this.morphologicalClean(mask);
    const blobs = this.extractBlobs(cleaned);
    const newlyCountedIds = this.updateTracks(blobs);

    return {
      tracks: Array.from(this.tracks.values()),
      totalCounted: this.countedIds.size,
      newlyCountedIds,
      framesAnalyzed: this.totalFrames,
      warmingUp: false,
    };
  }

  private morphologicalClean(src: Uint8Array): Uint8Array {
    const dilated = new Uint8Array(src.length);
    for (let y = 1; y < PROC_H - 1; y++) {
      const row = y * PROC_W;
      for (let x = 1; x < PROC_W - 1; x++) {
        const idx = row + x;
        if (
          src[idx] ||
          src[idx - 1] ||
          src[idx + 1] ||
          src[idx - PROC_W] ||
          src[idx + PROC_W]
        ) {
          dilated[idx] = 1;
        }
      }
    }

    const eroded = new Uint8Array(src.length);
    for (let y = 1; y < PROC_H - 1; y++) {
      const row = y * PROC_W;
      for (let x = 1; x < PROC_W - 1; x++) {
        const idx = row + x;
        if (
          dilated[idx] &&
          dilated[idx - 1] &&
          dilated[idx + 1] &&
          dilated[idx - PROC_W] &&
          dilated[idx + PROC_W]
        ) {
          eroded[idx] = 1;
        }
      }
    }
    return eroded;
  }

  private extractBlobs(mask: Uint8Array): RawBlob[] {
    const visited = new Uint8Array(mask.length);
    const queue = new Int32Array(mask.length);
    const totalPixels = PROC_W * PROC_H;
    const minPixels = Math.max(
      28,
      Math.floor((totalPixels * this.config.minAreaPercent) / 100)
    );
    const maxPixels = Math.floor(totalPixels * 0.55);
    const blobs: RawBlob[] = [];

    for (let i = 0; i < mask.length; i++) {
      if (mask[i] === 0 || visited[i] === 1) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = i;
      visited[i] = 1;

      let minX = PROC_W;
      let maxX = 0;
      let minY = PROC_H;
      let maxY = 0;
      let area = 0;

      while (head < tail) {
        const curr = queue[head++];
        const cx = curr % PROC_W;
        const cy = (curr - cx) / PROC_W;
        area += 1;

        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        if (cx > 0) {
          const n = curr - 1;
          if (mask[n] === 1 && visited[n] === 0) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (cx < PROC_W - 1) {
          const n = curr + 1;
          if (mask[n] === 1 && visited[n] === 0) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (cy > 0) {
          const n = curr - PROC_W;
          if (mask[n] === 1 && visited[n] === 0) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (cy < PROC_H - 1) {
          const n = curr + PROC_W;
          if (mask[n] === 1 && visited[n] === 0) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
      }

      if (area < minPixels || area > maxPixels) continue;

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const aspect = bw / bh;
      if (aspect < 0.3 || aspect > 3.2) continue;

      blobs.push({
        x: minX / PROC_W,
        y: minY / PROC_H,
        w: bw / PROC_W,
        h: bh / PROC_H,
        cx: (minX + bw / 2) / PROC_W,
        cy: (minY + bh / 2) / PROC_H,
        area,
      });
    }

    return blobs;
  }

  private isVerticalLine(): boolean {
    return (
      this.config.direction === 'left-to-right' ||
      this.config.direction === 'right-to-left' ||
      this.config.direction === 'both'
    );
  }

  private getSide(cx: number, cy: number): -1 | 1 {
    const coord = this.isVerticalLine() ? cx : cy;
    return coord < this.config.linePosition ? -1 : 1;
  }

  private didCross(prevSide: -1 | 1, currSide: -1 | 1): boolean {
    if (prevSide === currSide) return false;
    switch (this.config.direction) {
      case 'left-to-right':
      case 'top-to-bottom':
        return prevSide === -1 && currSide === 1;
      case 'right-to-left':
      case 'bottom-to-top':
        return prevSide === 1 && currSide === -1;
      case 'both':
        return true;
    }
  }

  private updateTracks(blobs: RawBlob[]): number[] {
    const matchedTrackIds = new Set<number>();
    const newlyCountedIds: number[] = [];
    const maxMatchDist = 0.19;

    for (const blob of blobs) {
      let bestId: number | null = null;
      let bestScore = maxMatchDist;

      for (const track of this.tracks.values()) {
        if (matchedTrackIds.has(track.id)) continue;
        const predX = track.cx + track.vx;
        const predY = track.cy + track.vy;
        const dist = Math.hypot(blob.cx - predX, blob.cy - predY);
        if (dist < bestScore) {
          bestScore = dist;
          bestId = track.id;
        }
      }

      if (bestId !== null) {
        const track = this.tracks.get(bestId)!;
        matchedTrackIds.add(bestId);

        const nextVx = (blob.cx - track.cx) * 0.55 + track.vx * 0.45;
        const nextVy = (blob.cy - track.cy) * 0.55 + track.vy * 0.45;
        const currSide = this.getSide(blob.cx, blob.cy);

        // Count strictly once per Track ID when crossing in the configured direction
        if (
          !track.counted &&
          !this.countedIds.has(track.id) &&
          track.framesSeen >= 2 &&
          this.didCross(track.prevSide, currSide)
        ) {
          track.counted = true;
          this.countedIds.add(track.id);
          newlyCountedIds.push(track.id);
        }

        track.x = blob.x;
        track.y = blob.y;
        track.w = blob.w;
        track.h = blob.h;
        track.cx = blob.cx;
        track.cy = blob.cy;
        track.vx = nextVx;
        track.vy = nextVy;
        track.prevSide = currSide;
        track.framesSeen += 1;
        track.missedFrames = 0;
        track.trail.push({ x: blob.cx, y: blob.cy });
        if (track.trail.length > 20) {
          track.trail.shift();
        }
      } else {
        const id = this.nextTrackId++;
        const side = this.getSide(blob.cx, blob.cy);
        this.tracks.set(id, {
          id,
          x: blob.x,
          y: blob.y,
          w: blob.w,
          h: blob.h,
          cx: blob.cx,
          cy: blob.cy,
          vx: 0,
          vy: 0,
          prevSide: side,
          counted: false,
          framesSeen: 1,
          missedFrames: 0,
          trail: [{ x: blob.cx, y: blob.cy }],
        });
        matchedTrackIds.add(id);
      }
    }

    for (const [id, track] of this.tracks.entries()) {
      if (!matchedTrackIds.has(id)) {
        track.missedFrames += 1;
        track.cx += track.vx * 0.5;
        track.cy += track.vy * 0.5;
        if (track.missedFrames > 12) {
          this.tracks.delete(id);
        }
      }
    }

    return newlyCountedIds;
  }
}

/**
 * Renders the counting line/zone, live bounding boxes, Track IDs, trails,
 * detection status, and bucket / paakku counter overlays directly onto the webcam canvas.
 */
export function drawLiveCameraOverlay(
  canvas: HTMLCanvasElement,
  tracks: TrackedBucket[],
  config: TrackerConfig,
  sessionBuckets: number,
  statusText: string,
  flashCrossing: boolean
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const isVertical =
    config.direction === 'left-to-right' ||
    config.direction === 'right-to-left' ||
    config.direction === 'both';

  const linePx = Math.round((isVertical ? w : h) * config.linePosition);
  const zoneHalf = Math.round((isVertical ? w : h) * 0.024);

  // Counting zone band
  ctx.fillStyle = flashCrossing
    ? 'rgba(34, 197, 94, 0.28)'
    : 'rgba(34, 197, 94, 0.11)';
  if (isVertical) {
    ctx.fillRect(linePx - zoneHalf, 0, zoneHalf * 2, h);
  } else {
    ctx.fillRect(0, linePx - zoneHalf, w, zoneHalf * 2);
  }

  // Dashed counting line
  ctx.save();
  ctx.strokeStyle = flashCrossing ? '#86EFAC' : '#22C55E';
  ctx.lineWidth = flashCrossing ? 3.5 : 2.5;
  ctx.setLineDash([10, 6]);
  ctx.beginPath();
  if (isVertical) {
    ctx.moveTo(linePx, 0);
    ctx.lineTo(linePx, h);
  } else {
    ctx.moveTo(0, linePx);
    ctx.lineTo(w, linePx);
  }
  ctx.stroke();
  ctx.restore();

  // Counting direction label near the line
  const dirLabel =
    config.direction === 'left-to-right'
      ? 'COUNT LINE →'
      : config.direction === 'right-to-left'
        ? '← COUNT LINE'
        : config.direction === 'top-to-bottom'
          ? 'COUNT LINE ↓'
          : config.direction === 'bottom-to-top'
            ? 'COUNT LINE ↑'
            : 'COUNT LINE ↔';

  ctx.font = '600 12px "JetBrains Mono", monospace';
  const dirW = ctx.measureText(dirLabel).width + 16;
  const dirX = isVertical
    ? Math.min(w - dirW - 10, Math.max(10, linePx - dirW / 2))
    : w - dirW - 14;
  const dirY = isVertical ? 14 : Math.max(14, linePx - 30);

  ctx.fillStyle = 'rgba(7, 11, 8, 0.86)';
  ctx.fillRect(dirX, dirY, dirW, 24);
  ctx.strokeStyle = 'rgba(34, 197, 94, 0.6)';
  ctx.lineWidth = 1;
  ctx.strokeRect(dirX, dirY, dirW, 24);
  ctx.fillStyle = '#86EFAC';
  ctx.fillText(dirLabel, dirX + 8, dirY + 16);

  // Detected bucket bounding boxes & trails
  for (const track of tracks) {
    if (track.missedFrames > 2 || track.framesSeen < 2) continue;

    const bx = track.x * w;
    const by = track.y * h;
    const bw = track.w * w;
    const bh = track.h * h;
    const cx = track.cx * w;
    const cy = track.cy * h;

    const strokeColor = track.counted ? '#22C55E' : '#FACC15';
    const fillTint = track.counted
      ? 'rgba(34, 197, 94, 0.16)'
      : 'rgba(250, 204, 21, 0.10)';

    if (track.trail.length > 1) {
      ctx.beginPath();
      ctx.strokeStyle = track.counted
        ? 'rgba(34, 197, 94, 0.7)'
        : 'rgba(250, 204, 21, 0.6)';
      ctx.lineWidth = 2;
      for (let i = 0; i < track.trail.length; i++) {
        const pt = track.trail[i];
        if (i === 0) ctx.moveTo(pt.x * w, pt.y * h);
        else ctx.lineTo(pt.x * w, pt.y * h);
      }
      ctx.stroke();
    }

    ctx.fillStyle = fillTint;
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, by, bw, bh);

    ctx.beginPath();
    ctx.fillStyle = strokeColor;
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fill();

    const tag = track.counted ? `Bucket #${track.id} ✓` : `Bucket #${track.id}`;
    ctx.font = '600 11px "JetBrains Mono", monospace';
    const tw = ctx.measureText(tag).width + 12;
    const tx = Math.max(4, Math.min(w - tw - 4, bx));
    const ty = Math.max(22, by - 4);

    ctx.fillStyle = track.counted ? '#15803D' : '#854D0E';
    ctx.fillRect(tx, ty - 18, tw, 18);
    ctx.fillStyle = '#F8FAFC';
    ctx.fillText(tag, tx + 6, ty - 5);
  }

  // Top-left live detection status banner
  ctx.font = '600 12px "JetBrains Mono", monospace';
  const stW = ctx.measureText(statusText).width + 20;
  ctx.fillStyle = 'rgba(7, 11, 8, 0.86)';
  ctx.fillRect(14, 14, stW, 26);
  ctx.strokeStyle = 'rgba(134, 239, 172, 0.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(14, 14, stW, 26);
  ctx.fillStyle = '#DCFCE7';
  ctx.fillText(statusText, 24, 31);

  // Bottom-left Live Bucket & Paakku Counter Overlay directly on camera screen
  const paakkuQty = sessionBuckets * PAAKKU_PER_BUCKET;
  const bucketOverlay = `BUCKETS: ${sessionBuckets.toLocaleString()}`;
  const paakkuOverlay = `PAAKKU KANNU: ${paakkuQty.toLocaleString()}`;

  ctx.font = '700 15px "JetBrains Mono", monospace';
  const bW = ctx.measureText(bucketOverlay).width + 24;
  const pW = ctx.measureText(paakkuOverlay).width + 24;

  // Bucket overlay card
  ctx.fillStyle = 'rgba(7, 11, 8, 0.90)';
  ctx.fillRect(14, h - 50, bW, 36);
  ctx.strokeStyle = 'rgba(34, 197, 94, 0.55)';
  ctx.lineWidth = 1.25;
  ctx.strokeRect(14, h - 50, bW, 36);
  ctx.fillStyle = '#F3FAF5';
  ctx.fillText(bucketOverlay, 26, h - 27);

  // Paakku overlay card
  const px = 14 + bW + 10;
  ctx.fillStyle = 'rgba(10, 26, 16, 0.92)';
  ctx.fillRect(px, h - 50, pW, 36);
  ctx.strokeStyle = 'rgba(34, 197, 94, 0.75)';
  ctx.lineWidth = 1.25;
  ctx.strokeRect(px, h - 50, pW, 36);
  ctx.fillStyle = '#4ADE80';
  ctx.fillText(paakkuOverlay, px + 12, h - 27);
}
