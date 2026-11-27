import {
  ArrowRight,
  Clock,
  FileVideo,
  History,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  PAAKKU_PER_BUCKET,
  type ActiveSessionDraft,
  type DashboardData,
  type NavTab,
} from '../types';
import { AnimatedNumber } from './AnimatedNumber';

interface DashboardViewProps {
  dashboard: DashboardData | null;
  loading: boolean;
  draft: ActiveSessionDraft;
  onNavigate: (tab: NavTab) => void;
  onRefreshCurrentCount: () => void;
  onRequestResetTotals: () => void;
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function DashboardView({
  dashboard,
  loading,
  draft,
  onNavigate,
  onRefreshCurrentCount,
  onRequestResetTotals,
}: DashboardViewProps) {
  const currentSessionBuckets =
    draft.manualOverride !== null ? draft.manualOverride : draft.aiBucketCount;
  const currentSessionPaakku = currentSessionBuckets * PAAKKU_PER_BUCKET;

  const totalBuckets = dashboard?.totals.totalBuckets ?? 0;
  const totalPaakku = dashboard?.totals.totalPaakku ?? 0;
  const totalSessions = dashboard?.totalSessionsCompleted ?? 0;
  const lastSession = dashboard?.lastSession ?? null;
  const recentSessions = dashboard?.recentSessions ?? [];

  return (
    <div className="space-y-8">
      {/* Primary Cumulative Totals Anchor */}
      <section className="rounded-xl border border-[#1E3124] bg-[#0D1510]">
        <div className="grid grid-cols-1 divide-y divide-[#1A2B20] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
          {/* Cumulative Buckets */}
          <div className="p-6 sm:p-8 lg:col-span-5">
            <p className="text-sm font-medium text-[#8DA695]">
              Total Buckets Taken So Far
            </p>
            <div className="mt-3 font-mono text-5xl font-bold tracking-tight text-[#F3FAF5] sm:text-6xl">
              {loading && !dashboard ? (
                <span className="inline-block h-14 w-36 animate-pulse rounded bg-[#18271D]" />
              ) : (
                <AnimatedNumber value={totalBuckets} />
              )}
            </div>
            <p className="mt-4 text-xs text-[#7B9483]">
              <span>Cumulative shop total</span>
              <span className="mx-2 text-[#35523E]" aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {dashboard?.totals.sessionsSinceReset ?? 0} sessions in active tally
              </span>
            </p>
          </div>

          {/* Cumulative Paakku Kannu */}
          <div className="p-6 sm:p-8 lg:col-span-5">
            <p className="text-sm font-medium text-[#8DA695]">
              Total Paakku Kannu Taken So Far
            </p>
            <div className="mt-3 font-mono text-5xl font-bold tracking-tight text-emerald-400 sm:text-6xl">
              {loading && !dashboard ? (
                <span className="inline-block h-14 w-44 animate-pulse rounded bg-[#18271D]" />
              ) : (
                <AnimatedNumber value={totalPaakku} />
              )}
            </div>
            <p className="mt-4 text-xs text-[#7B9483]">
              <span>Fixed conversion: 1 bucket = 10 paakku kannu</span>
              {dashboard?.totals.lastResetAt && (
                <>
                  <span className="mx-2 text-[#35523E]" aria-hidden="true">·</span>
                  <span>Reset {formatDateTime(dashboard.totals.lastResetAt)}</span>
                </>
              )}
            </p>
          </div>

          {/* Primary Operations Actions */}
          <div className="flex flex-col justify-center gap-3 p-6 sm:p-8 lg:col-span-2">
            <button
              type="button"
              onClick={() => onNavigate('counter')}
              className="inline-flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
            >
              <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Count Video</span>
            </button>

            <button
              type="button"
              onClick={onRefreshCurrentCount}
              className="inline-flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-[#253B2C] bg-[#121F17] px-4 py-2.5 text-sm font-medium text-[#D5E6DA] transition-colors hover:bg-[#192B20] focus-visible:outline-2 focus-visible:outline-emerald-500"
            >
              <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Refresh Count</span>
            </button>

            <button
              type="button"
              onClick={onRequestResetTotals}
              className="inline-flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-red-900/60 bg-transparent px-4 py-2 text-xs font-medium text-red-300 transition-colors hover:bg-red-950/50 hover:text-red-200 focus-visible:outline-2 focus-visible:outline-red-500"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Reset All Totals</span>
            </button>
          </div>
        </div>
      </section>

      {/* 4-Column Session & Operations Strip */}
      <section className="grid grid-cols-1 divide-y divide-[#1A2B20] rounded-xl border border-[#1E3124] bg-[#0B120E] sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
        <div className="p-5 sm:border-b sm:border-[#1A2B20] lg:border-b-0">
          <p className="text-xs font-medium text-[#849D8C]">Current Session Buckets</p>
          <p className="mt-2 font-mono text-3xl font-semibold text-[#F0F7F2]">
            <AnimatedNumber value={currentSessionBuckets} />
          </p>
          <p className="mt-2 truncate text-xs text-[#6F8877]">
            {draft.videoFilename ? draft.videoFilename : 'No video loaded yet'}
          </p>
        </div>

        <div className="p-5 sm:border-b sm:border-l sm:border-[#1A2B20] lg:border-b-0 lg:border-l-0">
          <p className="text-xs font-medium text-[#849D8C]">Current Session Paakku</p>
          <p className="mt-2 font-mono text-3xl font-semibold text-emerald-400">
            <AnimatedNumber value={currentSessionPaakku} />
          </p>
          <p className="mt-2 text-xs text-[#6F8877]">
            {draft.confirmedSessionNumber !== null
              ? `Saved as Session #${String(draft.confirmedSessionNumber).padStart(3, '0')}`
              : draft.status === 'processing'
                ? `Analyzing video (${Math.round(draft.progress)}%)`
                : 'Ready to count & confirm'}
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-[#849D8C]">Sessions Completed</p>
          <p className="mt-2 font-mono text-3xl font-semibold text-[#F0F7F2]">
            <AnimatedNumber value={totalSessions} />
          </p>
          <p className="mt-2 text-xs text-[#6F8877]">
            <span>All-time history: </span>
            <span className="font-mono tabular-nums text-[#B4CABB]">
              {(dashboard?.historyTotals.totalBuckets ?? 0).toLocaleString()} buckets
            </span>
          </p>
        </div>

        <div className="p-5 sm:border-l sm:border-[#1A2B20] lg:border-l-0">
          <p className="text-xs font-medium text-[#849D8C]">Last Counting Session</p>
          {lastSession ? (
            <>
              <p className="mt-2 font-mono text-lg font-semibold text-[#F0F7F2] tabular-nums">
                #{String(lastSession.sessionNumber).padStart(3, '0')} — {lastSession.finalBucketCount.toLocaleString()} buckets
              </p>
              <p className="mt-1.5 truncate text-xs text-[#7E9887]">
                <span className="font-mono tabular-nums text-emerald-400">
                  {lastSession.paakkuCount.toLocaleString()} paakku
                </span>
                <span className="mx-1.5 text-[#35523E]" aria-hidden="true">·</span>
                <span>{formatDateTime(lastSession.createdAt)}</span>
              </p>
            </>
          ) : (
            <>
              <p className="mt-2 text-base font-medium text-[#9BB2A2]">No sessions recorded</p>
              <p className="mt-1.5 text-xs text-[#6F8877]">
                Confirm a video count to start logging
              </p>
            </>
          )}
        </div>
      </section>

      {/* Visual Operations Guide + Recent Completed Sessions */}
      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
        {/* Recent Sessions Ledger */}
        <section className="flex flex-col rounded-xl border border-[#1E3124] bg-[#0D1510] lg:col-span-8">
          <div className="flex items-center justify-between gap-4 border-b border-[#1A2B20] px-6 py-4">
            <div>
              <h2 className="font-display text-base font-semibold text-[#EFF6F1]">
                Recent Counting Sessions
              </h2>
              <p className="mt-0.5 text-xs text-[#7B9483]">
                Stored permanently in SQLite · Persists across browser refresh
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-emerald-400 transition-colors hover:text-emerald-300"
            >
              <span>Full History</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {recentSessions.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 py-14 text-center">
              <History className="h-8 w-8 text-[#3E5C48]" aria-hidden="true" />
              <p className="mt-3 text-sm font-medium text-[#D5E6DA]">
                No completed counting sessions yet
              </p>
              <p className="mt-1 max-w-sm text-xs leading-relaxed text-[#7E9887]">
                Upload a shop recording (MP4, MOV, or AVI) or generate a sample bucket video to run live tracking and add to your cumulative total.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('counter')}
                className="mt-5 inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
              >
                <FileVideo className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Start First Video Count</span>
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[#1A2B20] text-xs font-medium text-[#7B9483]">
                    <th className="px-6 py-3">Session</th>
                    <th className="px-4 py-3">Video File</th>
                    <th className="px-4 py-3 text-right">Buckets</th>
                    <th className="px-4 py-3 text-right">Paakku Kannu</th>
                    <th className="px-6 py-3 text-right">Recorded</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#16251B]">
                  {recentSessions.map((session) => (
                    <tr
                      key={session.id}
                      className="transition-colors hover:bg-[#121F17]"
                    >
                      <td className="whitespace-nowrap px-6 py-3 font-mono text-xs font-semibold text-[#C8DBD0] tabular-nums">
                        #{String(session.sessionNumber).padStart(3, '0')}
                      </td>
                      <td className="max-w-[200px] truncate px-4 py-3 text-xs text-[#E4EFE7]">
                        {session.videoFilename}
                        {session.correctedBucketCount !== null && (
                          <span className="ml-2 text-[#86A390]">(Corrected)</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs font-semibold text-[#F0F7F2] tabular-nums">
                        {session.finalBucketCount.toLocaleString()}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs font-semibold text-emerald-400 tabular-nums">
                        {session.paakkuCount.toLocaleString()}
                      </td>
                      <td className="whitespace-nowrap px-6 py-3 text-right font-mono text-xs text-[#7F9887] tabular-nums">
                        {formatDateTime(session.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Shop Floor Reference & Workflow Panel */}
        <section className="flex flex-col overflow-hidden rounded-xl border border-[#1E3124] bg-[#0D1510] lg:col-span-4">
          <div className="relative h-44 w-full shrink-0 overflow-hidden bg-[#101C14]">
            <img
              src="/src/assets/images/arecanut_buckets_reference_1795751447310.jpg"
              alt="Overhead view of harvest buckets filled with fresh arecanuts on a wholesale shop floor"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0D1510] via-[#0D1510]/45 to-transparent" />
            <div className="absolute bottom-3 left-5 right-5">
              <p className="font-display text-sm font-semibold text-[#F0F7F2]">
                Duplicate-Free Zone Counting
              </p>
              <p className="mt-0.5 text-xs text-[#B3C8BA]">
                Each bucket receives a persistent Track ID across frames
              </p>
            </div>
          </div>

          <div className="flex flex-1 flex-col justify-between p-5">
            <div className="space-y-3 text-xs leading-relaxed text-[#95AE9D]">
              <p>
                <span className="font-semibold text-[#E5F2E9]">Refresh Count</span> clears only your active video workspace so you can count the next truckload while cumulative totals keep growing.
              </p>
              <p>
                <span className="font-semibold text-[#E5F2E9]">Reset All Totals</span> zeroes the cumulative counters for a new order cycle after confirmation while keeping every past record safe in Counting History.
              </p>
            </div>

            <div className="mt-5 flex items-center justify-between border-t border-[#1A2B20] pt-4 text-xs text-[#7E9887]">
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
                <span>Offline SQLite storage</span>
              </span>
              <button
                type="button"
                onClick={() => onNavigate('setup')}
                className="font-medium text-emerald-400 hover:text-emerald-300"
              >
                Model Guide
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
