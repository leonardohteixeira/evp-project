from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import json
import mimetypes
import os
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from google.auth.transport.requests import Request as GoogleRequest
from google.oauth2 import id_token

from backend.database import Database
from backend.integration import ConsultationIntegration, IntegrationUnavailable
from backend.service import ConsultationService


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DB = Path(os.getenv("JURIS_SC_DB_PATH", ROOT / "database" / "juris_sc.sqlite3"))
FRONTEND_DIST = ROOT / "frontend" / "dist"
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "").strip()
SESSION_SECRET = os.getenv("JURIS_SC_SESSION_SECRET", "").encode("utf-8")
AUTH_REQUIRED = os.getenv("JURIS_SC_REQUIRE_AUTH", "false").lower() == "true"
SESSION_COOKIE = "juris_sc_session"
SESSION_MAX_AGE = 60 * 60 * 24 * 7


class ApiHandler(BaseHTTPRequestHandler):
    service: ConsultationService
    server_version = "JurisSC/1.0"

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(HTTPStatus.NO_CONTENT)
        self._cors_headers()
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        try:
            if path == "/api/auth/config":
                self._json(
                    {
                        "required": AUTH_REQUIRED,
                        "configured": bool(GOOGLE_CLIENT_ID and SESSION_SECRET),
                        "clientId": GOOGLE_CLIENT_ID,
                    }
                )
                return
            if path == "/api/auth/me":
                user = self._current_user()
                self._json({"authenticated": user is not None, "user": user})
                return
            if (
                AUTH_REQUIRED
                and path.startswith("/api/")
                and path != "/api/health"
                and self._current_user() is None
            ):
                self._error(HTTPStatus.UNAUTHORIZED, "Faça login com uma conta Google @gmail.com.")
                return
            if path == "/api/health":
                self._json(
                    {
                        "ok": True,
                        "integration": {
                            "available": self.service.integration.available,
                            "detail": self.service.integration.detail,
                        },
                    }
                )
                return
            if path == "/api/dashboard":
                self._json(self.service.database.dashboard())
                return
            if path == "/api/runs":
                self._json(self.service.database.list_runs())
                return
            if path == "/api/results":
                self._json(self.service.database.list_all_items())
                return
            if path.startswith("/api/runs/"):
                run_id = path.split("/")[3]
                self._json(self.service.database.get_run(run_id, include_items=True))
                return
            if path.startswith("/api/"):
                self._error(HTTPStatus.NOT_FOUND, "Rota não encontrada.")
                return
            self._serve_frontend(path)
        except KeyError:
            self._error(HTTPStatus.NOT_FOUND, "Consulta não encontrada.")
        except Exception as exc:
            self._error(HTTPStatus.INTERNAL_SERVER_ERROR, str(exc))

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path.rstrip("/")
        try:
            if path == "/api/auth/google":
                if not AUTH_REQUIRED or not GOOGLE_CLIENT_ID or not SESSION_SECRET:
                    self._error(HTTPStatus.SERVICE_UNAVAILABLE, "Login Google não está configurado.")
                    return
                credential = self._read_json().get("credential", "")
                try:
                    claims = id_token.verify_oauth2_token(
                        credential, GoogleRequest(), audience=GOOGLE_CLIENT_ID
                    )
                except (ValueError, TypeError):
                    self._error(HTTPStatus.UNAUTHORIZED, "Credencial Google inválida ou expirada.")
                    return
                email = str(claims.get("email", "")).strip().lower()
                if (
                    not claims.get("email_verified")
                    or not email.endswith("@gmail.com")
                ):
                    self._error(HTTPStatus.FORBIDDEN, "Use uma conta Google com endereço @gmail.com verificado.")
                    return
                session = self._make_session(email)
                secure = "; Secure" if self.headers.get("X-Forwarded-Proto") == "https" else ""
                self._json(
                    {"authenticated": True, "user": {"email": email}},
                    headers={
                        "Set-Cookie": f"{SESSION_COOKIE}={session}; Path=/; HttpOnly; SameSite=Lax; Max-Age={SESSION_MAX_AGE}{secure}"
                    },
                )
                return
            if path == "/api/auth/logout":
                secure = "; Secure" if self.headers.get("X-Forwarded-Proto") == "https" else ""
                self._json(
                    {"authenticated": False},
                    headers={"Set-Cookie": f"{SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{secure}"},
                )
                return
            if AUTH_REQUIRED and self._current_user() is None:
                self._error(HTTPStatus.UNAUTHORIZED, "Faça login com uma conta Google @gmail.com.")
                return
            if path == "/api/runs":
                body = self._read_json()
                run = self.service.create_run(
                    str(body.get("file_name", "")), body.get("processes") or []
                )
                self._json(run, HTTPStatus.CREATED)
                return
            if path.startswith("/api/runs/") and path.endswith("/start"):
                run_id = path.split("/")[3]
                self._json(self.service.start_run(run_id), HTTPStatus.ACCEPTED)
                return
            self._error(HTTPStatus.NOT_FOUND, "Rota não encontrada.")
        except json.JSONDecodeError:
            self._error(HTTPStatus.BAD_REQUEST, "JSON inválido.")
        except (ValueError, TypeError) as exc:
            self._error(HTTPStatus.BAD_REQUEST, str(exc))
        except IntegrationUnavailable as exc:
            self._error(HTTPStatus.SERVICE_UNAVAILABLE, str(exc))
        except KeyError:
            self._error(HTTPStatus.NOT_FOUND, "Consulta não encontrada.")
        except Exception as exc:
            self._error(HTTPStatus.INTERNAL_SERVER_ERROR, str(exc))

    def _read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length > 2_000_000:
            raise ValueError("Corpo da requisição excede 2 MB.")
        payload = self.rfile.read(length)
        return json.loads(payload or b"{}")

    def _json(
        self,
        payload: Any,
        status: HTTPStatus = HTTPStatus.OK,
        headers: dict[str, str] | None = None,
    ) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    def _make_session(self, email: str) -> str:
        payload = json.dumps(
            {"email": email, "exp": int(time.time()) + SESSION_MAX_AGE},
            separators=(",", ":"),
        ).encode("utf-8")
        encoded = base64.urlsafe_b64encode(payload).rstrip(b"=").decode("ascii")
        signature = hmac.new(SESSION_SECRET, encoded.encode("ascii"), hashlib.sha256).digest()
        return f"{encoded}.{base64.urlsafe_b64encode(signature).rstrip(b'=').decode('ascii')}"

    def _current_user(self) -> dict[str, str] | None:
        if not AUTH_REQUIRED:
            return None
        if not SESSION_SECRET:
            return None
        cookies = self.headers.get("Cookie", "").split(";")
        session = next(
            (part.strip().partition("=")[2] for part in cookies if part.strip().startswith(f"{SESSION_COOKIE}=")),
            "",
        )
        try:
            encoded, supplied = session.split(".", 1)
            expected = hmac.new(SESSION_SECRET, encoded.encode("ascii"), hashlib.sha256).digest()
            actual = base64.urlsafe_b64decode(supplied + "=" * (-len(supplied) % 4))
            if not hmac.compare_digest(expected, actual):
                return None
            payload = base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4))
            claims = json.loads(payload)
            email = claims.get("email", "")
            if claims.get("exp", 0) < time.time() or not email.endswith("@gmail.com"):
                return None
            return {"email": email}
        except (ValueError, TypeError, json.JSONDecodeError):
            return None

    def _error(self, status: HTTPStatus, message: str) -> None:
        self._json({"error": message}, status)

    def _cors_headers(self) -> None:
        origin = self.headers.get("Origin")
        if origin and origin.startswith(("http://localhost:", "http://127.0.0.1:")):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Credentials", "true")
            self.send_header("Vary", "Origin")
        else:
            self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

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


def build_server(host: str, port: int, db_path: str | Path) -> ThreadingHTTPServer:
    database = Database(db_path)
    integration = ConsultationIntegration()
    service = ConsultationService(database, integration)
    ApiHandler.service = service
    return ThreadingHTTPServer((host, port), ApiHandler)


def main() -> None:
    parser = argparse.ArgumentParser(description="API local do Juris SC")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument("--db", default=str(DEFAULT_DB))
    args = parser.parse_args()

    server = build_server(args.host, args.port, args.db)
    integration = ApiHandler.service.integration
    print(f"Juris SC API em http://{args.host}:{args.port}")
    print(integration.detail)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nEncerrando...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

