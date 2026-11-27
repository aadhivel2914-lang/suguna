"""
PaakkuCount AI - SQLite Persistence Layer (Python Flask Backend)
Stores counting sessions, AI counts, manual corrections, and cumulative totals.
1 bucket = 10 paakku kannu.
"""

import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

PAAKKU_PER_BUCKET = 10


def _resolve_db_path() -> Path:
    override = os.environ.get("SQLITE_DB_PATH")
    if override:
        return Path(override)
    if os.environ.get("VERCEL"):
        return Path("/tmp/paakkucount.db")
    return Path(__file__).resolve().parent / "paakkucount.db"


DB_PATH = _resolve_db_path()


def get_connection() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    return conn


def init_db() -> None:
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        conn.executescript(
            """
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
            """
        )
        conn.execute(
            """
            INSERT OR IGNORE INTO cumulative_totals
            (id, total_buckets, total_paakku, sessions_since_reset, last_reset_at, updated_at)
            VALUES (1, 0, 0, 0, NULL, ?)
            """,
            (now,),
        )


def get_dashboard_data() -> Dict[str, Any]:
    with get_connection() as conn:
        totals = conn.execute(
            "SELECT * FROM cumulative_totals WHERE id = 1"
        ).fetchone()
        history_sum = conn.execute(
            """
            SELECT COALESCE(SUM(final_bucket_count), 0) AS total_buckets,
                   COALESCE(SUM(paakku_count), 0) AS total_paakku,
                   COUNT(*) AS total_sessions
            FROM counting_sessions
            """
        ).fetchone()
        recent = conn.execute(
            "SELECT * FROM counting_sessions ORDER BY session_number DESC LIMIT 5"
        ).fetchall()

    return {
        "totals": {
            "totalBuckets": totals["total_buckets"],
            "totalPaakku": totals["total_paakku"],
            "sessionsSinceReset": totals["sessions_since_reset"],
            "lastResetAt": totals["last_reset_at"],
            "updatedAt": totals["updated_at"],
        },
        "totalSessionsCompleted": history_sum["total_sessions"],
        "historyTotals": {
            "totalBuckets": history_sum["total_buckets"],
            "totalPaakku": history_sum["total_paakku"],
            "totalSessions": history_sum["total_sessions"],
        },
        "lastSession": _row_to_session(recent[0]) if recent else None,
        "recentSessions": [_row_to_session(r) for r in recent],
    }


def save_session(
    video_filename: str,
    ai_bucket_count: int,
    corrected_bucket_count: Optional[int] = None,
    duration_seconds: float = 0.0,
    notes: str = "",
) -> Dict[str, Any]:
    final_buckets = (
        corrected_bucket_count
        if corrected_bucket_count is not None
        else ai_bucket_count
    )
    paakku_count = final_buckets * PAAKKU_PER_BUCKET
    now = datetime.now(timezone.utc).isoformat()

    with get_connection() as conn:
        max_num = conn.execute(
            "SELECT COALESCE(MAX(session_number), 0) AS m FROM counting_sessions"
        ).fetchone()["m"]
        next_num = max_num + 1

        cursor = conn.execute(
            """
            INSERT INTO counting_sessions (
                session_number, created_at, video_filename,
                ai_bucket_count, corrected_bucket_count,
                final_bucket_count, paakku_count, duration_seconds, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                next_num,
                now,
                video_filename,
                ai_bucket_count,
                corrected_bucket_count if corrected_bucket_count != ai_bucket_count else None,
                final_buckets,
                paakku_count,
                round(duration_seconds, 1),
                notes[:500],
            ),
        )

        conn.execute(
            """
            UPDATE cumulative_totals
            SET total_buckets = total_buckets + ?,
                total_paakku = total_paakku + ?,
                sessions_since_reset = sessions_since_reset + 1,
                updated_at = ?
            WHERE id = 1
            """,
            (final_buckets, paakku_count, now),
        )

        created = conn.execute(
            "SELECT * FROM counting_sessions WHERE id = ?", (cursor.lastrowid,)
        ).fetchone()

    return _row_to_session(created)


def list_sessions(search: str = "", filter_mode: str = "all") -> List[Dict[str, Any]]:
    conditions: List[str] = []
    params: List[Any] = []

    if search:
        like = f"%{search}%"
        conditions.append(
            "(video_filename LIKE ? OR notes LIKE ? OR CAST(session_number AS TEXT) LIKE ?)"
        )
        params.extend([like, like, like])

    if filter_mode == "corrected":
        conditions.append("corrected_bucket_count IS NOT NULL")
    elif filter_mode == "ai":
        conditions.append("corrected_bucket_count IS NULL")

    where = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    with get_connection() as conn:
        rows = conn.execute(
            f"SELECT * FROM counting_sessions {where} ORDER BY session_number DESC",
            params,
        ).fetchall()
    return [_row_to_session(r) for r in rows]


def update_session(
    session_id: int,
    corrected_bucket_count: int,
    notes: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        existing = conn.execute(
            "SELECT * FROM counting_sessions WHERE id = ?", (session_id,)
        ).fetchone()
        if not existing:
            return None

        next_notes = notes[:500] if notes is not None else existing["notes"]
        corrected_val = (
            None
            if corrected_bucket_count == existing["ai_bucket_count"]
            else corrected_bucket_count
        )
        new_final = corrected_bucket_count
        new_paakku = new_final * PAAKKU_PER_BUCKET
        delta_buckets = new_final - existing["final_bucket_count"]
        delta_paakku = new_paakku - existing["paakku_count"]

        conn.execute(
            """
            UPDATE counting_sessions
            SET corrected_bucket_count = ?,
                final_bucket_count = ?,
                paakku_count = ?,
                notes = ?
            WHERE id = ?
            """,
            (corrected_val, new_final, new_paakku, next_notes, session_id),
        )

        totals = conn.execute(
            "SELECT total_buckets, total_paakku, last_reset_at FROM cumulative_totals WHERE id = 1"
        ).fetchone()
        in_active_window = (
            not totals["last_reset_at"]
            or existing["created_at"] >= totals["last_reset_at"]
        )
        if in_active_window and delta_buckets != 0:
            conn.execute(
                """
                UPDATE cumulative_totals
                SET total_buckets = MAX(0, total_buckets + ?),
                    total_paakku = MAX(0, total_paakku + ?),
                    updated_at = ?
                WHERE id = 1
                """,
                (delta_buckets, delta_paakku, now),
            )

        updated = conn.execute(
            "SELECT * FROM counting_sessions WHERE id = ?", (session_id,)
        ).fetchone()
    return _row_to_session(updated)


def delete_session(session_id: int, subtract_from_totals: bool = False) -> bool:
    with get_connection() as conn:
        row = conn.execute(
            "SELECT * FROM counting_sessions WHERE id = ?", (session_id,)
        ).fetchone()
        if not row:
            return False

        conn.execute("DELETE FROM counting_sessions WHERE id = ?", (session_id,))
        if subtract_from_totals:
            conn.execute(
                """
                UPDATE cumulative_totals
                SET total_buckets = MAX(0, total_buckets - ?),
                    total_paakku = MAX(0, total_paakku - ?),
                    sessions_since_reset = MAX(0, sessions_since_reset - 1),
                    updated_at = ?
                WHERE id = 1
                """,
                (
                    row["final_bucket_count"],
                    row["paakku_count"],
                    datetime.now(timezone.utc).isoformat(),
                ),
            )
    return True


def reset_cumulative_totals() -> str:
    """Resets cumulative bucket and paakku totals WITHOUT deleting history."""
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        conn.execute(
            """
            UPDATE cumulative_totals
            SET total_buckets = 0,
                total_paakku = 0,
                sessions_since_reset = 0,
                last_reset_at = ?,
                updated_at = ?
            WHERE id = 1
            """,
            (now, now),
        )
    return now


def _row_to_session(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "sessionNumber": row["session_number"],
        "createdAt": row["created_at"],
        "videoFilename": row["video_filename"],
        "aiBucketCount": row["ai_bucket_count"],
        "correctedBucketCount": row["corrected_bucket_count"],
        "finalBucketCount": row["final_bucket_count"],
        "paakkuCount": row["paakku_count"],
        "durationSeconds": row["duration_seconds"],
        "notes": row["notes"],
    }
