import express from 'express';
import type { Request, Response } from 'express';
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PAAKKU_PER_BUCKET = 10;
const PORT = Number(process.env.PORT) || 3000;

// Ensure persistent SQLite data directory exists
const DATA_DIR = path.resolve(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'paakkucount.db');
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Initialize SQLite tables
db.exec(`
  CREATE TABLE IF NOT EXISTS cumulative_totals (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    total_buckets INTEGER NOT NULL DEFAULT 0,
    total_paakku INTEGER NOT NULL DEFAULT 0,
    sessions_since_reset INTEGER NOT NULL DEFAULT 0,
    last_reset_at TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS counting_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_number INTEGER NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    video_filename TEXT NOT NULL,
    ai_bucket_count INTEGER NOT NULL,
    corrected_bucket_count INTEGER,
    final_bucket_count INTEGER NOT NULL,
    paakku_count INTEGER NOT NULL,
    duration_seconds REAL NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT ''
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_created_at ON counting_sessions (created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_sessions_number ON counting_sessions (session_number DESC);
`);

// Ensure singleton cumulative_totals row exists
const nowIso = new Date().toISOString();
db.prepare(`
  INSERT OR IGNORE INTO cumulative_totals (id, total_buckets, total_paakku, sessions_since_reset, last_reset_at, updated_at)
  VALUES (1, 0, 0, 0, NULL, ?)
`).run(nowIso);

interface DbTotalsRow {
  total_buckets: number;
  total_paakku: number;
  sessions_since_reset: number;
  last_reset_at: string | null;
  updated_at: string;
}

interface DbSessionRow {
  id: number;
  session_number: number;
  created_at: string;
  video_filename: string;
  ai_bucket_count: number;
  corrected_bucket_count: number | null;
  final_bucket_count: number;
  paakku_count: number;
  duration_seconds: number;
  notes: string;
}

interface DbHistorySumRow {
  total_buckets: number | null;
  total_paakku: number | null;
  total_sessions: number;
}

function mapTotals(row: DbTotalsRow) {
  return {
    totalBuckets: row.total_buckets,
    totalPaakku: row.total_paakku,
    sessionsSinceReset: row.sessions_since_reset,
    lastResetAt: row.last_reset_at,
    updatedAt: row.updated_at,
  };
}

function mapSession(row: DbSessionRow) {
  return {
    id: row.id,
    sessionNumber: row.session_number,
    createdAt: row.created_at,
    videoFilename: row.video_filename,
    aiBucketCount: row.ai_bucket_count,
    correctedBucketCount: row.corrected_bucket_count,
    finalBucketCount: row.final_bucket_count,
    paakkuCount: row.paakku_count,
    durationSeconds: row.duration_seconds,
    notes: row.notes,
  };
}

function getDashboardSnapshot() {
  const totalsRow = db
    .prepare('SELECT total_buckets, total_paakku, sessions_since_reset, last_reset_at, updated_at FROM cumulative_totals WHERE id = 1')
    .get() as DbTotalsRow;

  const historySumRow = db
    .prepare('SELECT COALESCE(SUM(final_bucket_count), 0) AS total_buckets, COALESCE(SUM(paakku_count), 0) AS total_paakku, COUNT(*) AS total_sessions FROM counting_sessions')
    .get() as DbHistorySumRow;

  const recentRows = db
    .prepare('SELECT * FROM counting_sessions ORDER BY session_number DESC LIMIT 5')
    .all() as DbSessionRow[];

  return {
    totals: mapTotals(totalsRow),
    totalSessionsCompleted: historySumRow.total_sessions,
    historyTotals: {
      totalBuckets: historySumRow.total_buckets ?? 0,
      totalPaakku: historySumRow.total_paakku ?? 0,
      totalSessions: historySumRow.total_sessions,
    },
    lastSession: recentRows.length > 0 ? mapSession(recentRows[0]) : null,
    recentSessions: recentRows.map(mapSession),
  };
}

function sanitizeFilename(raw: unknown): string {
  if (typeof raw !== 'string') return 'untitled_video.mp4';
  const base = path.basename(raw.trim()).replace(/[\x00-\x1f\x7f<>:"|?*]/g, '');
  const clean = base.slice(0, 180);
  return clean.length > 0 ? clean : 'untitled_video.mp4';
}

function sanitizeNotes(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, 500);
}

function parseBucketInteger(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    return null;
  }
  if (value < 0 || value > 1_000_000) {
    return null;
  }
  return value;
}

const PYTHON_FILES_ALLOWLIST: Array<{
  filename: string;
  language: string;
  description: string;
}> = [
  {
    filename: 'app.py',
    language: 'python',
    description: 'Flask live webcam server with /video_feed MJPEG stream, session save, refresh, and reset endpoints',
  },
  {
    filename: 'detector.py',
    language: 'python',
    description: 'Real-time OpenCV VideoCapture + YOLOv8 ByteTrack live bucket tracker with counting-line deduplication',
  },
  {
    filename: 'database.py',
    language: 'python',
    description: 'Persistent SQLite schema and transactional session/cumulative totals manager',
  },
  {
    filename: 'requirements.txt',
    language: 'text',
    description: 'Python dependencies for local Windows / VS Code live webcam execution',
  },
  {
    filename: 'README_WINDOWS.md',
    language: 'markdown',
    description: 'VS Code & Windows localhost webcam setup, permission troubleshooting, and custom YOLOv8 training guide',
  },
];

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', database: 'sqlite', paakkuPerBucket: PAAKKU_PER_BUCKET });
  });

  // Live Dashboard Snapshot
  app.get('/api/dashboard', (_req: Request, res: Response) => {
    try {
      res.json(getDashboardSnapshot());
    } catch (err) {
      console.error('Failed to load dashboard:', err);
      res.status(500).json({ error: 'Failed to load dashboard data from SQLite database.' });
    }
  });

  // List & Search Counting History
  app.get('/api/sessions', (req: Request, res: Response) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
      const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all';

      const conditions: string[] = [];
      const params: Array<string | number> = [];

      if (q.length > 0) {
        const pattern = `%${q}%`;
        conditions.push(
          '(video_filename LIKE ? OR notes LIKE ? OR CAST(session_number AS TEXT) LIKE ? OR created_at LIKE ?)'
        );
        params.push(pattern, pattern, pattern, pattern);
      }

      if (filter === 'corrected') {
        conditions.push('corrected_bucket_count IS NOT NULL');
      } else if (filter === 'ai') {
        conditions.push('corrected_bucket_count IS NULL');
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = db
        .prepare(`SELECT * FROM counting_sessions ${whereClause} ORDER BY session_number DESC`)
        .all(...params) as DbSessionRow[];

      const historySumRow = db
        .prepare(
          'SELECT COALESCE(SUM(final_bucket_count), 0) AS total_buckets, COALESCE(SUM(paakku_count), 0) AS total_paakku, COUNT(*) AS total_sessions FROM counting_sessions'
        )
        .get() as DbHistorySumRow;

      const totalsRow = db
        .prepare(
          'SELECT total_buckets, total_paakku, sessions_since_reset, last_reset_at, updated_at FROM cumulative_totals WHERE id = 1'
        )
        .get() as DbTotalsRow;

      res.json({
        sessions: rows.map(mapSession),
        historyTotals: {
          totalBuckets: historySumRow.total_buckets ?? 0,
          totalPaakku: historySumRow.total_paakku ?? 0,
          totalSessions: historySumRow.total_sessions,
        },
        cumulativeTotals: mapTotals(totalsRow),
      });
    } catch (err) {
      console.error('Failed to query sessions:', err);
      res.status(500).json({ error: 'Failed to retrieve counting history.' });
    }
  });

  // Confirm & Persist a Counting Session (atomically updates cumulative totals)
  app.post('/api/sessions', (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const videoFilename = sanitizeFilename(body.videoFilename);
      const aiBucketCount = parseBucketInteger(body.aiBucketCount);

      if (aiBucketCount === null) {
        res.status(400).json({ error: 'aiBucketCount must be a non-negative integer.' });
        return;
      }

      let correctedBucketCount: number | null = null;
      if (body.correctedBucketCount !== null && body.correctedBucketCount !== undefined) {
        const parsedCorrected = parseBucketInteger(body.correctedBucketCount);
        if (parsedCorrected === null) {
          res.status(400).json({ error: 'correctedBucketCount must be a non-negative integer or null.' });
          return;
        }
        if (parsedCorrected !== aiBucketCount) {
          correctedBucketCount = parsedCorrected;
        }
      }

      const finalBucketCount = correctedBucketCount ?? aiBucketCount;
      const paakkuCount = finalBucketCount * PAAKKU_PER_BUCKET;

      const rawDuration = Number(body.durationSeconds ?? 0);
      const durationSeconds =
        Number.isFinite(rawDuration) && rawDuration >= 0 && rawDuration <= 86400
          ? Math.round(rawDuration * 10) / 10
          : 0;
      const notes = sanitizeNotes(body.notes);
      const createdAt = new Date().toISOString();

      const saveTransaction = db.transaction(() => {
        const maxRow = db
          .prepare('SELECT COALESCE(MAX(session_number), 0) AS max_num FROM counting_sessions')
          .get() as { max_num: number };
        const nextSessionNumber = maxRow.max_num + 1;

        const insertResult = db
          .prepare(`
            INSERT INTO counting_sessions (
              session_number, created_at, video_filename,
              ai_bucket_count, corrected_bucket_count,
              final_bucket_count, paakku_count, duration_seconds, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .run(
            nextSessionNumber,
            createdAt,
            videoFilename,
            aiBucketCount,
            correctedBucketCount,
            finalBucketCount,
            paakkuCount,
            durationSeconds,
            notes
          );

        db.prepare(`
          UPDATE cumulative_totals
          SET total_buckets = total_buckets + ?,
              total_paakku = total_paakku + ?,
              sessions_since_reset = sessions_since_reset + 1,
              updated_at = ?
          WHERE id = 1
        `).run(finalBucketCount, paakkuCount, createdAt);

        const created = db
          .prepare('SELECT * FROM counting_sessions WHERE id = ?')
          .get(insertResult.lastInsertRowid) as DbSessionRow;

        return mapSession(created);
      });

      const session = saveTransaction();
      res.status(201).json({
        session,
        dashboard: getDashboardSnapshot(),
      });
    } catch (err) {
      console.error('Failed to save session:', err);
      res.status(500).json({ error: 'Failed to save counting session to SQLite database.' });
    }
  });

  // Manually update / correct an existing session record
  app.patch('/api/sessions/:id', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid session ID.' });
        return;
      }

      const existing = db
        .prepare('SELECT * FROM counting_sessions WHERE id = ?')
        .get(id) as DbSessionRow | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Counting session not found.' });
        return;
      }

      const body = req.body ?? {};
      const parsedCount = parseBucketInteger(body.correctedBucketCount);
      if (parsedCount === null) {
        res.status(400).json({ error: 'correctedBucketCount must be a non-negative integer.' });
        return;
      }

      const notes = body.notes !== undefined ? sanitizeNotes(body.notes) : existing.notes;
      const correctedVal = parsedCount === existing.ai_bucket_count ? null : parsedCount;
      const newFinal = parsedCount;
      const newPaakku = newFinal * PAAKKU_PER_BUCKET;
      const deltaBuckets = newFinal - existing.final_bucket_count;
      const deltaPaakku = newPaakku - existing.paakku_count;
      const updatedAt = new Date().toISOString();

      const updateTransaction = db.transaction(() => {
        db.prepare(`
          UPDATE counting_sessions
          SET corrected_bucket_count = ?,
              final_bucket_count = ?,
              paakku_count = ?,
              notes = ?
          WHERE id = ?
        `).run(correctedVal, newFinal, newPaakku, notes, id);

        const totalsRow = db
          .prepare('SELECT total_buckets, total_paakku, last_reset_at FROM cumulative_totals WHERE id = 1')
          .get() as { total_buckets: number; total_paakku: number; last_reset_at: string | null };

        // Only adjust cumulative totals if this session belongs to the current accumulation window
        const inActiveWindow = !totalsRow.last_reset_at || existing.created_at >= totalsRow.last_reset_at;
        if (inActiveWindow && deltaBuckets !== 0) {
          const nextTotalBuckets = Math.max(0, totalsRow.total_buckets + deltaBuckets);
          const nextTotalPaakku = Math.max(0, totalsRow.total_paakku + deltaPaakku);
          db.prepare(`
            UPDATE cumulative_totals
            SET total_buckets = ?,
                total_paakku = ?,
                updated_at = ?
            WHERE id = 1
          `).run(nextTotalBuckets, nextTotalPaakku, updatedAt);
        }

        const updatedRow = db
          .prepare('SELECT * FROM counting_sessions WHERE id = ?')
          .get(id) as DbSessionRow;

        return mapSession(updatedRow);
      });

      const updatedSession = updateTransaction();
      res.json({ session: updatedSession, dashboard: getDashboardSnapshot() });
    } catch (err) {
      console.error('Failed to update session:', err);
      res.status(500).json({ error: 'Failed to update session record.' });
    }
  });

  // Delete an individual history record
  app.delete('/api/sessions/:id', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid session ID.' });
        return;
      }

      const subtractFromTotals = req.query.subtractFromTotals === 'true';

      const deleteTransaction = db.transaction(() => {
        const existing = db
          .prepare('SELECT * FROM counting_sessions WHERE id = ?')
          .get(id) as DbSessionRow | undefined;

        if (!existing) {
          return null;
        }

        db.prepare('DELETE FROM counting_sessions WHERE id = ?').run(id);

        if (subtractFromTotals) {
          const totalsRow = db
            .prepare('SELECT total_buckets, total_paakku, sessions_since_reset FROM cumulative_totals WHERE id = 1')
            .get() as { total_buckets: number; total_paakku: number; sessions_since_reset: number };

          const nextBuckets = Math.max(0, totalsRow.total_buckets - existing.final_bucket_count);
          const nextPaakku = Math.max(0, totalsRow.total_paakku - existing.paakku_count);
          const nextCount = Math.max(0, totalsRow.sessions_since_reset - 1);

          db.prepare(`
            UPDATE cumulative_totals
            SET total_buckets = ?,
                total_paakku = ?,
                sessions_since_reset = ?,
                updated_at = ?
            WHERE id = 1
          `).run(nextBuckets, nextPaakku, nextCount, new Date().toISOString());
        }

        return existing;
      });

      const deleted = deleteTransaction();
      if (!deleted) {
        res.status(404).json({ error: 'Counting session not found.' });
        return;
      }

      res.json({ deletedId: id, dashboard: getDashboardSnapshot() });
    } catch (err) {
      console.error('Failed to delete session:', err);
      res.status(500).json({ error: 'Failed to delete session record.' });
    }
  });

  // Reset Overall Cumulative Totals ONLY (preserves all counting history records)
  app.post('/api/totals/reset', (req: Request, res: Response) => {
    try {
      if (req.body?.confirm !== true) {
        res.status(400).json({ error: 'Explicit confirmation is required to reset cumulative totals.' });
        return;
      }

      const now = new Date().toISOString();
      db.prepare(`
        UPDATE cumulative_totals
        SET total_buckets = 0,
            total_paakku = 0,
            sessions_since_reset = 0,
            last_reset_at = ?,
            updated_at = ?
        WHERE id = 1
      `).run(now, now);

      res.json({
        resetAt: now,
        dashboard: getDashboardSnapshot(),
      });
    } catch (err) {
      console.error('Failed to reset cumulative totals:', err);
      res.status(500).json({ error: 'Failed to reset cumulative totals.' });
    }
  });

  // Serve allowlisted Python Flask + OpenCV + YOLOv8 + SQLite source files for local Windows inspection
  app.get('/api/python-files', (_req: Request, res: Response) => {
    try {
      const pythonDir = path.resolve(__dirname, 'python_backend');
      const files = PYTHON_FILES_ALLOWLIST.map((entry) => {
        const resolved = path.resolve(pythonDir, entry.filename);
        if (!resolved.startsWith(pythonDir + path.sep)) {
          throw new Error('Blocked unsafe file path resolution.');
        }
        const content = fs.existsSync(resolved) ? fs.readFileSync(resolved, 'utf-8') : '';
        return {
          filename: entry.filename,
          path: `python_backend/${entry.filename}`,
          language: entry.language,
          description: entry.description,
          content,
        };
      });
      res.json({ files });
    } catch (err) {
      console.error('Failed to read Python source files:', err);
      res.status(500).json({ error: 'Failed to load Python backend source files.' });
    }
  });

  // Mount Vite dev middleware or serve static production build
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PaakkuCount AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
