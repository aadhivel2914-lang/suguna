import type { CountingDirection } from '../types';

export interface TrackerConfig {
  linePosition: number; // 0.2 to 0.8
  direction: CountingDirection;
  sensitivity: number; // 15 (strict) to 55 (high sensitivity)
  minAreaPercent: number; // 0.4% to 6.0% of frame area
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

/**
 * Real-time, 100% local Computer Vision Bucket Detector & Multi-Object Tracker.
 * Pipeline:
 *   1. Adaptive background model (EMA) + RGB foreground segmentation
 *   2. Connected-component blob extraction with area & aspect-ratio filtering
 *   3. Predictive centroid + IoU matching for persistent Track IDs
 *   4. Virtual counting-zone crossing check with Set-based duplicate prevention
 */
export class BucketVisionTracker {
  private procCanvas: HTMLCanvasElement;
  private procCtx: CanvasRenderingContext2D;
  private bgModel: Float32Array | null = null;
  private tracks: Map<number, TrackedBucket> = new Map();
  private countedIds: Set<number> = new Set();
  private nextTrackId = 1;
  private framesAnalyzed = 0;
  private config: TrackerConfig;

  constructor(config: TrackerConfig) {
    this.config = { ...config };
    this.procCanvas = document.createElement('canvas');
    this.procCanvas.width = PROC_W;
    this.procCanvas.height = PROC_H;
    const ctx = this.procCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context for bucket analysis.');
    }
    this.procCtx = ctx;
  }

  public updateConfig(partial: Partial<TrackerConfig>): void {
    this.config = { ...this.config, ...partial };
  }

  public reset(): void {
    this.bgModel = null;
    this.tracks.clear();
    this.countedIds.clear();
    this.nextTrackId = 1;
    this.framesAnalyzed = 0;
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
        framesAnalyzed: this.framesAnalyzed,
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
      this.framesAnalyzed += 1;
      return {
        tracks: [],
        totalCounted: 0,
        newlyCountedIds: [],
        framesAnalyzed: this.framesAnalyzed,
      };
    }

    this.framesAnalyzed += 1;

    // Higher sensitivity slider => lower RGB difference threshold
    const diffThreshold = Math.max(18, 72 - this.config.sensitivity);
    const mask = new Uint8Array(pixelCount);

    // Build foreground mask and slowly adapt background only on background pixels
    const bgAlpha = this.framesAnalyzed < 12 ? 0.14 : 0.015;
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

    // Fast morphological closing (dilate then erode) to fill bucket interiors & drop speckles
    const cleaned = this.morphologicalClean(mask);
    const blobs = this.extractBlobs(cleaned);
    const newlyCountedIds = this.updateTracks(blobs);

    return {
      tracks: Array.from(this.tracks.values()),
      totalCounted: this.countedIds.size,
      newlyCountedIds,
      framesAnalyzed: this.framesAnalyzed,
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
    const minPixels = Math.max(24, Math.floor((totalPixels * this.config.minAreaPercent) / 100));
    const maxPixels = Math.floor(totalPixels * 0.45);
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

        // 4-connected neighbors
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
      // Buckets/crates typically fall within compact aspect ratios
      if (aspect < 0.32 || aspect > 3.1) continue;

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

  private getSide(cx: number, cy: number): -1 | 1 {
    const isVertical = this.config.direction !== 'top-to-bottom';
    const coord = isVertical ? cx : cy;
    return coord < this.config.linePosition ? -1 : 1;
  }

  private didCross(prevSide: -1 | 1, currSide: -1 | 1): boolean {
    if (prevSide === currSide) return false;
    switch (this.config.direction) {
      case 'left-to-right':
      case 'top-to-bottom':
        return prevSide === -1 && currSide === 1;
      case 'right-to-left':
        return prevSide === 1 && currSide === -1;
      case 'both':
        return true;
    }
  }

  private updateTracks(blobs: RawBlob[]): number[] {
    const matchedTrackIds = new Set<number>();
    const newlyCountedIds: number[] = [];
    const maxMatchDist = 0.16;

    // Pair blobs with existing tracks via predictive centroid distance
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

        const nextVx = (blob.cx - track.cx) * 0.6 + track.vx * 0.4;
        const nextVy = (blob.cy - track.cy) * 0.6 + track.vy * 0.4;
        const currSide = this.getSide(blob.cx, blob.cy);

        // Strict duplicate prevention: each Track ID can enter countedIds at most once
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
        if (track.trail.length > 18) {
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

    // Expire tracks that have left the frame
    for (const [id, track] of this.tracks.entries()) {
      if (!matchedTrackIds.has(id)) {
        track.missedFrames += 1;
        track.cx += track.vx * 0.5;
        track.cy += track.vy * 0.5;
        if (track.missedFrames > 10) {
          this.tracks.delete(id);
        }
      }
    }

    return newlyCountedIds;
  }
}

/**
 * Draws counting zone, direction cue, bounding boxes, Track IDs, and trails
 * onto the video preview overlay canvas.
 */
export function drawTrackingOverlay(
  canvas: HTMLCanvasElement,
  tracks: TrackedBucket[],
  config: TrackerConfig,
  totalCounted: number
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const isVertical = config.direction !== 'top-to-bottom';
  const linePx = Math.round((isVertical ? w : h) * config.linePosition);
  const zoneHalf = Math.round((isVertical ? w : h) * 0.025);

  // Translucent counting zone strip
  ctx.fillStyle = 'rgba(34, 197, 94, 0.10)';
  if (isVertical) {
    ctx.fillRect(linePx - zoneHalf, 0, zoneHalf * 2, h);
  } else {
    ctx.fillRect(0, linePx - zoneHalf, w, zoneHalf * 2);
  }

  // Primary counting line
  ctx.save();
  ctx.strokeStyle = '#22C55E';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([8, 6]);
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

  // Counting zone label
  const dirLabel =
    config.direction === 'left-to-right'
      ? 'Counting Zone →'
      : config.direction === 'right-to-left'
        ? '← Counting Zone'
        : config.direction === 'top-to-bottom'
          ? 'Counting Zone ↓'
          : 'Counting Zone ↔';

  ctx.font = '600 12px "JetBrains Mono", monospace';
  const labelWidth = ctx.measureText(dirLabel).width + 16;
  const lx = isVertical ? Math.min(w - labelWidth - 8, Math.max(8, linePx - labelWidth / 2)) : 12;
  const ly = isVertical ? 12 : Math.max(12, linePx - 30);

  ctx.fillStyle = 'rgba(7, 11, 8, 0.86)';
  ctx.fillRect(lx, ly, labelWidth, 24);
  ctx.strokeStyle = 'rgba(34, 197, 94, 0.55)';
  ctx.lineWidth = 1;
  ctx.strokeRect(lx, ly, labelWidth, 24);
  ctx.fillStyle = '#86EFAC';
  ctx.fillText(dirLabel, lx + 8, ly + 16);

  // Render active tracked buckets
  for (const track of tracks) {
    if (track.missedFrames > 2 || track.framesSeen < 2) continue;

    const bx = track.x * w;
    const by = track.y * h;
    const bw = track.w * w;
    const bh = track.h * h;
    const cx = track.cx * w;
    const cy = track.cy * h;

    const strokeColor = track.counted ? '#22C55E' : '#FACC15';
    const fillTint = track.counted ? 'rgba(34, 197, 94, 0.16)' : 'rgba(250, 204, 21, 0.10)';

    // Motion trail
    if (track.trail.length > 1) {
      ctx.beginPath();
      ctx.strokeStyle = track.counted ? 'rgba(34, 197, 94, 0.65)' : 'rgba(250, 204, 21, 0.55)';
      ctx.lineWidth = 2;
      for (let i = 0; i < track.trail.length; i++) {
        const pt = track.trail[i];
        if (i === 0) ctx.moveTo(pt.x * w, pt.y * h);
        else ctx.lineTo(pt.x * w, pt.y * h);
      }
      ctx.stroke();
    }

    // Bounding box
    ctx.fillStyle = fillTint;
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, by, bw, bh);

    // Centroid dot
    ctx.beginPath();
    ctx.fillStyle = strokeColor;
    ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
    ctx.fill();

    // Track ID Tag
    const tag = track.counted ? `ID #${track.id} ✓` : `ID #${track.id}`;
    ctx.font = '600 11px "JetBrains Mono", monospace';
    const tw = ctx.measureText(tag).width + 12;
    const tx = Math.max(4, Math.min(w - tw - 4, bx));
    const ty = Math.max(22, by - 4);

    ctx.fillStyle = track.counted ? '#15803D' : '#854D0E';
    ctx.fillRect(tx, ty - 17, tw, 18);
    ctx.fillStyle = '#F8FAFC';
    ctx.fillText(tag, tx + 6, ty - 4);
  }

  // Live HUD counter in bottom-left of video canvas
  const hudText = `Buckets: ${totalCounted}   |   Paakku: ${(totalCounted * 10).toLocaleString()}`;
  ctx.font = '600 13px "JetBrains Mono", monospace';
  const hudW = ctx.measureText(hudText).width + 24;
  ctx.fillStyle = 'rgba(7, 11, 8, 0.88)';
  ctx.fillRect(12, h - 40, hudW, 28);
  ctx.strokeStyle = 'rgba(34, 197, 94, 0.45)';
  ctx.lineWidth = 1;
  ctx.strokeRect(12, h - 40, hudW, 28);
  ctx.fillStyle = '#ECFDF5';
  ctx.fillText(hudText, 24, h - 22);
}
