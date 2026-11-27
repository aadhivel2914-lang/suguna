export const PAAKKU_PER_BUCKET = 10;

export interface CumulativeTotals {
  totalBuckets: number;
  totalPaakku: number;
  sessionsSinceReset: number;
  lastResetAt: string | null;
  updatedAt: string;
}

export interface CountingSession {
  id: number;
  sessionNumber: number;
  createdAt: string;
  videoFilename: string;
  aiBucketCount: number;
  correctedBucketCount: number | null;
  finalBucketCount: number;
  paakkuCount: number;
  durationSeconds: number;
  notes: string;
}

export interface HistoryTotals {
  totalBuckets: number;
  totalPaakku: number;
  totalSessions: number;
}

export interface DashboardData {
  totals: CumulativeTotals;
  totalSessionsCompleted: number;
  historyTotals: HistoryTotals;
  lastSession: CountingSession | null;
  recentSessions: CountingSession[];
}

export interface SessionsResponse {
  sessions: CountingSession[];
  historyTotals: HistoryTotals;
  cumulativeTotals: CumulativeTotals;
}

export interface PythonSourceFile {
  filename: string;
  path: string;
  language: string;
  description: string;
  content: string;
}

export type NavTab = 'live' | 'history' | 'setup';

export type CountingDirection =
  | 'left-to-right'
  | 'right-to-left'
  | 'top-to-bottom'
  | 'bottom-to-top'
  | 'both';

export type CameraStatus =
  | 'stopped'
  | 'starting'
  | 'warming_up'
  | 'detecting'
  | 'error';

export interface LiveSessionState {
  cameraStatus: CameraStatus;
  cameraLabel: string;
  errorMessage: string | null;
  aiBucketCount: number;
  manualOverride: number | null;
  activeTracksCount: number;
  fps: number;
  elapsedSeconds: number;
  notes: string;
  lastSavedSessionNumber: number | null;
}
