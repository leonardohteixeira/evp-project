from __future__ import annotations

import threading
import uuid
from typing import Any

from backend.database import Database
from backend.integration import (
    ConsultationIntegration,
    IntegrationUnavailable,
    result_is_empty,
)


class ConsultationService:
    def __init__(self, database: Database, integration: ConsultationIntegration) -> None:
        self.database = database
        self.integration = integration
        self._workers: dict[str, threading.Thread] = {}
        self._lock = threading.Lock()

    def create_run(self, file_name: str, processes: list[dict[str, Any]]) -> dict[str, Any]:
        if not file_name.strip():
            raise ValueError("Nome do arquivo é obrigatório.")
        if not processes:
            raise ValueError("Nenhum processo válido foi informado.")
        run_id = str(uuid.uuid4())
        return self.database.create_run(run_id, file_name.strip(), processes)

    def start_run(self, run_id: str) -> dict[str, Any]:
        if not self.integration.available:
            raise IntegrationUnavailable(self.integration.detail)

        run = self.database.get_run(run_id)
        if run["status"] != "queued":
            raise ValueError("Esta consulta já foi iniciada.")

        with self._lock:
            worker = threading.Thread(
                target=self._process_run,
                args=(run_id,),
                daemon=True,
                name=f"juris-sc-{run_id[:8]}",
            )
            self._workers[run_id] = worker
            worker.start()
        return self.database.get_run(run_id, include_items=True)

    def _process_run(self, run_id: str) -> None:
        try:
            self.database.start_run(run_id)
            for item in self.database.pending_items(run_id):
                number = item["process_number"]
                self.database.mark_item_running(run_id, item["id"], number)
                try:
                    result = self.integration.consult(number)
                    status = "no_result" if result_is_empty(result) else "success"
                    self.database.finish_item(item["id"], status, result=result)
                except Exception as exc:
                    self.database.finish_item(
                        item["id"], "error", error_message=self._friendly_error(exc)
                    )
                finally:
                    self.database.refresh_counts(run_id)
            self.database.finish_run(run_id)
        except Exception as exc:
            self.database.fail_run(run_id, self._friendly_error(exc))
        finally:
            with self._lock:
                self._workers.pop(run_id, None)

    @staticmethod
    def _friendly_error(exc: Exception) -> str:
        message = str(exc).strip()
        return message[:1000] if message else exc.__class__.__name__

