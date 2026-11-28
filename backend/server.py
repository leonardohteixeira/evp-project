from __future__ import annotations

import argparse
import json
import mimetypes
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from backend.database import Database
from backend.integration import ConsultationIntegration, IntegrationUnavailable
from backend.service import ConsultationService


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DB = ROOT / "database" / "juris_sc.sqlite3"
FRONTEND_DIST = ROOT / "frontend" / "dist"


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

    def _json(self, payload: Any, status: HTTPStatus = HTTPStatus.OK) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _error(self, status: HTTPStatus, message: str) -> None:
        self._json({"error": message}, status)

    def _cors_headers(self) -> None:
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

