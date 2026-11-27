import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Download,
  Edit3,
  History,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { CountingSession, DashboardData, SessionsResponse } from '../types';
import {
  deleteCountingSession,
  fetchSessions,
  updateCountingSession,
} from '../utils/api';
import { AnimatedNumber } from './AnimatedNumber';
import { ConfirmDialog } from './ConfirmDialog';

interface HistoryViewProps {
  onDashboardChanged: (dashboard: DashboardData) => void;
  onNotify: (message: string) => void;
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

export function HistoryView({ onDashboardChanged, onNotify }: HistoryViewProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'ai' | 'corrected'>('all');
  const [data, setData] = useState<SessionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Delete confirmation dialog state
  const [deleteTarget, setDeleteTarget] = useState<CountingSession | null>(null);
  const [subtractOnDelete, setSubtractOnDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Inline count correction state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editCount, setEditCount] = useState<string>('');
  const [savingEdit, setSavingEdit] = useState(false);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchSessions(query, filter);
      setData(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load counting history.');
    } finally {
      setLoading(false);
    }
  }, [query, filter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadHistory();
    }, 140);
    return () => clearTimeout(timer);
  }, [loadHistory]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await deleteCountingSession(deleteTarget.id, subtractOnDelete);
      onDashboardChanged(res.dashboard);
      setDeleteTarget(null);
      setSubtractOnDelete(false);
      onNotify(
        `Deleted Session #${String(deleteTarget.sessionNumber).padStart(3, '0')} from history.`
      );
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete session.');
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveEdit = async (session: CountingSession) => {
    const parsed = parseInt(editCount, 10);
    if (Number.isNaN(parsed) || parsed < 0 || parsed > 1_000_000) {
      setError('Corrected count must be a non-negative integer.');
      return;
    }
    setSavingEdit(true);
    setError(null);
    try {
      const res = await updateCountingSession(session.id, {
        correctedBucketCount: parsed,
      });
      onDashboardChanged(res.dashboard);
      setEditingId(null);
      onNotify(
        `Updated Session #${String(session.sessionNumber).padStart(3, '0')} to ${parsed.toLocaleString()} buckets.`
      );
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update session.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleExportCsv = () => {
    const sessions = data?.sessions ?? [];
    if (sessions.length === 0) return;

    const escapeCsv = (val: string | number | null) => {
      const s = val === null ? '' : String(val);
      return `"${s.replace(/"/g, '""')}"`;
    };

    const headers = [
      'Session Number',
      'Date & Time',
      'Video Filename',
      'Final Buckets',
      'Paakku Kannu',
      'AI Count',
      'Corrected Count',
      'Notes',
    ];
    const rows = sessions.map((s) =>
      [
        s.sessionNumber,
        s.createdAt,
        s.videoFilename,
        s.finalBucketCount,
        s.paakkuCount,
        s.aiBucketCount,
        s.correctedBucketCount ?? '',
        s.notes,
      ]
        .map(escapeCsv)
        .join(',')
    );

    const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `paakkucount_history_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sessions = data?.sessions ?? [];
  const cumTotals = data?.cumulativeTotals;
  const histTotals = data?.historyTotals;

  return (
    <div className="space-y-6">
      {/* Dual Summary Strip: Cumulative Totals vs All-Time History Totals */}
      <section className="grid grid-cols-1 divide-y divide-[#1A2B20] rounded-xl border border-[#1E3124] bg-[#0D1510] md:grid-cols-2 md:divide-x md:divide-y-0">
        <div className="p-6">
          <p className="text-xs font-medium text-[#849D8C]">
            Current Cumulative Totals (Active Order Cycle)
          </p>
          <div className="mt-2.5 flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <span className="font-mono text-3xl font-bold text-[#F3FAF5]">
              <AnimatedNumber value={cumTotals?.totalBuckets ?? 0} />{' '}
              <span className="text-sm font-normal text-[#849D8C]">buckets</span>
            </span>
            <span className="font-mono text-2xl font-bold text-emerald-400">
              <AnimatedNumber value={cumTotals?.totalPaakku ?? 0} />{' '}
              <span className="text-sm font-normal text-[#79A68B]">paakku kannu</span>
            </span>
          </div>
          <p className="mt-2 text-xs text-[#6F8877]">
            {cumTotals?.lastResetAt
              ? `Active tally since reset on ${formatDateTime(cumTotals.lastResetAt)}`
              : 'Accumulating continuously across all sessions'}
          </p>
        </div>

        <div className="p-6">
          <p className="text-xs font-medium text-[#849D8C]">
            Total Quantities From Recorded History
          </p>
          <div className="mt-2.5 flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <span className="font-mono text-3xl font-bold text-[#F3FAF5]">
              <AnimatedNumber value={histTotals?.totalBuckets ?? 0} />{' '}
              <span className="text-sm font-normal text-[#849D8C]">buckets</span>
            </span>
            <span className="font-mono text-2xl font-bold text-[#B3D8BE]">
              <AnimatedNumber value={histTotals?.totalPaakku ?? 0} />{' '}
              <span className="text-sm font-normal text-[#7E9887]">paakku kannu</span>
            </span>
          </div>
          <p className="mt-2 font-mono text-xs text-[#6F8877] tabular-nums">
            {histTotals?.totalSessions ?? 0} stored counting sessions in SQLite
          </p>
        </div>
      </section>

      {/* Search, Filter & Export Bar */}
      <section className="rounded-xl border border-[#1E3124] bg-[#0D1510]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1A2B20] px-5 py-4">
          <div className="relative w-full max-w-sm flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#6B8473]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search camera source, session #, or note..."
              className="w-full rounded-lg border border-[#24392A] bg-[#080E0A] py-2 pr-3 pl-9 text-xs text-[#EFF6F1] placeholder-[#5C7564] focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 rounded-lg border border-[#1D2F22] bg-[#080E0A] p-1">
              {(
                [
                  ['all', 'All Sessions'],
                  ['ai', 'Auto Count'],
                  ['corrected', 'Corrected'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`whitespace-nowrap rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    filter === key
                      ? 'bg-[#192D20] text-[#F0F7F2]'
                      : 'text-[#849D8C] hover:text-[#D5E6DA]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={sessions.length === 0}
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#253B2C] bg-[#121F17] px-3.5 py-2 text-xs font-medium text-[#D5E6DA] transition-colors hover:bg-[#192B20] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="border-b border-red-900/50 bg-red-950/35 px-5 py-3 text-xs text-red-200">
            {error}
          </div>
        )}

        {/* History Table */}
        {loading && !data ? (
          <div className="space-y-3 p-6">
            {[1, 2, 3, 4].map((row) => (
              <div
                key={row}
                className="h-10 w-full animate-pulse rounded bg-[#142219]"
              />
            ))}
          </div>
        ) : sessions.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <History className="h-8 w-8 text-[#3E5C48]" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-[#D5E6DA]">
              {query || filter !== 'all'
                ? 'No sessions match your search filter'
                : 'No counting sessions saved yet'}
            </p>
            <p className="mt-1 text-xs text-[#7B9483]">
              {query || filter !== 'all'
                ? 'Try clearing your search text or switching back to All Sessions.'
                : 'Start the live camera, count passing buckets, and click Save Session to log records permanently in SQLite.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#1A2B20] text-[#7B9483]">
                  <th className="whitespace-nowrap px-5 py-3 font-medium">Session #</th>
                  <th className="whitespace-nowrap px-4 py-3 font-medium">Date &amp; Time</th>
                  <th className="whitespace-nowrap px-4 py-3 font-medium">Camera Source</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-medium">
                    Buckets Counted
                  </th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-medium">
                    Paakku Kannu
                  </th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-medium">
                    Auto Count
                  </th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-medium">
                    Corrected Count
                  </th>
                  <th className="whitespace-nowrap px-5 py-3 text-right font-medium">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#16251B]">
                {sessions.map((session) => {
                  const isEditing = editingId === session.id;
                  return (
                    <tr
                      key={session.id}
                      className="transition-colors hover:bg-[#121F17]"
                    >
                      <td className="whitespace-nowrap px-5 py-3.5 font-mono font-semibold text-[#D0E2D6] tabular-nums">
                        #{String(session.sessionNumber).padStart(3, '0')}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 font-mono text-[#8CA694] tabular-nums">
                        {formatDateTime(session.createdAt)}
                      </td>
                      <td className="max-w-[240px] px-4 py-3.5">
                        <div className="truncate font-medium text-[#EFF6F1]">
                          {session.videoFilename}
                        </div>
                        {session.notes && (
                          <div className="mt-0.5 truncate text-[11px] text-[#758E7D]">
                            {session.notes}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right font-mono font-semibold text-[#F3FAF5] tabular-nums">
                        {isEditing ? (
                          <input
                            type="number"
                            min={0}
                            max={1000000}
                            value={editCount}
                            onChange={(e) => setEditCount(e.target.value)}
                            className="w-24 rounded border border-emerald-500 bg-[#070B08] px-2 py-1 text-right font-mono text-xs text-white focus:outline-none"
                          />
                        ) : (
                          session.finalBucketCount.toLocaleString()
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right font-mono font-semibold text-emerald-400 tabular-nums">
                        {isEditing
                          ? ((parseInt(editCount, 10) || 0) * 10).toLocaleString()
                          : session.paakkuCount.toLocaleString()}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right font-mono text-[#9BB2A2] tabular-nums">
                        {session.aiBucketCount.toLocaleString()}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right font-mono tabular-nums">
                        {session.correctedBucketCount !== null ? (
                          <span className="text-amber-300">
                            {session.correctedBucketCount.toLocaleString()}
                          </span>
                        ) : (
                          <span className="text-[#566E5E]">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-right">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={savingEdit}
                              onClick={() => handleSaveEdit(session)}
                              aria-label="Save corrected count"
                              className="rounded p-1.5 text-emerald-400 hover:bg-emerald-950/60"
                            >
                              <Check className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              disabled={savingEdit}
                              onClick={() => setEditingId(null)}
                              aria-label="Cancel edit"
                              className="rounded p-1.5 text-[#8CA694] hover:bg-[#192B20]"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(session.id);
                                setEditCount(String(session.finalBucketCount));
                              }}
                              aria-label={`Correct count for Session ${session.sessionNumber}`}
                              className="rounded p-1.5 text-[#8CA694] transition-colors hover:bg-[#1A2D21] hover:text-[#EFF6F1]"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteTarget(session);
                                setSubtractOnDelete(false);
                              }}
                              aria-label={`Delete Session ${session.sessionNumber}`}
                              className="rounded p-1.5 text-[#8CA694] transition-colors hover:bg-red-950/50 hover:text-red-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={
          deleteTarget
            ? `Delete Session #${String(deleteTarget.sessionNumber).padStart(3, '0')}?`
            : 'Delete Session?'
        }
        description={
          deleteTarget
            ? `This permanently removes "${deleteTarget.videoFilename}" (${deleteTarget.finalBucketCount.toLocaleString()} buckets / ${deleteTarget.paakkuCount.toLocaleString()} paakku kannu) from your SQLite counting history.`
            : ''
        }
        confirmLabel="Delete Record"
        tone="danger"
        loading={deleting}
        checkboxLabel="Also subtract this session's count from the current cumulative totals"
        checkboxChecked={subtractOnDelete}
        onCheckboxChange={setSubtractOnDelete}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          setDeleteTarget(null);
          setSubtractOnDelete(false);
        }}
      />
    </div>
  );
}
