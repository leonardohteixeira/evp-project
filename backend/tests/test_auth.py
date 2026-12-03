from __future__ import annotations

import http.client
import json
import tempfile
import threading
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from backend.auth import AuthStore
from backend.database import Database
from backend.server import build_server


ADMIN_PASSWORD = "example-admin-password"
MEMBER_PASSWORD = "example-member-password"


class AuthenticationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        with patch.dict("os.environ", {
            "JURIS_SC_ADMIN_USERNAME": "admin-test",
            "JURIS_SC_ADMIN_PASSWORD": ADMIN_PASSWORD,
        }):
            cls.server = build_server("127.0.0.1", 0, Path(temp.name) / "auth.sqlite3")
        cls.addClassCleanup(cls.server.server_close)
        worker = threading.Thread(target=cls.server.serve_forever, daemon=True)
        worker.start()
        cls.addClassCleanup(worker.join)
        cls.addClassCleanup(cls.server.shutdown)

    def request(self, method, path, content=None, *, cookie="", headers=None):
        headers = dict(headers or {})
        if content is not None:
            headers.setdefault("Content-Type", "application/json")
        if cookie:
            headers["Cookie"] = cookie
        with closing(http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)) as client:
            client.request(method, path, body=json.dumps(content) if content is not None else None, headers=headers)
            response = client.getresponse()
            return response.status, json.loads(response.read()), dict(response.getheaders())

    def login(self, username, password):
        return self.request("POST", "/api/auth/login", {"username": username, "password": password})

    def test_anonymous_access_and_removed_provider(self) -> None:
        status, data, headers = self.request("GET", "/api/auth/me")
        self.assertEqual((status, data), (200, {"user": None}))
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertEqual(self.request("GET", "/api/health")[:2], (200, {"ok": True}))
        for route in ("dashboard", "results", "runs", "integration", "admin/users"):
            with self.subTest(route=route):
                self.assertEqual(self.request("GET", f"/api/{route}")[0], 401)
        self.assertEqual(self.request("POST", "/api/admin/users", {})[0], 401)
        status, _, headers = self.login("admin-test", ADMIN_PASSWORD)
        self.assertEqual(status, 200)
        cookie = headers["Set-Cookie"].split(";", 1)[0]
        self.assertEqual(self.request("POST", "/api/auth/google", {}, cookie=cookie)[0], 404)

    def test_admin_creates_account_and_only_admin_can_manage_users(self) -> None:
        self.assertIsNone(self.server.auth.bootstrap_admin("another-admin", ADMIN_PASSWORD))
        status, data, headers = self.login("ADMIN-TEST", ADMIN_PASSWORD)
        self.assertEqual(status, 200)
        self.assertEqual(data["user"]["role"], "admin")
        self.assertIn("HttpOnly", headers["Set-Cookie"])
        self.assertIn("SameSite=Strict", headers["Set-Cookie"])
        admin_cookie = headers["Set-Cookie"].split(";", 1)[0]

        content = {"username": "member-test", "password": MEMBER_PASSWORD, "role": "admin"}
        status, account, _ = self.request("POST", "/api/admin/users", content, cookie=admin_cookie)
        self.assertEqual(status, 201)
        self.assertEqual(account["role"], "user")
        self.assertIs(account["active"], True)
        self.assertEqual(set(account), {"id", "username", "role", "active"})
        self.assertEqual(self.request("POST", "/api/admin/users", content, cookie=admin_cookie)[0], 409)
        self.assertIn(account, self.request("GET", "/api/admin/users", cookie=admin_cookie)[1])
        with closing(self.server.service.database.connect()) as connection:
            row = connection.execute("SELECT password_hash, password_salt FROM users WHERE id = ?", (account["id"],)).fetchone()
        self.assertNotEqual(row["password_hash"], MEMBER_PASSWORD.encode())
        self.assertEqual(len(row["password_salt"]), 16)

        status, _, headers = self.login("member-test", MEMBER_PASSWORD)
        self.assertEqual(status, 200)
        user_cookie = headers["Set-Cookie"].split(";", 1)[0]
        self.assertEqual(self.request("GET", "/api/dashboard", cookie=user_cookie)[0], 200)
        self.assertEqual(self.request("GET", "/api/admin/users", cookie=user_cookie)[0], 403)
        self.assertEqual(self.request("POST", "/api/admin/users", content, cookie=user_cookie)[0], 403)

        status, _, headers = self.request("POST", "/api/auth/logout", {}, cookie=user_cookie)
        self.assertEqual(status, 200)
        self.assertIn("Max-Age=0", headers["Set-Cookie"])
        self.assertEqual(self.request("GET", "/api/dashboard", cookie=user_cookie)[0], 401)

    def test_login_checks_origin_limits_attempts_and_sets_secure_cookie_for_https(self) -> None:
        content = {"username": "admin-test", "password": ADMIN_PASSWORD}
        self.assertEqual(self.request("POST", "/api/auth/login", content, headers={"Origin": "https://unrelated.example"})[0], 403)
        self.assertEqual(self.request("POST", "/api/auth/login", content, headers={"Content-Type": "text/plain"})[0], 415)
        with patch("backend.auth.LOGIN_LIMIT", 2):
            self.assertEqual(self.login("login-limit-test", "wrong-password")[0], 401)
            self.assertEqual(self.login("login-limit-test", "wrong-password")[0], 401)
            self.assertEqual(self.login("login-limit-test", "wrong-password")[0], 429)
        origin = f"http://127.0.0.1:{self.server.server_port}"
        status, _, headers = self.request("POST", "/api/auth/login", content, headers={"Origin": origin, "X-Forwarded-Proto": "https"})
        self.assertEqual(status, 200)
        self.assertIn("Secure", headers["Set-Cookie"])

    def test_admin_can_inactivate_and_reactivate_only_regular_users(self) -> None:
        status, admin, headers = self.login("admin-test", ADMIN_PASSWORD)
        self.assertEqual(status, 200)
        admin_cookie = headers["Set-Cookie"].split(";", 1)[0]
        status, account, _ = self.request(
            "POST", "/api/admin/users", {"username": "status-member", "password": MEMBER_PASSWORD},
            cookie=admin_cookie,
        )
        self.assertEqual(status, 201)
        path = f"/api/admin/users/{account['id']}/status"
        cookies = []
        for _ in range(2):
            status, _, headers = self.login("status-member", MEMBER_PASSWORD)
            self.assertEqual(status, 200)
            cookies.append(headers["Set-Cookie"].split(";", 1)[0])

        self.assertEqual(self.request("POST", path, {"active": False})[0], 401)
        self.assertEqual(self.request("POST", path, {"active": False}, cookie=cookies[0])[0], 403)
        admin_path = f"/api/admin/users/{admin['user']['id']}/status"
        self.assertEqual(self.request("POST", admin_path, {"active": False}, cookie=admin_cookie)[0], 403)
        self.assertEqual(self.request("POST", path, {"active": "false"}, cookie=admin_cookie)[0], 400)

        status, updated, _ = self.request("POST", path, {"active": False}, cookie=admin_cookie)
        self.assertEqual(status, 200)
        self.assertIs(updated["active"], False)
        self.assertIn(updated, self.request("GET", "/api/admin/users", cookie=admin_cookie)[1])
        for cookie in cookies:
            self.assertEqual(self.request("GET", "/api/dashboard", cookie=cookie)[0], 401)
        self.assertEqual(self.login("status-member", MEMBER_PASSWORD)[0], 401)
        self.assertIsNone(self.server.auth.start_session(account["id"]))

        status, updated, _ = self.request("POST", path, {"active": True}, cookie=admin_cookie)
        self.assertEqual(status, 200)
        self.assertIs(updated["active"], True)
        self.assertEqual(self.request("GET", "/api/dashboard", cookie=cookies[0])[0], 401)
        self.assertEqual(self.login("status-member", MEMBER_PASSWORD)[0], 200)


class AccountMigrationTests(unittest.TestCase):
    def test_existing_accounts_default_to_active(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            database = Database(Path(temp) / "legacy.sqlite3")
            with closing(database.connect()) as connection, connection:
                connection.executescript("""
                    CREATE TABLE users (
                        id INTEGER PRIMARY KEY,
                        username TEXT NOT NULL UNIQUE,
                        role TEXT NOT NULL,
                        password_hash BLOB NOT NULL,
                        password_salt BLOB NOT NULL,
                        password_iterations INTEGER NOT NULL
                    );
                    INSERT INTO users VALUES (7, 'legacy-admin', 'admin', X'00', X'00', 1);
                    INSERT INTO users VALUES (8, 'legacy-member', 'user', X'00', X'00', 1);
                """)
            store = AuthStore(database)
            admin, member = store.list_users()
            self.assertEqual(admin, {"id": 7, "username": "legacy-admin", "role": "admin", "active": True})
            self.assertIs(member["active"], True)
            store.set_user_active(member["id"], False)
            self.assertIs(AuthStore(database).list_users()[1]["active"], False)
