from __future__ import annotations

import argparse
import json
import mimetypes
import os
import re
from http import HTTPStatus
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from backend.auth import (
    LOGIN_WINDOW, SESSION_MAX_AGE, AdminStatusProtected, AuthStore, LoginLimited, User, UsernameTaken,
)
from backend.database import DEFAULT_DB, Database
from backend.integration import ConsultationIntegration, IntegrationUnavailable
from backend.service import ConsultationService


ROOT = Path(__file__).resolve().parents[1]
FRONTEND_DIST = ROOT / "frontend" / "dist"
SESSION_COOKIE = "juris_sc_auth"
USER_STATUS_PATH = re.compile(r"/api/admin/users/([1-9][0-9]{0,18})/status")


class JurisServer(ThreadingHTTPServer):
    def __init__(self, host: str, port: int, service: ConsultationService, auth: AuthStore) -> None:
        self.service = service
        self.auth = auth
        self.secure_cookie = os.getenv("JURIS_SC_SECURE_COOKIE", "").lower() == "true"
        super().__init__((host, port), ApiHandler)


class ApiHandler(BaseHTTPRequestHandler):
    server: JurisServer
    server_version = "JurisSC/1.0"

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        try:
            if not path.startswith("/api/"):
                self._serve_frontend(path)
                return
            if path == "/api/health":
                self._json({"ok": True})
                return
            user = self._current_user()
            if path == "/api/auth/me":
                self._json({"user": user})
                return
            if user is None:
                self._error(HTTPStatus.UNAUTHORIZED, "Faça login para acessar o Juris SC.")
                return
            service = self.server.service
            if path == "/api/integration":
                self._json({
                    "ok": True,
                    "integration": {
                        "available": service.integration.available,
                        "detail": service.integration.detail,
                    },
                })
                return
            if path == "/api/admin/users":
                if self._require_admin(user):
                    self._json(self.server.auth.list_users())
                return
            if path == "/api/dashboard":
                self._json(service.database.dashboard())
                return
            if path == "/api/runs":
                self._json(service.database.list_runs())
                return
            if path == "/api/results":
                self._json(service.database.list_all_items())
                return
            if path.startswith("/api/runs/"):
                run_id = path.split("/")[3]
                self._json(service.database.get_run(run_id, include_items=True))
                return
            self._error(HTTPStatus.NOT_FOUND, "Rota não encontrada.")
        except KeyError:
            self._error(HTTPStatus.NOT_FOUND, "Consulta não encontrada.")
        except Exception as exc:
            self._error(HTTPStatus.INTERNAL_SERVER_ERROR, str(exc))

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path.rstrip("/")
        try:
            if not self._check_post_request():
                return
            auth = self.server.auth
            if path == "/api/auth/login":
                body = self._read_json(4096)
                user = auth.authenticate(body.get("username"), body.get("password"), self.client_address[0])
                if user is None:
                    self._error(HTTPStatus.UNAUTHORIZED, "Usuário ou senha incorretos.")
                    return
                token = auth.start_session(user["id"], self._session_token())
                if token is None:
                    self._error(HTTPStatus.UNAUTHORIZED, "Usuário ou senha incorretos.")
                    return
                self._json(
                    {"user": user}, headers={"Set-Cookie": self._session_cookie(token, SESSION_MAX_AGE)}
                )
                return
            if path == "/api/auth/logout":
                auth.end_session(self._session_token())
                self._json({"user": None}, headers={"Set-Cookie": self._session_cookie("", 0)})
                return
            user = self._current_user()
            if user is None:
                self._error(HTTPStatus.UNAUTHORIZED, "Faça login para acessar o Juris SC.")
                return
            if path == "/api/admin/users":
                if self._require_admin(user):
                    body = self._read_json(4096)
                    created = auth.create_user(body.get("username"), body.get("password"))
                    self._json(created, HTTPStatus.CREATED)
                return
            user_status = USER_STATUS_PATH.fullmatch(path)
            if user_status:
                if self._require_admin(user):
                    active = self._read_json(4096).get("active")
                    if not isinstance(active, bool):
                        raise ValueError("Informe se a conta deve ficar ativa ou inativa.")
                    user_id = int(user_status[1])
                    updated = auth.set_user_active(user_id, active) if user_id <= 2**63 - 1 else None
                    if updated is None:
                        self._error(HTTPStatus.NOT_FOUND, "Usuário não encontrado.")
                    else:
                        self._json(updated)
                return
            service = self.server.service
            if path == "/api/runs":
                body = self._read_json()
                run = service.create_run(
                    str(body.get("file_name", "")), body.get("processes") or []
                )
                self._json(run, HTTPStatus.CREATED)
                return
            if path.startswith("/api/runs/") and path.endswith("/start"):
                run_id = path.split("/")[3]
                self._json(service.start_run(run_id), HTTPStatus.ACCEPTED)
                return
            self._error(HTTPStatus.NOT_FOUND, "Rota não encontrada.")
        except json.JSONDecodeError:
            self._error(HTTPStatus.BAD_REQUEST, "JSON inválido.")
        except UsernameTaken as exc:
            self._error(HTTPStatus.CONFLICT, str(exc))
        except AdminStatusProtected:
            self._error(HTTPStatus.FORBIDDEN, "O status de uma conta de administrador é protegido.")
        except LoginLimited:
            self._json(
                {"error": "Muitas tentativas. Aguarde alguns minutos e tente novamente."},
                HTTPStatus.TOO_MANY_REQUESTS, headers={"Retry-After": str(LOGIN_WINDOW)},
            )
        except (ValueError, TypeError) as exc:
            self._error(HTTPStatus.BAD_REQUEST, str(exc))
        except IntegrationUnavailable as exc:
            self._error(HTTPStatus.SERVICE_UNAVAILABLE, str(exc))
        except KeyError:
            self._error(HTTPStatus.NOT_FOUND, "Consulta não encontrada.")
        except Exception as exc:
            self._error(HTTPStatus.INTERNAL_SERVER_ERROR, str(exc))

    def _check_post_request(self) -> bool:
        origin = self.headers.get("Origin")
        if origin:
            source = urlparse(origin)
            host = self.headers.get("Host", "").lower()
            if source.scheme not in {"http", "https"} or source.netloc.lower() != host:
                self._error(HTTPStatus.FORBIDDEN, "Origem da requisição não autorizada.")
                return False
        if self.headers.get("Sec-Fetch-Site") == "cross-site":
            self._error(HTTPStatus.FORBIDDEN, "Origem da requisição não autorizada.")
            return False
        if self.headers.get_content_type() != "application/json":
            self._error(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Envie os dados em JSON.")
            return False
        return True

    def _require_admin(self, user: User) -> bool:
        if user["role"] == "admin":
            return True
        self._error(HTTPStatus.FORBIDDEN, "Apenas o administrador pode gerenciar usuários.")
        return False

    def _read_json(self, limit: int = 2_000_000) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 <= length <= limit:
            raise ValueError("Tamanho da requisição inválido.")
        payload = json.loads(self.rfile.read(length) or b"{}")
        if not isinstance(payload, dict):
            raise ValueError("Envie um objeto JSON.")
        return payload

    def _json(
        self,
        payload: Any,
        status: HTTPStatus = HTTPStatus.OK,
        headers: dict[str, str] | None = None,
    ) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    def _session_token(self) -> str:
        cookies = SimpleCookie()
        try:
            cookies.load(self.headers.get("Cookie", ""))
        except CookieError:
            return ""
        return cookies[SESSION_COOKIE].value if SESSION_COOKIE in cookies else ""

    def _current_user(self) -> User | None:
        return self.server.auth.get_session_user(self._session_token())

    def _session_cookie(self, token: str, max_age: int) -> str:
        secure = self.server.secure_cookie or self.headers.get("X-Forwarded-Proto") == "https"
        options = "Path=/; HttpOnly; SameSite=Strict"
        return f"{SESSION_COOKIE}={token}; {options}; Max-Age={max_age}" + ("; Secure" if secure else "")

    def _error(self, status: HTTPStatus, message: str) -> None:
        self._json({"error": message}, status)

    def _serve_frontend(self, path: str) -> None:
        if not FRONTEND_DIST.is_dir():
            self._error(
                HTTPStatus.NOT_FOUND,
                "Frontend não compilado. Execute 'npm run dev' em frontend/.",
            )
            return
        relative = path.lstrip("/") or "index.html"
        requested = (FRONTEND_DIST / relative).resolve()
        try:
            requested.relative_to(FRONTEND_DIST.resolve())
        except ValueError:
            self._error(HTTPStatus.NOT_FOUND, "Arquivo não encontrado.")
            return
        if not requested.is_file():
            requested = FRONTEND_DIST / "index.html"
        data = requested.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header(
            "Content-Type", mimetypes.guess_type(requested.name)[0] or "application/octet-stream"
        )
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, fmt: str, *args: Any) -> None:
        print(f"[Juris SC] {self.address_string()} - {fmt % args}")


def build_server(host: str, port: int, db_path: str | Path) -> JurisServer:
    database = Database(db_path)
    auth = AuthStore(database)
    admin_username = os.getenv("JURIS_SC_ADMIN_USERNAME")
    admin_password = os.getenv("JURIS_SC_ADMIN_PASSWORD")
    if (admin_username is not None or admin_password is not None) and not auth.has_admin():
        auth.bootstrap_admin(admin_username, admin_password)
    integration = ConsultationIntegration()
    service = ConsultationService(database, integration)
    return JurisServer(host, port, service, auth)


def main() -> None:
    parser = argparse.ArgumentParser(description="API local do Juris SC")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument("--db", default=str(DEFAULT_DB))
    args = parser.parse_args()

    try:
        server = build_server(args.host, args.port, args.db)
    except ValueError as exc:
        parser.exit(1, f"Erro na configuração inicial: {exc}\n")
    integration = server.service.integration
    print(f"Juris SC API em http://{args.host}:{args.port}")
    if not server.auth.has_admin():
        print("Crie o primeiro administrador com: python -m backend.admin --usuario admin")
    print(integration.detail)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nEncerrando...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

