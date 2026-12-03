from __future__ import annotations

import json
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from backend.database import Database
from backend.integration import ConsultationIntegration, result_is_empty
from backend.service import ConsultationService


class IntegrationTests(unittest.TestCase):
    def test_missing_script_is_reported_without_fake_results(self) -> None:
        with patch.dict("os.environ", {"EPROC_USUARIO": "", "EPROC_SENHA": "", "JURIS_SC_SCRIPT_PATH": "", "JURIS_SC_SCRIPT_COMMAND": ""}):
            integration = ConsultationIntegration(script_path=None, command=None)
        self.assertFalse(integration.available)
        self.assertTrue(
            "EPROC_USUARIO" in integration.detail
            or "dependências" in integration.detail
            or "No module named" in integration.detail
        )

    def test_python_module_result_is_used_as_returned(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            script = Path(tmp) / "original.py"
            script.write_text(
                "def consultar_processo(numero):\n"
                "    return {'numero': numero, 'fonte': 'script-original'}\n",
                encoding="utf-8",
            )
            integration = ConsultationIntegration(script_path=str(script))
            self.assertTrue(integration.available)
            result = integration.consult("0306812-59.2016.8.24.0008")
            self.assertEqual(result["fonte"], "script-original")

    def test_empty_results(self) -> None:
        for value in (None, "", [], {}):
            self.assertTrue(result_is_empty(value))
        self.assertFalse(result_is_empty({"movimentos": []}))


class ServiceTests(unittest.TestCase):
    def test_run_continues_after_individual_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            script = Path(tmp) / "original.py"
            script.write_text(
                "def consultar_processo(numero):\n"
                "    if numero.endswith('0002'):\n"
                "        raise RuntimeError('falha individual')\n"
                "    return {'numero': numero}\n",
                encoding="utf-8",
            )
            database = Database(Path(tmp) / "test.sqlite3")
            integration = ConsultationIntegration(script_path=str(script))
            service = ConsultationService(database, integration)
            run = service.create_run(
                "processos.xlsx",
                [
                    {"row_number": 2, "process_number": "0000000-00.2024.8.24.0001"},
                    {"row_number": 3, "process_number": "0000000-00.2024.8.24.0002"},
                    {"row_number": 4, "process_number": "0000000-00.2024.8.24.0003"},
                ],
            )
            service.start_run(run["id"])

            deadline = time.time() + 3
            while time.time() < deadline:
                stored = database.get_run(run["id"], include_items=True)
                if stored["status"] == "completed":
                    break
                time.sleep(0.02)

            self.assertEqual(stored["status"], "completed")
            self.assertEqual(stored["success_count"], 2)
            self.assertEqual(stored["error_count"], 1)
            self.assertEqual(stored["items"][1]["error_message"], "falha individual")
            json.dumps(stored, ensure_ascii=False)


if __name__ == "__main__":
    unittest.main()
