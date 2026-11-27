import type {
  CountingSession,
  DashboardData,
  PythonSourceFile,
  SessionsResponse,
} from '../types';

async function handleJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      typeof data?.error === 'string'
        ? data.error
        : `Request failed with status ${res.status}`;
    throw new Error(message);
  }
  return data as T;
}

export async function fetchDashboard(): Promise<DashboardData> {
  const res = await fetch('/api/dashboard');
  return handleJson<DashboardData>(res);
}

export async function fetchSessions(
  query: string,
  filter: 'all' | 'ai' | 'corrected'
): Promise<SessionsResponse> {
  const params = new URLSearchParams();
  if (query.trim()) params.set('q', query.trim());
  if (filter !== 'all') params.set('filter', filter);
  const qs = params.toString();
  const res = await fetch(`/api/sessions${qs ? `?${qs}` : ''}`);
  return handleJson<SessionsResponse>(res);
}

export async function createCountingSession(payload: {
  videoFilename: string;
  aiBucketCount: number;
  correctedBucketCount: number | null;
  durationSeconds: number;
  notes: string;
}): Promise<{ session: CountingSession; dashboard: DashboardData }> {
  const res = await fetch('/api/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson<{ session: CountingSession; dashboard: DashboardData }>(res);
}

export async function updateCountingSession(
  id: number,
  payload: { correctedBucketCount: number; notes?: string }
): Promise<{ session: CountingSession; dashboard: DashboardData }> {
  const res = await fetch(`/api/sessions/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson<{ session: CountingSession; dashboard: DashboardData }>(res);
}

export async function deleteCountingSession(
  id: number,
  subtractFromTotals: boolean
): Promise<{ deletedId: number; dashboard: DashboardData }> {
  const res = await fetch(
    `/api/sessions/${id}?subtractFromTotals=${subtractFromTotals ? 'true' : 'false'}`,
    { method: 'DELETE' }
  );
  return handleJson<{ deletedId: number; dashboard: DashboardData }>(res);
}

export async function resetCumulativeTotals(): Promise<{
  resetAt: string;
  dashboard: DashboardData;
}> {
  const res = await fetch('/api/totals/reset', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  });
  return handleJson<{ resetAt: string; dashboard: DashboardData }>(res);
}

export async function fetchPythonSourceFiles(): Promise<PythonSourceFile[]> {
  const res = await fetch('/api/python-files');
  const data = await handleJson<{ files: PythonSourceFile[] }>(res);
  return data.files;
}
