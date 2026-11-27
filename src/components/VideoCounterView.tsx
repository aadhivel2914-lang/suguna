import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Film,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  PAAKKU_PER_BUCKET,
  type ActiveSessionDraft,
  type CountingDirection,
  type DashboardData,
} from '../types';
import {
  BucketVisionTracker,
  drawTrackingOverlay,
  type TrackerConfig,
} from '../utils/bucketTracker';
import { generateSampleBucketVideo } from '../utils/sampleVideoGenerator';
import { AnimatedNumber } from './AnimatedNumber';

interface VideoCounterViewProps {
  draft: ActiveSessionDraft;
  dashboard: DashboardData | null;
  onUpdateDraft: (updater: (prev: ActiveSessionDraft) => ActiveSessionDraft) => void;
  onRefreshCurrentCount: () => void;
  onConfirmSession: (payload: {
    videoFilename: string;
    aiBucketCount: number;
    correctedBucketCount: number | null;
    durationSeconds: number;
    notes: string;
  }) => Promise<number>;
}

const ACCEPTED_EXTENSIONS = ['.mp4', '.mov', '.avi', '.webm'];

export function VideoCounterView({
  draft,
  dashboard,
  onUpdateDraft,
  onRefreshCurrentCount,
  onConfirmSession,
}: VideoCounterViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const trackerRef = useRef<BucketVisionTracker | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastProcessTimeRef = useRef<number>(-1);

  const [config, setConfig] = useState<TrackerConfig>({
    linePosition: 0.52,
    direction: 'left-to-right',
    sensitivity: 36,
    minAreaPercent: 0.9,
  });
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 2>(1);
  const [isDragging, setIsDragging] = useState(false);
  const [generatingSample, setGeneratingSample] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const finalBucketCount =
    draft.manualOverride !== null ? draft.manualOverride : draft.aiBucketCount;
  const paakkuCount = finalBucketCount * PAAKKU_PER_BUCKET;
  const isManuallyCorrected =
    draft.manualOverride !== null && draft.manualOverride !== draft.aiBucketCount;

  // Keep tracker config synced
  useEffect(() => {
    if (trackerRef.current) {
      trackerRef.current.updateConfig(config);
    }
    // Redraw counting line immediately when paused or ready
    if (overlayRef.current && videoRef.current && draft.status !== 'processing') {
      drawTrackingOverlay(overlayRef.current, [], config, draft.aiBucketCount);
    }
  }, [config, draft.status, draft.aiBucketCount]);

  // Keep video playback speed synced
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackSpeed;
    }
  }, [playbackSpeed]);

  // Clean up animation frame on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const stopAnalysisLoop = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  const handleSelectedFile = (file: File) => {
    stopAnalysisLoop();
    setSaveError(null);

    const lower = file.name.toLowerCase();
    const validExt = ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
    if (!validExt) {
      onUpdateDraft((prev) => ({
        ...prev,
        status: 'error',
        errorMessage: `Unsupported file "${file.name}". Please upload an MP4, MOV, or AVI video.`,
      }));
      return;
    }

    if (file.size === 0) {
      onUpdateDraft((prev) => ({
        ...prev,
        status: 'error',
        errorMessage: 'The selected video file is empty (0 bytes).',
      }));
      return;
    }

    if (draft.videoUrl) {
      URL.revokeObjectURL(draft.videoUrl);
    }

    const url = URL.createObjectURL(file);
    trackerRef.current?.reset();
    lastProcessTimeRef.current = -1;

    onUpdateDraft(() => ({
      videoUrl: url,
      videoFilename: file.name,
      videoDuration: 0,
      isSampleVideo: false,
      status: 'ready',
      progress: 0,
      aiBucketCount: 0,
      manualOverride: null,
      notes: '',
      errorMessage: null,
      trackedActiveCount: 0,
      framesAnalyzed: 0,
      confirmedSessionNumber: null,
    }));
  };

  const handleGenerateSample = async (count: number) => {
    if (generatingSample !== null) return;
    stopAnalysisLoop();
    setSaveError(null);
    setGeneratingSample(count);

    try {
      const { blobUrl, filename } = await generateSampleBucketVideo(count);
      if (draft.videoUrl) {
        URL.revokeObjectURL(draft.videoUrl);
      }
      trackerRef.current?.reset();
      lastProcessTimeRef.current = -1;

      onUpdateDraft(() => ({
        videoUrl: blobUrl,
        videoFilename: filename,
        videoDuration: 0,
        isSampleVideo: true,
        status: 'ready',
        progress: 0,
        aiBucketCount: 0,
        manualOverride: null,
        notes: `Shop floor sample (${count} buckets)`,
        errorMessage: null,
        trackedActiveCount: 0,
        framesAnalyzed: 0,
        confirmedSessionNumber: null,
      }));
    } catch (err) {
      onUpdateDraft((prev) => ({
        ...prev,
        status: 'error',
        errorMessage:
          err instanceof Error ? err.message : 'Unable to generate sample test video.',
      }));
    } finally {
      setGeneratingSample(null);
    }
  };

  const handleVideoLoadedMetadata = () => {
    const video = videoRef.current;
    const canvas = overlayRef.current;
    if (!video || !canvas) return;

    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 360;
    drawTrackingOverlay(canvas, [], config, 0);

    onUpdateDraft((prev) => ({
      ...prev,
      videoDuration: Number.isFinite(video.duration) ? video.duration : 0,
      errorMessage: null,
    }));
  };

  const handleVideoError = () => {
    stopAnalysisLoop();
    const isAvi = draft.videoFilename.toLowerCase().endsWith('.avi');
    onUpdateDraft((prev) => ({
      ...prev,
      status: 'error',
      errorMessage: isAvi
        ? 'Your browser cannot decode this AVI video codec natively. Convert it to MP4 (H.264), process it with the included local Python OpenCV/Flask backend, or enter the verified bucket count manually on the right.'
        : 'Video playback failed because the file is corrupted or uses an unsupported codec. You can upload an H.264 MP4/MOV or enter a manual count.',
    }));
  };

  const startOrResumeCounting = async (fromStart: boolean) => {
    const video = videoRef.current;
    const canvas = overlayRef.current;
    if (!video || !canvas || !draft.videoUrl) return;

    setSaveError(null);
    stopAnalysisLoop();

    if (!trackerRef.current) {
      trackerRef.current = new BucketVisionTracker(config);
    }

    if (fromStart || video.ended || draft.status === 'completed') {
      trackerRef.current.reset();
      trackerRef.current.updateConfig(config);
      video.currentTime = 0;
      lastProcessTimeRef.current = -1;
      onUpdateDraft((prev) => ({
        ...prev,
        aiBucketCount: 0,
        manualOverride: null,
        progress: 0,
        trackedActiveCount: 0,
        framesAnalyzed: 0,
        confirmedSessionNumber: null,
        status: 'processing',
        errorMessage: null,
      }));
    } else {
      onUpdateDraft((prev) => ({
        ...prev,
        status: 'processing',
        errorMessage: null,
      }));
    }

    video.playbackRate = playbackSpeed;

    try {
      await video.play();
    } catch {
      onUpdateDraft((prev) => ({
        ...prev,
        status: 'error',
        errorMessage: 'Unable to start video playback. Click "Start AI Counting" again or verify the video codec.',
      }));
      return;
    }

    const step = () => {
      const v = videoRef.current;
      const c = overlayRef.current;
      const tracker = trackerRef.current;
      if (!v || !c || !tracker) return;

      if (v.ended) {
        const finalAi = tracker.getTotalCounted();
        drawTrackingOverlay(c, [], config, finalAi);
        onUpdateDraft((prev) => ({
          ...prev,
          status: 'completed',
          progress: 100,
          aiBucketCount: finalAi,
          trackedActiveCount: 0,
        }));
        rafRef.current = null;
        return;
      }

      if (v.paused) {
        rafRef.current = null;
        return;
      }

      if (v.currentTime !== lastProcessTimeRef.current) {
        lastProcessTimeRef.current = v.currentTime;
        const result = tracker.processFrame(v);
        drawTrackingOverlay(c, result.tracks, config, result.totalCounted);

        const pct =
          v.duration && Number.isFinite(v.duration) && v.duration > 0
            ? Math.min(99, (v.currentTime / v.duration) * 100)
            : 0;

        onUpdateDraft((prev) => ({
          ...prev,
          progress: pct,
          aiBucketCount: result.totalCounted,
          trackedActiveCount: result.tracks.filter((t) => t.missedFrames <= 2).length,
          framesAnalyzed: result.framesAnalyzed,
        }));
      }

      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
  };

  const pauseCounting = () => {
    stopAnalysisLoop();
    videoRef.current?.pause();
    onUpdateDraft((prev) => ({
      ...prev,
      status: prev.progress >= 99 ? 'completed' : 'ready',
    }));
  };

  const handleAdjustManualCount = (nextVal: number) => {
    const clamped = Math.max(0, Math.min(1_000_000, Math.round(nextVal)));
    onUpdateDraft((prev) => ({
      ...prev,
      manualOverride: clamped === prev.aiBucketCount ? null : clamped,
      confirmedSessionNumber: null,
    }));
  };

  const handleConfirm = async () => {
    setSaveError(null);
    setSaving(true);
    try {
      const sessionNum = await onConfirmSession({
        videoFilename: draft.videoFilename || 'manual_session_entry.mp4',
        aiBucketCount: draft.aiBucketCount,
        correctedBucketCount: isManuallyCorrected ? finalBucketCount : null,
        durationSeconds: draft.videoDuration,
        notes: draft.notes,
      });
      onUpdateDraft((prev) => ({
        ...prev,
        confirmedSessionNumber: sessionNum,
      }));
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Failed to save counting session.'
      );
    } finally {
      setSaving(false);
    }
  };

  const projectedTotalBuckets =
    (dashboard?.totals.totalBuckets ?? 0) +
    (draft.confirmedSessionNumber !== null ? 0 : finalBucketCount);
  const projectedTotalPaakku = projectedTotalBuckets * PAAKKU_PER_BUCKET;

  return (
    <div className="space-y-6">
      {/* Top Workbench Action Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E3124] bg-[#0D1510] px-5 py-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".mp4,.mov,.avi,.webm,video/mp4,video/quicktime,video/x-msvideo,video/webm"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleSelectedFile(file);
              e.target.value = '';
            }}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
          >
            <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Upload Video</span>
          </button>

          <button
            type="button"
            disabled={generatingSample !== null}
            onClick={() => handleGenerateSample(12)}
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-[#24392A] bg-[#121F17] px-3.5 py-2 text-xs font-medium text-[#D5E6DA] transition-colors hover:bg-[#192B20] disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            <span>
              {generatingSample === 12 ? 'Generating Video...' : 'Test Sample (12 Buckets)'}
            </span>
          </button>

          <button
            type="button"
            disabled={generatingSample !== null}
            onClick={() => handleGenerateSample(25)}
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-[#24392A] bg-[#121F17] px-3.5 py-2 text-xs font-medium text-[#D5E6DA] transition-colors hover:bg-[#192B20] disabled:opacity-50"
          >
            <Film className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            <span>
              {generatingSample === 25 ? 'Generating Video...' : 'Test Sample (25 Buckets)'}
            </span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            stopAnalysisLoop();
            videoRef.current?.pause();
            trackerRef.current?.reset();
            onRefreshCurrentCount();
          }}
          className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-[#2A4232] bg-transparent px-4 py-2 text-xs font-semibold text-[#D5E6DA] transition-colors hover:bg-[#15241B] focus-visible:outline-2 focus-visible:outline-emerald-500"
        >
          <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Refresh Count / Start New Count</span>
        </button>
      </div>

      {/* Main 2-Column Detection & Verification Workspace */}
      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
        {/* Left: Video Preview & Computer Vision Tracking Canvas */}
        <section className="flex flex-col overflow-hidden rounded-xl border border-[#1E3124] bg-[#0D1510] lg:col-span-8">
          {/* Video Header Metadata */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1A2B20] px-5 py-3.5">
            <div className="min-w-0">
              <h2 className="truncate font-display text-sm font-semibold text-[#F0F7F2]">
                {draft.videoFilename || 'Video Inspection Viewport'}
              </h2>
              <p className="mt-0.5 text-xs text-[#7E9887]">
                <span>Supported: MP4, MOV, AVI</span>
                <span className="mx-2 text-[#35523E]" aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {draft.framesAnalyzed > 0
                    ? `${draft.framesAnalyzed} frames scanned · ${draft.trackedActiveCount} active tracks`
                    : 'Local computer vision tracker ready'}
                </span>
              </p>
            </div>

            {draft.videoUrl && (
              <div className="flex items-center gap-1 rounded-lg bg-[#080E0A] p-1 border border-[#1A2B20]">
                <button
                  type="button"
                  onClick={() => setPlaybackSpeed(1)}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    playbackSpeed === 1
                      ? 'bg-[#192C20] text-[#F0F7F2]'
                      : 'text-[#849D8C] hover:text-[#D5E6DA]'
                  }`}
                >
                  1x Live
                </button>
                <button
                  type="button"
                  onClick={() => setPlaybackSpeed(2)}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    playbackSpeed === 2
                      ? 'bg-[#192C20] text-[#F0F7F2]'
                      : 'text-[#849D8C] hover:text-[#D5E6DA]'
                  }`}
                >
                  2x Fast
                </button>
              </div>
            )}
          </div>

          {/* Viewport Container */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) handleSelectedFile(file);
            }}
            className={`relative flex aspect-video w-full items-center justify-center overflow-hidden bg-[#060907] transition-colors ${
              isDragging ? 'ring-2 ring-inset ring-emerald-500' : ''
            }`}
          >
            {!draft.videoUrl ? (
              <div className="relative flex h-full w-full flex-col items-center justify-center p-6 text-center">
                <img
                  src="/src/assets/images/arecanut_buckets_reference_1795751447310.jpg"
                  alt="Arecanut harvest buckets on shop floor"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 h-full w-full object-cover opacity-20"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#070B08] via-[#070B08]/75 to-[#070B08]/60" />

                <div className="relative z-10 max-w-md">
                  <Upload className="mx-auto h-9 w-9 text-emerald-400" aria-hidden="true" />
                  <h3 className="mt-3 font-display text-lg font-semibold text-[#F0F7F2]">
                    Drop Shop Video Here to Count Buckets
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-[#9DB4A4]">
                    Upload an MP4, MOV, or AVI recording of buckets passing your counting area, or click a Test Sample button above to verify the real-time tracker immediately.
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="whitespace-nowrap rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
                    >
                      Select Video File
                    </button>
                    <button
                      type="button"
                      disabled={generatingSample !== null}
                      onClick={() => handleGenerateSample(12)}
                      className="whitespace-nowrap rounded-lg border border-[#2B4333] bg-[#0F1A13]/90 px-4 py-2 text-xs font-medium text-[#D5E6DA] transition-colors hover:bg-[#192B20]"
                    >
                      {generatingSample === 12 ? 'Generating...' : 'Load 12-Bucket Sample'}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <video
                  ref={videoRef}
                  src={draft.videoUrl}
                  muted
                  playsInline
                  onLoadedMetadata={handleVideoLoadedMetadata}
                  onError={handleVideoError}
                  className="h-full w-full object-contain"
                />
                <canvas
                  ref={overlayRef}
                  className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                />
              </>
            )}
          </div>

          {/* Processing Error Banner */}
          {draft.errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-3 border-t border-red-900/50 bg-red-950/35 px-5 py-3.5 text-xs text-red-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
              <p className="leading-relaxed">{draft.errorMessage}</p>
            </div>
          )}

          {/* Progress Bar & Playback Controls */}
          <div className="border-t border-[#1A2B20] px-5 py-4">
            <div className="flex items-center justify-between text-xs text-[#8DA695]">
              <span>
                {draft.status === 'processing'
                  ? 'Processing video frames & tracking buckets...'
                  : draft.status === 'completed'
                    ? 'Video analysis complete — review and confirm count'
                    : draft.videoUrl
                      ? 'Video loaded — press Start AI Counting'
                      : 'Waiting for video upload'}
              </span>
              <span className="font-mono font-semibold text-[#D5E6DA] tabular-nums">
                {Math.round(draft.progress)}%
              </span>
            </div>

            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#15241A]">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-150"
                style={{ width: `${Math.min(100, Math.max(0, draft.progress))}%` }}
              />
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              {draft.status === 'processing' ? (
                <button
                  type="button"
                  onClick={pauseCounting}
                  className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-amber-500"
                >
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Pause Analysis</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!draft.videoUrl || draft.status === 'error'}
                  onClick={() => startOrResumeCounting(draft.progress === 0 || draft.status === 'completed')}
                  className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {draft.status === 'completed'
                      ? 'Re-Scan Video'
                      : draft.progress > 0
                        ? 'Resume Counting'
                        : 'Start AI Counting'}
                  </span>
                </button>
              )}

              {draft.videoUrl && draft.progress > 0 && draft.status !== 'processing' && (
                <button
                  type="button"
                  onClick={() => startOrResumeCounting(true)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#24392A] bg-[#121F17] px-3.5 py-2 text-xs font-medium text-[#C8DBD0] hover:bg-[#192B20]"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Restart from 0:00</span>
                </button>
              )}
            </div>
          </div>

          {/* Counting-Zone & Sensitivity Calibration */}
          <div className="border-t border-[#1A2B20] bg-[#0A110D] px-5 py-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#C8DBD0]">
              <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              <span>Counting Zone &amp; Tracker Calibration</span>
            </div>

            <div className="mt-3.5 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <div className="flex items-center justify-between text-xs text-[#849D8C]">
                  <label htmlFor="zone-pos">Zone Position</label>
                  <span className="font-mono tabular-nums text-[#D5E6DA]">
                    {Math.round(config.linePosition * 100)}%
                  </span>
                </div>
                <input
                  id="zone-pos"
                  type="range"
                  min={20}
                  max={80}
                  value={Math.round(config.linePosition * 100)}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      linePosition: Number(e.target.value) / 100,
                    }))
                  }
                  className="mt-1.5 w-full accent-emerald-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs text-[#849D8C]">
                  <label htmlFor="sensitivity">Detection Sensitivity</label>
                  <span className="font-mono tabular-nums text-[#D5E6DA]">
                    {config.sensitivity}
                  </span>
                </div>
                <input
                  id="sensitivity"
                  type="range"
                  min={15}
                  max={55}
                  value={config.sensitivity}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      sensitivity: Number(e.target.value),
                    }))
                  }
                  className="mt-1.5 w-full accent-emerald-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs text-[#849D8C]">
                  <label htmlFor="min-area">Min Bucket Size</label>
                  <span className="font-mono tabular-nums text-[#D5E6DA]">
                    {config.minAreaPercent.toFixed(1)}%
                  </span>
                </div>
                <input
                  id="min-area"
                  type="range"
                  min={4}
                  max={50}
                  value={Math.round(config.minAreaPercent * 10)}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      minAreaPercent: Number(e.target.value) / 10,
                    }))
                  }
                  className="mt-1.5 w-full accent-emerald-500"
                />
              </div>
            </div>

            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#7E9887]">Direction:</span>
              {(
                [
                  ['left-to-right', 'Left → Right'],
                  ['right-to-left', 'Right → Left'],
                  ['top-to-bottom', 'Top → Bottom'],
                  ['both', 'Either Way'],
                ] as Array<[CountingDirection, string]>
              ).map(([dir, label]) => (
                <button
                  key={dir}
                  type="button"
                  onClick={() => setConfig((prev) => ({ ...prev, direction: dir }))}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    config.direction === dir
                      ? 'bg-[#1A3022] text-emerald-300 border border-emerald-600/40'
                      : 'border border-[#1D2E23] text-[#8DA695] hover:text-[#D5E6DA]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Right: Live Session Totals, Manual Correction & Save Panel */}
        <section className="flex flex-col justify-between rounded-xl border border-[#1E3124] bg-[#0D1510] p-6 lg:col-span-4">
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F0F7F2]">
                Current Session Summary
              </h2>
              <p className="mt-1 text-xs text-[#7E9887]">
                1 bucket = 10 paakku kannu · Auto-calculated live
              </p>
            </div>

            {/* Session Big Counters */}
            <div className="grid grid-cols-2 divide-x divide-[#1B2D21] rounded-lg border border-[#1C2F22] bg-[#080E0A]">
              <div className="p-4">
                <p className="text-xs text-[#849D8C]">Session Buckets</p>
                <p className="mt-1.5 font-mono text-3xl font-bold text-[#F3FAF5]">
                  <AnimatedNumber value={finalBucketCount} />
                </p>
              </div>
              <div className="p-4">
                <p className="text-xs text-[#849D8C]">Paakku Kannu</p>
                <p className="mt-1.5 font-mono text-3xl font-bold text-emerald-400">
                  <AnimatedNumber value={paakkuCount} />
                </p>
              </div>
            </div>

            {/* AI vs Corrected Breakdown */}
            <div className="space-y-2 border-y border-[#1A2B20] py-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#849D8C]">AI Detected Count</span>
                <span className="font-mono font-semibold text-[#E4EFE7] tabular-nums">
                  {draft.aiBucketCount.toLocaleString()} buckets
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#849D8C]">Count Verification</span>
                <span
                  className={
                    isManuallyCorrected
                      ? 'font-medium text-amber-300'
                      : 'font-medium text-emerald-400'
                  }
                >
                  {isManuallyCorrected
                    ? `Manually Adjusted (${finalBucketCount - draft.aiBucketCount > 0 ? '+' : ''}${finalBucketCount - draft.aiBucketCount})`
                    : 'Matches AI Detection'}
                </span>
              </div>
            </div>

            {/* Manual Correction Controls */}
            <div>
              <div className="flex items-center justify-between">
                <label
                  htmlFor="manual-bucket-input"
                  className="text-xs font-semibold text-[#D5E6DA]"
                >
                  Manual Count Correction
                </label>
                {isManuallyCorrected && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateDraft((prev) => ({
                        ...prev,
                        manualOverride: null,
                        confirmedSessionNumber: null,
                      }))
                    }
                    className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
                  >
                    Use AI ({draft.aiBucketCount})
                  </button>
                )}
              </div>
              <p className="mt-1 text-xs text-[#758E7D]">
                Adjust if stacked buckets or lighting caused a miscount.
              </p>

              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleAdjustManualCount(finalBucketCount - 10)}
                  aria-label="Subtract 10 buckets"
                  className="rounded-lg border border-[#24392A] bg-[#111D15] px-2.5 py-2 font-mono text-xs font-semibold text-[#C8DBD0] hover:bg-[#192B20]"
                >
                  -10
                </button>
                <button
                  type="button"
                  onClick={() => handleAdjustManualCount(finalBucketCount - 1)}
                  aria-label="Subtract 1 bucket"
                  className="rounded-lg border border-[#24392A] bg-[#111D15] p-2 text-[#C8DBD0] hover:bg-[#192B20]"
                >
                  <Minus className="h-4 w-4" />
                </button>

                <input
                  id="manual-bucket-input"
                  type="number"
                  min={0}
                  max={1000000}
                  value={finalBucketCount}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value, 10);
                    handleAdjustManualCount(Number.isNaN(parsed) ? 0 : parsed);
                  }}
                  className="w-full rounded-lg border border-[#284030] bg-[#080E0A] px-3 py-2 text-center font-mono text-base font-bold text-[#F3FAF5] tabular-nums focus:border-emerald-500 focus:outline-none"
                />

                <button
                  type="button"
                  onClick={() => handleAdjustManualCount(finalBucketCount + 1)}
                  aria-label="Add 1 bucket"
                  className="rounded-lg border border-[#24392A] bg-[#111D15] p-2 text-[#C8DBD0] hover:bg-[#192B20]"
                >
                  <Plus className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleAdjustManualCount(finalBucketCount + 10)}
                  aria-label="Add 10 buckets"
                  className="rounded-lg border border-[#24392A] bg-[#111D15] px-2.5 py-2 font-mono text-xs font-semibold text-[#C8DBD0] hover:bg-[#192B20]"
                >
                  +10
                </button>
              </div>
            </div>

            {/* Order / Batch Note */}
            <div>
              <label htmlFor="session-notes" className="text-xs font-medium text-[#9BB2A2]">
                Order or Customer Note (Optional)
              </label>
              <input
                id="session-notes"
                type="text"
                maxLength={200}
                placeholder="e.g., Morning wholesale truck #2"
                value={draft.notes}
                onChange={(e) =>
                  onUpdateDraft((prev) => ({ ...prev, notes: e.target.value }))
                }
                className="mt-1.5 w-full rounded-lg border border-[#24392A] bg-[#080E0A] px-3 py-2 text-xs text-[#EFF6F1] placeholder-[#566F5E] focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Confirm & Add to Cumulative Totals */}
          <div className="mt-6 space-y-3 border-t border-[#1A2B20] pt-5">
            <div className="flex items-center justify-between text-xs text-[#8DA695]">
              <span>Projected Cumulative Total</span>
              <span className="font-mono font-semibold text-[#E4EFE7] tabular-nums">
                {projectedTotalBuckets.toLocaleString()} bkt ·{' '}
                <span className="text-emerald-400">
                  {projectedTotalPaakku.toLocaleString()} paakku
                </span>
              </span>
            </div>

            {saveError && (
              <p className="text-xs text-red-400" role="alert">
                {saveError}
              </p>
            )}

            {draft.confirmedSessionNumber !== null ? (
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 rounded-lg border border-emerald-700/40 bg-emerald-950/40 px-3.5 py-2.5 text-xs font-medium text-emerald-300">
                  <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Saved as Session #{String(draft.confirmedSessionNumber).padStart(3, '0')} and added to totals.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    stopAnalysisLoop();
                    trackerRef.current?.reset();
                    onRefreshCurrentCount();
                  }}
                  className="inline-flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-500"
                >
                  <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Start New Count</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={saving || draft.status === 'processing'}
                onClick={handleConfirm}
                className="inline-flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {saving
                    ? 'Saving to SQLite...'
                    : `Confirm & Add ${finalBucketCount.toLocaleString()} Buckets`}
                </span>
              </button>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
