from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import sqlite3
import threading
import time
from collections import OrderedDict
from contextlib import closing
from typing import Literal, TypedDict

from backend.database import Database


Role = Literal["admin", "user"]
SESSION_MAX_AGE = 7 * 24 * 60 * 60
PASSWORD_ITERATIONS = 600_000
LOGIN_WINDOW = 5 * 60
LOGIN_LIMIT = 10
USERNAME_PATTERN = re.compile(r"[a-z0-9_.-]{3,64}")
SESSION_PATTERN = re.compile(r"[A-Za-z0-9_-]{43}")


class User(TypedDict):
    id: int
    username: str
    role: Role
    active: bool


class UsernameTaken(ValueError):
    pass


class LoginLimited(Exception):
    pass


class AdminStatusProtected(Exception):
    pass


def normalize_username(value: object) -> str:
    username = value.strip().lower() if isinstance(value, str) else ""
    if not USERNAME_PATTERN.fullmatch(username):
        raise ValueError("Use de 3 a 64 letras sem acentos, números, pontos, hifens ou sublinhados.")
    return username


def password_hash(password: str, salt: bytes, iterations: int) -> bytes:
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)


def public_user(row: sqlite3.Row) -> User:
    return {
        "id": row["id"], "username": row["username"], "role": row["role"], "active": bool(row["active"]),
    }


class AuthStore:
    def __init__(self, database: Database) -> None:
        self.database = database
        self._login_attempts: OrderedDict[tuple[str, str], tuple[float, int]] = OrderedDict()
        self._attempt_lock = threading.Lock()
        self._hash_slots = threading.BoundedSemaphore(4)
        self._dummy_salt = secrets.token_bytes(16)

        with closing(database.connect()) as connection, connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY,
                    username TEXT NOT NULL UNIQUE,
                    role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
                    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
                    password_hash BLOB NOT NULL,
                    password_salt BLOB NOT NULL,
                    password_iterations INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS sessions (
                    token_hash BLOB PRIMARY KEY,
                    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    expires_at INTEGER NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_sessions_expiration ON sessions(expires_at);
                CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
                """
            )
            # Serialize the schema check and migration across processes using the same database.
            connection.execute("BEGIN IMMEDIATE")
            if not any(column["name"] == "active" for column in connection.execute("PRAGMA table_info(users)")):
                connection.execute("ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))")

    def has_admin(self) -> bool:
        with closing(self.database.connect()) as connection:
            row = connection.execute("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").fetchone()
        return row is not None

    def bootstrap_admin(self, username: object, password: object) -> User | None:
        return self._create_account(username, password, role="admin")

    def create_user(self, username: object, password: object) -> User:
        user = self._create_account(username, password, role="user")
        assert user is not None
        return user

    def _create_account(self, username: object, password: object, role: Role) -> User | None:
        username = normalize_username(username)
        if not isinstance(password, str) or not 12 <= len(password) <= 128:
            raise ValueError("A senha deve ter de 12 a 128 caracteres.")
        if password.casefold() == username:
            raise ValueError("A senha deve ser diferente do nome de usuário.")

        salt = secrets.token_bytes(16)
        with self._hash_slots:
            digest = password_hash(password, salt, PASSWORD_ITERATIONS)
        try:
            with closing(self.database.connect()) as connection, connection:
                inserted = connection.execute(
                    """
                    INSERT INTO users (username, role, password_hash, password_salt, password_iterations)
                    SELECT ?, ?, ?, ?, ?
                    WHERE ? <> 'admin' OR NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')
                    """,
                    (username, role, digest, salt, PASSWORD_ITERATIONS, role),
                )
        except sqlite3.IntegrityError as exc:
            if exc.sqlite_errorname != "SQLITE_CONSTRAINT_UNIQUE":
                raise
            raise UsernameTaken("Já existe uma conta com esse nome de usuário.") from exc
        if not inserted.rowcount:
            return None
        return {"id": inserted.lastrowid, "username": username, "role": role, "active": True}

    def list_users(self) -> list[User]:
        with closing(self.database.connect()) as connection:
            rows = connection.execute("SELECT id, username, role, active FROM users ORDER BY username").fetchall()
        return [public_user(row) for row in rows]

    def set_user_active(self, user_id: int, active: bool) -> User | None:
        with closing(self.database.connect()) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                "SELECT id, username, role, active FROM users WHERE id = ?", (user_id,)
            ).fetchone()
            if row is None:
                return None
            if row["role"] == "admin":
                raise AdminStatusProtected

            connection.execute("UPDATE users SET active = ? WHERE id = ?", (active, user_id))
            if not active:
                connection.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
            user = public_user(row)
            user["active"] = active
            return user

    def authenticate(self, username: object, password: object, peer: str) -> User | None:
        try:
            username = normalize_username(username)
        except ValueError:
            return None
        if not isinstance(password, str) or not 1 <= len(password) <= 128:
            return None

        key = (peer, username)
        if not self._hash_slots.acquire(blocking=False):
            raise LoginLimited
        try:
            self._record_attempt(key)
            with closing(self.database.connect()) as connection:
                row = connection.execute(
                    "SELECT * FROM users WHERE username = ? AND active = 1", (username,)
                ).fetchone()
            salt = row["password_salt"] if row else self._dummy_salt
            iterations = row["password_iterations"] if row else PASSWORD_ITERATIONS
            expected = row["password_hash"] if row else bytes(32)
            matches = hmac.compare_digest(password_hash(password, salt, iterations), expected)
            if row is not None and matches:
                with self._attempt_lock:
                    self._login_attempts.pop(key, None)
                return public_user(row)
            return None
        finally:
            self._hash_slots.release()

    def _record_attempt(self, key: tuple[str, str]) -> None:
        now = time.monotonic()
        with self._attempt_lock:
            while self._login_attempts:
                oldest = next(iter(self._login_attempts))
                if self._login_attempts[oldest][0] > now:
                    break
                self._login_attempts.popitem(last=False)
            if key in self._login_attempts:
                expires, count = self._login_attempts[key]
                if count >= LOGIN_LIMIT:
                    raise LoginLimited
                self._login_attempts[key] = (expires, count + 1)
            else:
                if len(self._login_attempts) >= 4096:
                    self._login_attempts.popitem(last=False)
                self._login_attempts[key] = (now + LOGIN_WINDOW, 1)

    def start_session(self, user_id: int, previous_token: str = "") -> str | None:
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        with closing(self.database.connect()) as connection, connection:
            connection.execute("DELETE FROM sessions WHERE expires_at <= ?", (now,))
            inserted = connection.execute(
                """
                INSERT INTO sessions (token_hash, user_id, expires_at)
                SELECT ?, id, ? FROM users WHERE id = ? AND active = 1
                """,
                (self._token_hash(token), now + SESSION_MAX_AGE, user_id),
            )
            if not inserted.rowcount:
                return None
            if SESSION_PATTERN.fullmatch(previous_token):
                connection.execute("DELETE FROM sessions WHERE token_hash = ?", (self._token_hash(previous_token),))
        return token

    def get_session_user(self, token: str) -> User | None:
        if not SESSION_PATTERN.fullmatch(token):
            return None
        with closing(self.database.connect()) as connection:
            row = connection.execute(
                """
                SELECT users.id, users.username, users.role, users.active
                FROM sessions JOIN users ON sessions.user_id = users.id
                WHERE sessions.token_hash = ? AND sessions.expires_at > ?
                    AND users.active = 1
                """,
                (self._token_hash(token), int(time.time())),
            ).fetchone()
        return public_user(row) if row else None

    def end_session(self, token: str) -> None:
        if SESSION_PATTERN.fullmatch(token):
            with closing(self.database.connect()) as connection, connection:
                connection.execute("DELETE FROM sessions WHERE token_hash = ?", (self._token_hash(token),))

    @staticmethod
    def _token_hash(token: str) -> bytes:
        return hashlib.sha256(token.encode("ascii")).digest()
