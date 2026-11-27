import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Camera,
  CameraOff,
  Check,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  PAAKKU_PER_BUCKET,
  type CountingDirection,
  type DashboardData,
  type LiveSessionState,
  type NavTab,
} from '../types';
import {
  BucketVisionTracker,
  drawLiveCameraOverlay,
  type TrackerConfig,
} from '../utils/bucketTracker';
import { AnimatedNumber } from './AnimatedNumber';

interface LiveCameraDashboardViewProps {
  dashboard: DashboardData | null;
  loadingDashboard: boolean;
  liveState: LiveSessionState;
  onUpdateLiveState: (updater: (prev: LiveSessionState) => LiveSessionState) => void;
  onSaveSession: (payload: {
    cameraLabel: string;
    aiBucketCount: number;
    correctedBucketCount: number | null;
    durationSeconds: number;
    notes: string;
  }) => Promise<number>;
  onRequestResetTotals: () => void;
  onNavigate: (tab: NavTab) => void;
  onNotify: (message: string) => void;
}

function formatDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function describeCameraError(err: unknown): string {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return 'Webcam API is unavailable in this browser context. Open PaakkuCount AI via http://localhost:3000 or HTTPS in Chrome or Microsoft Edge.';
  }
  if (err instanceof DOMException) {
    switch (err.name) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return 'Camera permission was denied. Click the camera/lock icon in your browser address bar to allow webcam access, and verify Camera Privacy is enabled in Windows Settings.';
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return 'No webcam was detected on this device. Connect a USB webcam or enable your built-in camera, then click Start Camera again.';
      case 'NotReadableError':
      case 'TrackStartError':
        return 'Your webcam is currently busy or locked by another application (such as Zoom, Teams, OBS, or another tab). Close the other app and retry.';
      case 'OverconstrainedError':
        return 'The selected camera does not support the requested resolution. Switch cameras or retry.';
      case 'SecurityError':
        return 'Browser security blocked webcam access. Run the app on http://localhost:3000 or over HTTPS.';
      default:
        return `Camera error (${err.name}): ${err.message || 'Unable to start webcam stream.'}`;
    }
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'Unable to start the webcam. Check browser permissions and camera connection.';
}

export function LiveCameraDashboardView({
  dashboard,
  loadingDashboard,
  liveState,
  onUpdateLiveState,
  onSaveSession,
  onRequestResetTotals,
  onNavigate,
  onNotify,
}: LiveCameraDashboardViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackerRef = useRef<BucketVisionTracker | null>(null);
  const rafRef = useRef<number | null>(null);
  const flashUntilRef = useRef<number>(0);
  const startTimestampRef = useRef<number | null>(null);
  const fpsWindowRef = useRef<{ frames: number; lastTime: number }>({
    frames: 0,
    lastTime: performance.now(),
  });
  const manualOverrideRef = useRef<number | null>(liveState.manualOverride);
  manualOverrideRef.current = liveState.manualOverride;

  const [config, setConfig] = useState<TrackerConfig>({
    linePosition: 0.52,
    direction: 'left-to-right',
    sensitivity: 36,
    minAreaPercent: 1.2,
  });
  const configRef = useRef<TrackerConfig>(config);
  configRef.current = config;

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const currentSessionBuckets =
    liveState.manualOverride !== null
      ? liveState.manualOverride
      : liveState.aiBucketCount;
  const currentSessionPaakku = currentSessionBuckets * PAAKKU_PER_BUCKET;
  const isManuallyAdjusted =
    liveState.manualOverride !== null &&
    liveState.manualOverride !== liveState.aiBucketCount;

  const overallBuckets = dashboard?.totals.totalBuckets ?? 0;
  const overallPaakku = dashboard?.totals.totalPaakku ?? 0;

  const isCameraActive =
    liveState.cameraStatus === 'starting' ||
    liveState.cameraStatus === 'warming_up' ||
    liveState.cameraStatus === 'detecting';

  // Sync tracker config immediately while live
  useEffect(() => {
    if (trackerRef.current) {
      trackerRef.current.updateConfig(config);
    }
  }, [config]);

  const enumerateCameras = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const cams = all.filter((d) => d.kind === 'videoinput');
      setDevices(cams);
      if (cams.length > 0 && !selectedDeviceId) {
        setSelectedDeviceId(cams[0].deviceId);
      }
    } catch {
      // Ignore enumerate failure before permission
    }
  }, [selectedDeviceId]);

  useEffect(() => {
    void enumerateCameras();
  }, [enumerateCameras]);

  const stopCamera = useCallback(
    (silent = false) => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      if (overlayRef.current) {
        const ctx = overlayRef.current.getContext('2d');
        ctx?.clearRect(0, 0, overlayRef.current.width, overlayRef.current.height);
      }
      startTimestampRef.current = null;
      onUpdateLiveState((prev) => ({
        ...prev,
        cameraStatus: 'stopped',
        activeTracksCount: 0,
        fps: 0,
      }));
      if (!silent) {
        onNotify('Live camera stopped. Your current session count is preserved until you save or refresh.');
      }
    },
    [onNotify, onUpdateLiveState]
  );

  // Ensure webcam tracks are released on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, []);

  // Elapsed timer while camera is running
  useEffect(() => {
    if (!isCameraActive) return;
    const interval = setInterval(() => {
      if (startTimestampRef.current !== null) {
        const secs = Math.floor((Date.now() - startTimestampRef.current) / 1000);
        onUpdateLiveState((prev) =>
          prev.elapsedSeconds === secs ? prev : { ...prev, elapsedSeconds: secs }
        );
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [isCameraActive, onUpdateLiveState]);

  const startCamera = useCallback(
    async (overrideDeviceId?: string) => {
      setSaveError(null);

      // Stop any existing stream first
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }

      onUpdateLiveState((prev) => ({
        ...prev,
        cameraStatus: 'starting',
        errorMessage: null,
      }));

      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          throw new Error(
            'Webcam access requires localhost or HTTPS in a modern browser (Chrome, Edge, or Firefox).'
          );
        }

        const deviceToUse = overrideDeviceId ?? selectedDeviceId;
        const videoConstraints: MediaTrackConstraints = deviceToUse
          ? {
              deviceId: { exact: deviceToUse },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            }
          : {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            };

        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });

        streamRef.current = stream;
        const activeTrack = stream.getVideoTracks()[0];
        const trackLabel = activeTrack?.label || 'Live Webcam';

        await enumerateCameras();
        if (activeTrack?.getSettings?.().deviceId) {
          setSelectedDeviceId(activeTrack.getSettings().deviceId || '');
        }

        const video = videoRef.current;
        if (!video) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        video.srcObject = stream;
        await video.play();

        const canvas = overlayRef.current;
        if (canvas) {
          canvas.width = video.videoWidth || 1280;
          canvas.height = video.videoHeight || 720;
        }

        if (!trackerRef.current) {
          trackerRef.current = new BucketVisionTracker(configRef.current);
        } else {
          trackerRef.current.updateConfig(configRef.current);
          trackerRef.current.recalibrateBackground();
        }

        if (startTimestampRef.current === null) {
          startTimestampRef.current = Date.now();
        }
        fpsWindowRef.current = { frames: 0, lastTime: performance.now() };

        onUpdateLiveState((prev) => ({
          ...prev,
          cameraStatus: 'warming_up',
          cameraLabel: trackLabel,
          errorMessage: null,
          lastSavedSessionNumber: null,
        }));

        const loop = () => {
          const v = videoRef.current;
          const c = overlayRef.current;
          const tracker = trackerRef.current;

          if (!v || !c || !tracker || !streamRef.current) {
            rafRef.current = null;
            return;
          }

          if (v.videoWidth > 0 && (c.width !== v.videoWidth || c.height !== v.videoHeight)) {
            c.width = v.videoWidth;
            c.height = v.videoHeight;
          }

          const result = tracker.processFrame(v);
          const now = performance.now();

          if (result.newlyCountedIds.length > 0) {
            flashUntilRef.current = now + 420;
          }

          fpsWindowRef.current.frames += 1;
          let computedFps: number | null = null;
          if (now - fpsWindowRef.current.lastTime >= 750) {
            computedFps = Math.round(
              (fpsWindowRef.current.frames * 1000) / (now - fpsWindowRef.current.lastTime)
            );
            fpsWindowRef.current = { frames: 0, lastTime: now };
          }

          const displaySessionCount =
            manualOverrideRef.current !== null
              ? manualOverrideRef.current + result.newlyCountedIds.length
              : result.totalCounted;

          const statusBanner = result.warmingUp
            ? 'LIVE · STABILIZING BACKGROUND...'
            : `LIVE · DETECTING (${result.tracks.filter((t) => t.missedFrames <= 2).length} TRACKED)`;

          drawLiveCameraOverlay(
            c,
            result.tracks,
            configRef.current,
            displaySessionCount,
            statusBanner,
            now < flashUntilRef.current
          );

          const activeTracksNow = result.tracks.filter((t) => t.missedFrames <= 2).length;
          const nextStatus = result.warmingUp ? 'warming_up' : 'detecting';

          onUpdateLiveState((prev) => {
            const shouldAdjustManual =
              prev.manualOverride !== null && result.newlyCountedIds.length > 0;
            const nextManual = shouldAdjustManual
              ? prev.manualOverride! + result.newlyCountedIds.length
              : prev.manualOverride;

            if (
              prev.aiBucketCount === result.totalCounted &&
              prev.manualOverride === nextManual &&
              prev.activeTracksCount === activeTracksNow &&
              prev.cameraStatus === nextStatus &&
              (computedFps === null || prev.fps === computedFps)
            ) {
              return prev;
            }

            return {
              ...prev,
              cameraStatus: nextStatus,
              aiBucketCount: result.totalCounted,
              manualOverride: nextManual,
              activeTracksCount: activeTracksNow,
              fps: computedFps ?? prev.fps,
              lastSavedSessionNumber:
                result.newlyCountedIds.length > 0 ? null : prev.lastSavedSessionNumber,
            };
          });

          rafRef.current = requestAnimationFrame(loop);
        };

        rafRef.current = requestAnimationFrame(loop);
      } catch (err) {
        const msg = describeCameraError(err);
        onUpdateLiveState((prev) => ({
          ...prev,
          cameraStatus: 'error',
          errorMessage: msg,
          activeTracksCount: 0,
          fps: 0,
        }));
      }
    },
    [enumerateCameras, onUpdateLiveState, selectedDeviceId]
  );

  // Refresh Count: Resets ONLY the current session count & tracker IDs to 0
  const handleRefreshCount = () => {
    setSaveError(null);
    trackerRef.current?.resetAll();
    startTimestampRef.current = isCameraActive ? Date.now() : null;
    onUpdateLiveState((prev) => ({
      ...prev,
      aiBucketCount: 0,
      manualOverride: null,
      elapsedSeconds: 0,
      notes: '',
      lastSavedSessionNumber: null,
      cameraStatus: isCameraActive ? 'warming_up' : prev.cameraStatus,
    }));
    onNotify('Current session count refreshed to 0. Saved history and overall totals remain unchanged.');
  };

  // Recalibrate background without resetting session count
  const handleRecalibrateBackground = () => {
    trackerRef.current?.recalibrateBackground();
    if (isCameraActive) {
      onUpdateLiveState((prev) => ({ ...prev, cameraStatus: 'warming_up' }));
    }
    onNotify('Background reference recalibrated while keeping your current session count.');
  };

  // Manual correction helper
  const handleAdjustCount = (nextValue: number) => {
    const clamped = Math.max(0, Math.min(1_000_000, Math.round(nextValue)));
    onUpdateLiveState((prev) => ({
      ...prev,
      manualOverride: clamped === prev.aiBucketCount ? null : clamped,
      lastSavedSessionNumber: null,
    }));
  };

  // Save Session permanently to SQLite and accumulate overall totals
  const handleSaveCurrentSession = async () => {
    setSaveError(null);
    setSaving(true);
    try {
      const sessionNum = await onSaveSession({
        cameraLabel: liveState.cameraLabel || 'Live Webcam Feed',
        aiBucketCount: liveState.aiBucketCount,
        correctedBucketCount: isManuallyAdjusted ? currentSessionBuckets : null,
        durationSeconds: liveState.elapsedSeconds,
        notes: liveState.notes,
      });

      // Reset current session count after saving so next batch starts cleanly at 0
      trackerRef.current?.resetAll();
      startTimestampRef.current = isCameraActive ? Date.now() : null;
      onUpdateLiveState((prev) => ({
        ...prev,
        aiBucketCount: 0,
        manualOverride: null,
        elapsedSeconds: 0,
        notes: '',
        lastSavedSessionNumber: sessionNum,
        cameraStatus: isCameraActive ? 'warming_up' : prev.cameraStatus,
      }));
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Failed to save counting session.'
      );
    } finally {
      setSaving(false);
    }
  };

  const detectionStatusLabel =
    liveState.cameraStatus === 'detecting'
      ? 'Live · Detecting Buckets'
      : liveState.cameraStatus === 'warming_up'
        ? 'Live · Stabilizing Background'
        : liveState.cameraStatus === 'starting'
          ? 'Requesting Camera Access...'
          : liveState.cameraStatus === 'error'
            ? 'Camera Error'
            : 'Camera Stopped';

  return (
    <div className="space-y-6">
      {/* Live Dashboard: 4 Prominent Real-Time Counters */}
      <section className="rounded-xl border border-[#1E3124] bg-[#0D1510]">
        <div className="grid grid-cols-1 divide-y divide-[#1A2B20] sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
          {/* 1. Current Session Buckets */}
          <div className="p-5 sm:border-b sm:border-[#1A2B20] lg:border-b-0">
            <p className="text-xs font-medium text-[#849D8C]">
              Current Session Buckets
            </p>
            <div className="mt-2 font-mono text-4xl font-bold tracking-tight text-[#F3FAF5]">
              <AnimatedNumber value={currentSessionBuckets} durationMs={220} />
            </div>
            <p className="mt-2 text-xs text-[#6F8877]">
              <span>Updates instantly on line crossing</span>
            </p>
          </div>

          {/* 2. Current Session Paakku Kannu */}
          <div className="p-5 sm:border-b sm:border-l sm:border-[#1A2B20] lg:border-b-0 lg:border-l-0">
            <p className="text-xs font-medium text-[#849D8C]">
              Current Session Paakku Kannu
            </p>
            <div className="mt-2 font-mono text-4xl font-bold tracking-tight text-emerald-400">
              <AnimatedNumber value={currentSessionPaakku} durationMs={220} />
            </div>
            <p className="mt-2 font-mono text-xs text-[#6F8877] tabular-nums">
              {currentSessionBuckets.toLocaleString()} buckets × 10 paakku
            </p>
          </div>

          {/* 3. Overall Buckets Passed So Far */}
          <div className="p-5">
            <p className="text-xs font-medium text-[#849D8C]">
              Overall Buckets Passed So Far
            </p>
            <div className="mt-2 font-mono text-4xl font-bold tracking-tight text-[#F3FAF5]">
              {loadingDashboard && !dashboard ? (
                <span className="inline-block h-10 w-24 animate-pulse rounded bg-[#18271D]" />
              ) : (
                <AnimatedNumber value={overallBuckets} />
              )}
            </div>
            <p className="mt-2 text-xs text-[#6F8877]">
              <span>Saved in SQLite</span>
              {currentSessionBuckets > 0 && (
                <>
                  <span className="mx-1.5 text-[#35523E]" aria-hidden="true">·</span>
                  <span className="font-mono text-emerald-400 tabular-nums">
                    +{currentSessionBuckets} unsaved
                  </span>
                </>
              )}
            </p>
          </div>

          {/* 4. Overall Paakku Kannu Passed So Far */}
          <div className="p-5 sm:border-l sm:border-[#1A2B20] lg:border-l-0">
            <p className="text-xs font-medium text-[#849D8C]">
              Overall Paakku Kannu Passed So Far
            </p>
            <div className="mt-2 font-mono text-4xl font-bold tracking-tight text-emerald-400">
              {loadingDashboard && !dashboard ? (
                <span className="inline-block h-10 w-32 animate-pulse rounded bg-[#18271D]" />
              ) : (
                <AnimatedNumber value={overallPaakku} />
              )}
            </div>
            <p className="mt-2 font-mono text-xs text-[#6F8877] tabular-nums">
              {dashboard?.totalSessionsCompleted ?? 0} saved sessions · 1 bkt = 10 paakku
            </p>
          </div>
        </div>
      </section>

      {/* Required 5-Button Control Toolbar */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E3124] bg-[#0D1510] px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* 1. Start Camera */}
          <button
            type="button"
            disabled={isCameraActive}
            onClick={() => void startCamera()}
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Camera className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Start Camera</span>
          </button>

          {/* 2. Stop Camera */}
          <button
            type="button"
            disabled={!isCameraActive}
            onClick={() => stopCamera(false)}
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-[#2B4333] bg-[#132118] px-4 py-2 text-xs font-semibold text-[#E5F2E9] transition-colors hover:bg-[#1B2F22] focus-visible:outline-2 focus-visible:outline-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <CameraOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Stop Camera</span>
          </button>

          {/* 3. Refresh Count */}
          <button
            type="button"
            onClick={handleRefreshCount}
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-[#253B2C] bg-transparent px-4 py-2 text-xs font-medium text-[#D5E6DA] transition-colors hover:bg-[#15241B] focus-visible:outline-2 focus-visible:outline-emerald-500"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Refresh Count</span>
          </button>

          {/* 5. Save Session */}
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveCurrentSession()}
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-emerald-600/60 bg-emerald-950/60 px-4 py-2 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-900/60 focus-visible:outline-2 focus-visible:outline-emerald-500 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {saving
                ? 'Saving...'
                : `Save Session (${currentSessionBuckets.toLocaleString()} bkt)`}
            </span>
          </button>
        </div>

        {/* 4. Reset All Totals (separate destructive control) */}
        <button
          type="button"
          onClick={onRequestResetTotals}
          className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-red-900/60 bg-transparent px-3.5 py-2 text-xs font-medium text-red-300 transition-colors hover:bg-red-950/50 hover:text-red-200 focus-visible:outline-2 focus-visible:outline-red-500"
        >
          <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Reset All Totals</span>
        </button>
      </section>

      {/* Main 2-Column Live Camera & Session Control Workbench */}
      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
        {/* Left: Live Webcam Feed + Real-Time Tracking Overlay + Calibration */}
        <section className="flex flex-col overflow-hidden rounded-xl border border-[#1E3124] bg-[#0D1510] lg:col-span-8">
          {/* Camera Stream Metadata Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1A2B20] px-5 py-3.5">
            <div className="min-w-0">
              <h2 className="truncate font-display text-sm font-semibold text-[#F0F7F2]">
                Live Camera Bucket Counter
              </h2>
              <p className="mt-0.5 text-xs text-[#7E9887]">
                <span
                  className={
                    liveState.cameraStatus === 'detecting'
                      ? 'font-medium text-emerald-400'
                      : liveState.cameraStatus === 'error'
                        ? 'font-medium text-red-400'
                        : 'text-[#9BB2A2]'
                  }
                >
                  {detectionStatusLabel}
                </span>
                <span className="mx-2 text-[#35523E]" aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {liveState.cameraLabel || 'No camera selected'}
                </span>
                {isCameraActive && (
                  <>
                    <span className="mx-2 text-[#35523E]" aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {liveState.fps} FPS · {formatDuration(liveState.elapsedSeconds)}
                    </span>
                  </>
                )}
              </p>
            </div>

            <div className="flex items-center gap-2">
              {devices.length > 1 && (
                <select
                  aria-label="Select webcam device"
                  value={selectedDeviceId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedDeviceId(nextId);
                    if (isCameraActive) {
                      void startCamera(nextId);
                    }
                  }}
                  className="max-w-[200px] truncate rounded-lg border border-[#24392A] bg-[#080E0A] px-2.5 py-1.5 text-xs text-[#D5E6DA] focus:border-emerald-500 focus:outline-none"
                >
                  {devices.map((d, idx) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Camera ${idx + 1}`}
                    </option>
                  ))}
                </select>
              )}

              {isCameraActive && (
                <button
                  type="button"
                  onClick={handleRecalibrateBackground}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#24392A] bg-[#121F17] px-3 py-1.5 text-xs font-medium text-[#D5E6DA] hover:bg-[#192B20]"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  <span>Recalibrate Floor</span>
                </button>
              )}
            </div>
          </div>

          {/* Live Webcam Video & Canvas Overlay Frame */}
          <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden bg-[#050806]">
            {/* Real live webcam element */}
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`h-full w-full object-contain ${
                isCameraActive ? 'opacity-100' : 'opacity-0'
              }`}
            />

            {/* Real-time bounding boxes, counting line, bucket & paakku overlays */}
            <canvas
              ref={overlayRef}
              className={`pointer-events-none absolute inset-0 h-full w-full object-contain ${
                isCameraActive ? 'opacity-100' : 'opacity-0'
              }`}
            />

            {/* Camera Standby Screen when stopped */}
            {!isCameraActive && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
                <img
                  src="/src/assets/images/arecanut_buckets_reference_1795751447310.jpg"
                  alt="Overhead shop view of harvest buckets filled with fresh arecanuts"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 h-full w-full object-cover opacity-20"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#070B08] via-[#070B08]/75 to-[#070B08]/60" />

                <div className="relative z-10 max-w-md">
                  <Camera className="mx-auto h-10 w-10 text-emerald-400" aria-hidden="true" />
                  <h3 className="mt-3 font-display text-lg font-semibold text-[#F0F7F2]">
                    Ready for Live Webcam Counting
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-[#9DB4A4]">
                    Point your webcam at the counting lane and click{' '}
                    <span className="font-semibold text-[#EFF6F1]">Start Camera</span>.
                    Each bucket crossing the green line in your chosen direction is tracked and counted strictly once.
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => void startCamera()}
                      className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
                    >
                      <Camera className="h-4 w-4" aria-hidden="true" />
                      <span>Start Camera</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Webcam Permission / Device Error Banner */}
          {liveState.errorMessage && (
            <div
              role="alert"
              className="flex flex-wrap items-start justify-between gap-3 border-t border-red-900/50 bg-red-950/35 px-5 py-3.5 text-xs text-red-200"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
                <p className="max-w-2xl leading-relaxed">{liveState.errorMessage}</p>
              </div>
              <button
                type="button"
                onClick={() => void startCamera()}
                className="whitespace-nowrap rounded-md border border-red-500/40 bg-red-900/40 px-3 py-1.5 text-xs font-semibold text-red-100 hover:bg-red-900/70"
              >
                Retry Camera
              </button>
            </div>
          )}

          {/* Live Counting-Line & Sensitivity Calibration Bar */}
          <div className="border-t border-[#1A2B20] bg-[#0A110D] px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#C8DBD0]">
                <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                <span>Counting Line &amp; Real-Time Tracker Settings</span>
              </div>
              <span className="text-[11px] text-[#738C7B]">
                Adjust live while buckets pass — duplicate Track IDs are never recounted
              </span>
            </div>

            <div className="mt-3.5 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <div className="flex items-center justify-between text-xs text-[#849D8C]">
                  <label htmlFor="live-line-pos">Counting Line Position</label>
                  <span className="font-mono tabular-nums text-[#D5E6DA]">
                    {Math.round(config.linePosition * 100)}%
                  </span>
                </div>
                <input
                  id="live-line-pos"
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
                  <label htmlFor="live-sensitivity">Motion Sensitivity</label>
                  <span className="font-mono tabular-nums text-[#D5E6DA]">
                    {config.sensitivity}
                  </span>
                </div>
                <input
                  id="live-sensitivity"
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
                  <label htmlFor="live-min-area">Min Bucket Area</label>
                  <span className="font-mono tabular-nums text-[#D5E6DA]">
                    {config.minAreaPercent.toFixed(1)}%
                  </span>
                </div>
                <input
                  id="live-min-area"
                  type="range"
                  min={5}
                  max={80}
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
              <span className="text-xs text-[#7E9887]">Crossing Direction:</span>
              {(
                [
                  ['left-to-right', 'Left → Right'],
                  ['right-to-left', 'Right → Left'],
                  ['top-to-bottom', 'Top → Bottom'],
                  ['bottom-to-top', 'Bottom → Top'],
                  ['both', 'Either Way'],
                ] as Array<[CountingDirection, string]>
              ).map(([dir, label]) => (
                <button
                  key={dir}
                  type="button"
                  onClick={() => setConfig((prev) => ({ ...prev, direction: dir }))}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    config.direction === dir
                      ? 'border border-emerald-600/45 bg-[#1A3022] text-emerald-300'
                      : 'border border-[#1D2E23] text-[#8DA695] hover:text-[#D5E6DA]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Right: Session Verification, Manual Correction, Save & Last Session */}
        <section className="flex flex-col justify-between rounded-xl border border-[#1E3124] bg-[#0D1510] p-6 lg:col-span-4">
          <div className="space-y-5">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F0F7F2]">
                Session Verification &amp; Save
              </h2>
              <p className="mt-1 text-xs text-[#7E9887]">
                Fixed ratio: 1 bucket = 10 paakku kannu
              </p>
            </div>

            {/* Live AI vs Adjusted Summary */}
            <div className="space-y-2 border-y border-[#1A2B20] py-3.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#849D8C]">Detection Status</span>
                <span
                  className={
                    liveState.cameraStatus === 'detecting'
                      ? 'font-medium text-emerald-400'
                      : liveState.cameraStatus === 'error'
                        ? 'font-medium text-red-400'
                        : 'text-[#C3D6C9]'
                  }
                >
                  {detectionStatusLabel}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#849D8C]">Active Tracked Objects</span>
                <span className="font-mono font-semibold text-[#EFF6F1] tabular-nums">
                  {liveState.activeTracksCount}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#849D8C]">Auto-Detected Buckets</span>
                <span className="font-mono font-semibold text-[#EFF6F1] tabular-nums">
                  {liveState.aiBucketCount.toLocaleString()}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#849D8C]">Manual Adjustment</span>
                <span
                  className={
                    isManuallyAdjusted
                      ? 'font-mono font-semibold text-amber-300 tabular-nums'
                      : 'text-[#6F8877]'
                  }
                >
                  {isManuallyAdjusted
                    ? `${currentSessionBuckets - liveState.aiBucketCount > 0 ? '+' : ''}${currentSessionBuckets - liveState.aiBucketCount} buckets`
                    : 'None'}
                </span>
              </div>
            </div>

            {/* Manual Override Controls */}
            <div>
              <div className="flex items-center justify-between">
                <label
                  htmlFor="live-manual-buckets"
                  className="text-xs font-semibold text-[#D5E6DA]"
                >
                  Manual Count Correction
                </label>
                {isManuallyAdjusted && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateLiveState((prev) => ({
                        ...prev,
                        manualOverride: null,
                      }))
                    }
                    className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
                  >
                    Use Auto ({liveState.aiBucketCount})
                  </button>
                )}
              </div>

              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleAdjustCount(currentSessionBuckets - 10)}
                  aria-label="Subtract 10 buckets"
                  className="rounded-lg border border-[#24392A] bg-[#111D15] px-2.5 py-2 font-mono text-xs font-semibold text-[#C8DBD0] hover:bg-[#192B20]"
                >
                  -10
                </button>
                <button
                  type="button"
                  onClick={() => handleAdjustCount(currentSessionBuckets - 1)}
                  aria-label="Subtract 1 bucket"
                  className="rounded-lg border border-[#24392A] bg-[#111D15] p-2 text-[#C8DBD0] hover:bg-[#192B20]"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <input
                  id="live-manual-buckets"
                  type="number"
                  min={0}
                  max={1000000}
                  value={currentSessionBuckets}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value, 10);
                    handleAdjustCount(Number.isNaN(parsed) ? 0 : parsed);
                  }}
                  className="w-full rounded-lg border border-[#284030] bg-[#080E0A] px-3 py-2 text-center font-mono text-base font-bold text-[#F3FAF5] tabular-nums focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleAdjustCount(currentSessionBuckets + 1)}
                  aria-label="Add 1 bucket"
                  className="rounded-lg border border-[#24392A] bg-[#111D15] p-2 text-[#C8DBD0] hover:bg-[#192B20]"
                >
                  <Plus className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleAdjustCount(currentSessionBuckets + 10)}
                  aria-label="Add 10 buckets"
                  className="rounded-lg border border-[#24392A] bg-[#111D15] px-2.5 py-2 font-mono text-xs font-semibold text-[#C8DBD0] hover:bg-[#192B20]"
                >
                  +10
                </button>
              </div>
            </div>

            {/* Session Note */}
            <div>
              <label htmlFor="live-notes" className="text-xs font-medium text-[#9BB2A2]">
                Order or Batch Note (Optional)
              </label>
              <input
                id="live-notes"
                type="text"
                maxLength={200}
                placeholder="e.g., Buyer order #4 · Afternoon batch"
                value={liveState.notes}
                onChange={(e) =>
                  onUpdateLiveState((prev) => ({ ...prev, notes: e.target.value }))
                }
                className="mt-1.5 w-full rounded-lg border border-[#24392A] bg-[#080E0A] px-3 py-2 text-xs text-[#EFF6F1] placeholder-[#566F5E] focus:border-emerald-500 focus:outline-none"
              />
            </div>

            {/* Save Session Action */}
            <div className="space-y-2.5 pt-1">
              <div className="flex items-center justify-between text-xs text-[#849D8C]">
                <span>Overall Total After Save</span>
                <span className="font-mono font-semibold text-[#EFF6F1] tabular-nums">
                  {(overallBuckets + currentSessionBuckets).toLocaleString()} bkt ·{' '}
                  <span className="text-emerald-400">
                    {(overallPaakku + currentSessionPaakku).toLocaleString()} paakku
                  </span>
                </span>
              </div>

              {saveError && (
                <p className="text-xs text-red-400" role="alert">
                  {saveError}
                </p>
              )}

              {liveState.lastSavedSessionNumber !== null && (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-700/40 bg-emerald-950/40 px-3 py-2 text-xs font-medium text-emerald-300">
                  <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Saved as Session #{String(liveState.lastSavedSessionNumber).padStart(3, '0')}. Ready for next batch.
                  </span>
                </div>
              )}

              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveCurrentSession()}
                className="inline-flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 disabled:opacity-50"
              >
                <Save className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {saving
                    ? 'Saving to SQLite...'
                    : `Save Session (+${currentSessionBuckets.toLocaleString()} Buckets)`}
                </span>
              </button>
            </div>
          </div>

          {/* Last Saved Session Readout */}
          <div className="mt-6 border-t border-[#1A2B20] pt-4">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#849D8C]">Last Saved Session</span>
              <button
                type="button"
                onClick={() => onNavigate('history')}
                className="inline-flex items-center gap-1 font-medium text-emerald-400 hover:text-emerald-300"
              >
                <span>History</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {dashboard?.lastSession ? (
              <div className="mt-2 space-y-1 text-xs">
                <div className="flex items-center justify-between font-mono tabular-nums">
                  <span className="font-semibold text-[#EFF6F1]">
                    #{String(dashboard.lastSession.sessionNumber).padStart(3, '0')} ·{' '}
                    {dashboard.lastSession.finalBucketCount.toLocaleString()} buckets
                  </span>
                  <span className="font-semibold text-emerald-400">
                    {dashboard.lastSession.paakkuCount.toLocaleString()} paakku
                  </span>
                </div>
                <p className="truncate text-[11px] text-[#738C7B]">
                  <span>{formatDateTime(dashboard.lastSession.createdAt)}</span>
                  <span className="mx-1.5 text-[#35523E]" aria-hidden="true">·</span>
                  <span>{dashboard.lastSession.videoFilename}</span>
                </p>
              </div>
            ) : (
              <p className="mt-2 text-xs text-[#6F8877]">
                No sessions saved yet. Click Save Session after buckets pass the camera.
              </p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
