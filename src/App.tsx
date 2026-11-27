import { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  History,
  LayoutDashboard,
  Menu,
  RotateCcw,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import {
  type ActiveSessionDraft,
  type DashboardData,
  type NavTab,
} from './types';
import {
  createCountingSession,
  fetchDashboard,
  resetCumulativeTotals,
} from './utils/api';
import { ConfirmDialog } from './components/ConfirmDialog';
import { DashboardView } from './components/DashboardView';
import { HistoryView } from './components/HistoryView';
import { SetupDocsView } from './components/SetupDocsView';
import { VideoCounterView } from './components/VideoCounterView';

const INITIAL_DRAFT: ActiveSessionDraft = {
  videoUrl: null,
  videoFilename: '',
  videoDuration: 0,
  isSampleVideo: false,
  status: 'idle',
  progress: 0,
  aiBucketCount: 0,
  manualOverride: null,
  notes: '',
  errorMessage: null,
  trackedActiveCount: 0,
  framesAnalyzed: 0,
  confirmedSessionNumber: null,
};

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  breadcrumb: string;
  icon: typeof LayoutDashboard;
}> = [
  {
    id: 'dashboard',
    label: 'Live Dashboard',
    breadcrumb: 'Operations / Live Dashboard',
    icon: LayoutDashboard,
  },
  {
    id: 'counter',
    label: 'Video Counter',
    breadcrumb: 'Operations / Video Bucket Counter',
    icon: Video,
  },
  {
    id: 'history',
    label: 'Counting History',
    breadcrumb: 'Records / Counting History',
    icon: History,
  },
  {
    id: 'setup',
    label: 'Python & Model Guide',
    breadcrumb: 'System / Local Setup & Model Limitations',
    icon: BookOpen,
  },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [loadingDashboard, setLoadingDashboard] = useState(true);
  const [draft, setDraft] = useState<ActiveSessionDraft>(INITIAL_DRAFT);

  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resettingTotals, setResettingTotals] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const notify = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => setToastMessage(null), 3600);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  const loadDashboard = useCallback(async () => {
    setLoadingDashboard(true);
    try {
      const data = await fetchDashboard();
      setDashboard(data);
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Could not reach the SQLite backend server.'
      );
    } finally {
      setLoadingDashboard(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  // Refresh Count: resets ONLY the current session workspace, never touches cumulative totals or history
  const handleRefreshCurrentCount = useCallback(() => {
    setDraft((prev) => {
      if (prev.videoUrl) {
        URL.revokeObjectURL(prev.videoUrl);
      }
      return { ...INITIAL_DRAFT };
    });
    notify('Current session reset to 0. Cumulative totals and history remain unchanged.');
  }, [notify]);

  // Confirm & persist a counting session into SQLite + accumulate totals
  const handleConfirmSession = useCallback(
    async (payload: {
      videoFilename: string;
      aiBucketCount: number;
      correctedBucketCount: number | null;
      durationSeconds: number;
      notes: string;
    }): Promise<number> => {
      const res = await createCountingSession(payload);
      setDashboard(res.dashboard);
      notify(
        `Session #${String(res.session.sessionNumber).padStart(3, '0')} saved: +${res.session.finalBucketCount.toLocaleString()} buckets (${res.session.paakkuCount.toLocaleString()} paakku).`
      );
      return res.session.sessionNumber;
    },
    [notify]
  );

  // Reset All Totals: zeroes cumulative buckets & paakku ONLY after explicit confirmation; keeps history intact
  const handleConfirmResetTotals = async () => {
    setResettingTotals(true);
    try {
      const res = await resetCumulativeTotals();
      setDashboard(res.dashboard);
      setResetModalOpen(false);
      notify('Cumulative totals reset to 0. All counting history records were preserved.');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Failed to reset cumulative totals.'
      );
    } finally {
      setResettingTotals(false);
    }
  };

  const currentNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];

  return (
    <div className="flex min-h-screen bg-[#070B08] text-[#EFF6F1]">
      {/* Mobile Sidebar Backdrop */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left Sidebar Navigation */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-[#1A2B20] bg-[#0A110C] transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-[#1A2B20] px-6">
          <button
            type="button"
            onClick={() => {
              setActiveTab('dashboard');
              setMobileNavOpen(false);
            }}
            className="font-display text-lg font-bold tracking-tight text-[#F3FAF5] whitespace-nowrap"
          >
            PaakkuCount <span className="text-emerald-400">AI</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation menu"
            className="rounded-lg p-1.5 text-[#849D8C] hover:bg-[#15241A] hover:text-white lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-5" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileNavOpen(false);
                }}
                className={`flex w-full items-center gap-3 whitespace-nowrap rounded-lg px-3.5 py-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-emerald-500 ${
                  active
                    ? 'bg-[#15281C] text-[#F3FAF5]'
                    : 'text-[#8DA695] hover:bg-[#101C14] hover:text-[#D9EAE0]'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    active ? 'text-emerald-400' : 'text-[#6D8776]'
                  }`}
                  aria-hidden="true"
                />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Sidebar Persistent Totals Quick Readout & Separate Controls */}
        <div className="border-t border-[#1A2B20] p-4">
          <div className="space-y-1.5 px-1 text-xs">
            <div className="flex items-center justify-between text-[#849D8C]">
              <span>Cumulative Buckets</span>
              <span className="font-mono font-semibold text-[#F0F7F2] tabular-nums">
                {(dashboard?.totals.totalBuckets ?? 0).toLocaleString()}
              </span>
            </div>
            <div className="flex items-center justify-between text-[#849D8C]">
              <span>Cumulative Paakku</span>
              <span className="font-mono font-semibold text-emerald-400 tabular-nums">
                {(dashboard?.totals.totalPaakku ?? 0).toLocaleString()}
              </span>
            </div>
            <p className="pt-1 text-[11px] text-[#647D6C]">
              1 bucket = 10 paakku kannu
            </p>
          </div>

          <div className="mt-4 space-y-2 border-t border-[#18271D] pt-4">
            <button
              type="button"
              onClick={() => {
                handleRefreshCurrentCount();
                setActiveTab('counter');
                setMobileNavOpen(false);
              }}
              className="flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-[#243A2B] bg-[#111E16] px-3 py-2 text-xs font-medium text-[#D5E6DA] transition-colors hover:bg-[#192C20]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Start New Count</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setResetModalOpen(true);
                setMobileNavOpen(false);
              }}
              className="flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-red-900/50 bg-transparent px-3 py-2 text-xs font-medium text-red-300 transition-colors hover:bg-red-950/45"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset All Totals</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar Contract: Breadcrumb Left, Single Primary Action Right */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-[#1A2B20] bg-[#070B08]/95 px-4 backdrop-blur-xs sm:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg p-2 text-[#9BB2A2] hover:bg-[#142219] hover:text-white lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="truncate text-sm font-medium text-[#9BB2A2]">
              {currentNav.breadcrumb}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {activeTab !== 'counter' ? (
              <button
                type="button"
                onClick={() => setActiveTab('counter')}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
              >
                <Video className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>New Video Count</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('dashboard')}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-[#24392A] bg-[#121F17] px-4 py-2 text-xs font-medium text-[#D5E6DA] transition-colors hover:bg-[#192B20]"
              >
                <LayoutDashboard className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>View Dashboard</span>
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main className="mx-auto w-full max-w-[1360px] flex-1 px-4 py-6 sm:px-8 sm:py-8">
          {activeTab === 'dashboard' && (
            <DashboardView
              dashboard={dashboard}
              loading={loadingDashboard}
              draft={draft}
              onNavigate={setActiveTab}
              onRefreshCurrentCount={handleRefreshCurrentCount}
              onRequestResetTotals={() => setResetModalOpen(true)}
            />
          )}

          {activeTab === 'counter' && (
            <VideoCounterView
              draft={draft}
              dashboard={dashboard}
              onUpdateDraft={setDraft}
              onRefreshCurrentCount={handleRefreshCurrentCount}
              onConfirmSession={handleConfirmSession}
            />
          )}

          {activeTab === 'history' && (
            <HistoryView
              onDashboardChanged={setDashboard}
              onNotify={notify}
            />
          )}

          {activeTab === 'setup' && <SetupDocsView />}
        </main>
      </div>

      {/* Confirmation Popup for Reset All Totals */}
      <ConfirmDialog
        open={resetModalOpen}
        title="Reset Overall Cumulative Totals?"
        description={`This will reset Total Buckets (${(dashboard?.totals.totalBuckets ?? 0).toLocaleString()}) and Total Paakku Kannu (${(dashboard?.totals.totalPaakku ?? 0).toLocaleString()}) back to 0 for a new order cycle. Your completed Counting History records will NOT be deleted.`}
        confirmLabel="Reset All Totals"
        tone="danger"
        loading={resettingTotals}
        onConfirm={handleConfirmResetTotals}
        onCancel={() => setResetModalOpen(false)}
      />

      {/* Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-5 bottom-5 z-50 flex max-w-md items-center gap-2.5 rounded-lg border border-emerald-700/50 bg-[#0D1A12] px-4 py-3 text-xs font-medium text-[#ECFDF5] shadow-xl"
        >
          <Check className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
