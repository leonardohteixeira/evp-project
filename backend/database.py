from __future__ import annotations

import json
import os
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable


DEFAULT_DB = Path(os.getenv(
    "JURIS_SC_DB_PATH",
    Path(__file__).resolve().parents[1] / "database" / "juris_sc.sqlite3",
))


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Database:
    def __init__(self, path: str | Path) -> None:
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._initialize()

    def connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.path, timeout=30)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute("PRAGMA journal_mode = WAL")
        return connection

    def _initialize(self) -> None:
        with self._lock, self.connect() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS runs (
                    id TEXT PRIMARY KEY,
                    file_name TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    started_at TEXT,
                    completed_at TEXT,
                    status TEXT NOT NULL CHECK(status IN ('queued', 'running', 'completed', 'failed')),
                    total INTEGER NOT NULL DEFAULT 0,
                    success_count INTEGER NOT NULL DEFAULT 0,
                    no_result_count INTEGER NOT NULL DEFAULT 0,
                    error_count INTEGER NOT NULL DEFAULT 0,
                    current_process TEXT,
                    general_error TEXT
                );

                CREATE TABLE IF NOT EXISTS consultation_items (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
                    row_number INTEGER NOT NULL,
                    process_number TEXT NOT NULL,
                    status TEXT NOT NULL CHECK(status IN ('pending', 'running', 'success', 'no_result', 'error')),
                    queried_at TEXT,
                    result_json TEXT,
                    error_message TEXT
                );

                CREATE INDEX IF NOT EXISTS idx_items_run_id ON consultation_items(run_id);
                CREATE INDEX IF NOT EXISTS idx_items_process_number ON consultation_items(process_number);
                """
            )

    def create_run(
        self, run_id: str, file_name: str, processes: Iterable[dict[str, Any]]
    ) -> dict[str, Any]:
        entries = list(processes)
        with self._lock, self.connect() as connection:
            connection.execute(
                """
                INSERT INTO runs (id, file_name, created_at, status, total)
                VALUES (?, ?, ?, 'queued', ?)
                """,
                (run_id, file_name, utc_now(), len(entries)),
            )
            connection.executemany(
                """
                INSERT INTO consultation_items
                    (run_id, row_number, process_number, status)
                VALUES (?, ?, ?, 'pending')
                """,
                [
                    (run_id, int(entry["row_number"]), str(entry["process_number"]))
                    for entry in entries
                ],
            )
        return self.get_run(run_id, include_items=True)

    def get_run(self, run_id: str, include_items: bool = False) -> dict[str, Any]:
        with self.connect() as connection:
            row = connection.execute("SELECT * FROM runs WHERE id = ?", (run_id,)).fetchone()
            if row is None:
                raise KeyError(run_id)
            run = dict(row)
            if include_items:
                items = connection.execute(
                    "SELECT * FROM consultation_items WHERE run_id = ? ORDER BY id",
                    (run_id,),
                ).fetchall()
                run["items"] = [self._deserialize_item(dict(item)) for item in items]
            return run

    def list_runs(self) -> list[dict[str, Any]]:
        with self.connect() as connection:
            rows = connection.execute(
                "SELECT * FROM runs ORDER BY created_at DESC"
            ).fetchall()
            return [dict(row) for row in rows]

    def list_all_items(self) -> list[dict[str, Any]]:
        with self.connect() as connection:
            rows = connection.execute(
                """
                SELECT consultation_items.*, runs.file_name, runs.created_at AS run_created_at
                FROM consultation_items
                JOIN runs ON runs.id = consultation_items.run_id
                ORDER BY consultation_items.id DESC
                """
            ).fetchall()
            return [self._deserialize_item(dict(row)) for row in rows]

    def start_run(self, run_id: str) -> None:
        with self._lock, self.connect() as connection:
            connection.execute(
                "UPDATE runs SET status = 'running', started_at = ? WHERE id = ?",
                (utc_now(), run_id),
            )

    def pending_items(self, run_id: str) -> list[dict[str, Any]]:
        with self.connect() as connection:
            rows = connection.execute(
                """
                SELECT * FROM consultation_items
                WHERE run_id = ? AND status = 'pending'
                ORDER BY id
                """,
                (run_id,),
            ).fetchall()
            return [dict(row) for row in rows]

    def mark_item_running(self, run_id: str, item_id: int, process_number: str) -> None:
        with self._lock, self.connect() as connection:
            connection.execute(
                "UPDATE consultation_items SET status = 'running' WHERE id = ?",
                (item_id,),
            )
            connection.execute(
                "UPDATE runs SET current_process = ? WHERE id = ?",
                (process_number, run_id),
            )

    def finish_item(
        self,
        item_id: int,
        status: str,
        result: Any = None,
        error_message: str | None = None,
    ) -> None:
        result_json = (
            json.dumps(result, ensure_ascii=False, separators=(",", ":"))
            if result is not None
            else None
        )
        with self._lock, self.connect() as connection:
            connection.execute(
                """
                UPDATE consultation_items
                SET status = ?, queried_at = ?, result_json = ?, error_message = ?
                WHERE id = ?
                """,
                (status, utc_now(), result_json, error_message, item_id),
            )

    def refresh_counts(self, run_id: str) -> None:
        with self._lock, self.connect() as connection:
            counts = connection.execute(
                """
                SELECT
                    SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS success_count,
                    SUM(CASE WHEN status = 'no_result' THEN 1 ELSE 0 END) AS no_result_count,
                    SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS error_count
                FROM consultation_items WHERE run_id = ?
                """,
                (run_id,),
            ).fetchone()
            connection.execute(
                """
                UPDATE runs
                SET success_count = ?, no_result_count = ?, error_count = ?
                WHERE id = ?
                """,
                (
                    counts["success_count"] or 0,
                    counts["no_result_count"] or 0,
                    counts["error_count"] or 0,
                    run_id,
                ),
            )

    def finish_run(self, run_id: str) -> None:
        with self._lock, self.connect() as connection:
            connection.execute(
                """
                UPDATE runs
                SET status = 'completed', completed_at = ?, current_process = NULL
                WHERE id = ?
                """,
                (utc_now(), run_id),
            )

    def fail_run(self, run_id: str, message: str) -> None:
        with self._lock, self.connect() as connection:
            connection.execute(
                """
                UPDATE runs
                SET status = 'failed', completed_at = ?, current_process = NULL, general_error = ?
                WHERE id = ?
                """,
                (utc_now(), message, run_id),
            )

    def dashboard(self) -> dict[str, Any]:
        with self.connect() as connection:
            totals = connection.execute(
                """
                SELECT
                    COALESCE(SUM(total), 0) AS imported,
                    COALESCE(SUM(success_count), 0) AS success,
                    COALESCE(SUM(no_result_count), 0) AS no_result,
                    COALESCE(SUM(error_count), 0) AS errors,
                    COUNT(*) AS runs,
                    MAX(completed_at) AS last_execution
                FROM runs
                """
            ).fetchone()
            pending = connection.execute(
                """
                SELECT COUNT(*) AS count FROM consultation_items
                WHERE status IN ('pending', 'running')
                """
            ).fetchone()["count"]
            payload = dict(totals)
            payload["pending"] = pending
            return payload

    @staticmethod
    def _deserialize_item(item: dict[str, Any]) -> dict[str, Any]:
        raw = item.pop("result_json", None)
        item["result"] = json.loads(raw) if raw else None
        return item

