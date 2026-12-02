from __future__ import annotations

import asyncio
import dataclasses
import importlib.util
import inspect
import json
import os
import shlex
import subprocess
import sys
from pathlib import Path
from types import ModuleType
from typing import Any, Callable


class IntegrationUnavailable(RuntimeError):
    """Raised when the original consultation script is not configured."""


class ConsultationIntegration:
    """Thin adapter around the original script, without reimplementing its logic."""

    def __init__(
        self,
        script_path: str | None = None,
        function_name: str | None = None,
        command: str | None = None,
    ) -> None:
        default_script = Path(__file__).with_name("Eprocbaixador.py")
        configured_path = script_path or os.getenv("JURIS_SC_SCRIPT_PATH")
        self.command = command or os.getenv("JURIS_SC_SCRIPT_COMMAND")
        self.script_path = str(configured_path or default_script) if configured_path or not self.command else None
        self.function_name = function_name or os.getenv(
            "JURIS_SC_FUNCTION", "consultar_processo"
        )
        self._callable: Callable[[str], Any] | None = None
        self._batch_runner: Any = None
        self._batch_mode = False
        self._load_error: str | None = None

        if self.script_path:
            self._load_module_callable()
        elif self.command:
            if "{processo}" not in self.command:
                self._load_error = (
                    "JURIS_SC_SCRIPT_COMMAND deve conter o marcador {processo}."
                )
        else:
            self._load_error = (
                "Script não configurado. Defina JURIS_SC_SCRIPT_PATH ou "
                "JURIS_SC_SCRIPT_COMMAND."
            )

    @property
    def available(self) -> bool:
        return (
            self._callable is not None
            or self._batch_runner is not None
            or self.command is not None
        ) and not self._load_error

    @property
    def detail(self) -> str:
        if self.available:
            mode = (
                "script Python Eprocbaixador"
                if self._batch_runner
                else "função Python" if self._callable else "comando externo"
            )
            return f"Integração disponível via {mode}."
        return self._load_error or "Integração indisponível."

    def _load_module_callable(self) -> None:
        path = Path(self.script_path or "").expanduser().resolve()
        if not path.is_file():
            self._load_error = f"Script não encontrado: {path}"
            return

        try:
            module = self._import_module(path)
            target = getattr(module, self.function_name, None)
            if callable(target):
                self._callable = target
                return
            runner_type = getattr(module, "EprocLoteRunner", None)
            if callable(runner_type):
                username = os.getenv("EPROC_USUARIO", "ASSADV10174722974").strip()
                password = os.getenv("EPROC_SENHA", "ASSADV10174722974")
                if not username or not password:
                    self._load_error = (
                        "Script localizado. Configure EPROC_USUARIO e EPROC_SENHA "
                        "com credenciais válidas do eproc TJSC."
                    )
                    return
                self._batch_runner = runner_type(
                    usuario=username,
                    senha=password,
                    delay_segundos=float(os.getenv("EPROC_DELAY_SECONDS", "1.0")),
                )
                self._batch_mode = True
                return
            self._load_error = (
                f"A função '{self.function_name}' ou a classe EprocLoteRunner "
                f"não foi encontrada em {path.name}."
            )
        except Exception as exc:  # the original script may fail during import
            self._load_error = f"Falha ao carregar o script: {exc}"

    @staticmethod
    def _import_module(path: Path) -> ModuleType:
        module_name = f"juris_sc_original_{path.stem}"
        spec = importlib.util.spec_from_file_location(module_name, path)
        if spec is None or spec.loader is None:
            raise ImportError(f"Não foi possível importar {path}")

        module = importlib.util.module_from_spec(spec)
        sys.path.insert(0, str(path.parent))
        try:
            spec.loader.exec_module(module)
        finally:
            if sys.path[0] == str(path.parent):
                sys.path.pop(0)
        return module

    def consult(self, process_number: str) -> Any:
        if not self.available:
            raise IntegrationUnavailable(self.detail)

        if self._callable:
            result = self._callable(process_number)
            if inspect.isawaitable(result):
                result = asyncio.run(result)
            return normalize_json_value(result)

        if self._batch_mode:
            assert self._batch_runner is not None
            batch = self._batch_runner.executar_lote([process_number])
            failures = batch.get("erros", [])
            if failures:
                raise RuntimeError(failures[0].get("mensagem") or "Falha na consulta eproc.")
            complete = batch.get("completos", [])
            if complete:
                return normalize_json_value(complete[0])
            if batch.get("resumo"):
                return normalize_json_value(batch["resumo"][0])
            return None

        assert self.command is not None
        args = [part.replace("{processo}", process_number) for part in shlex.split(self.command)]
        completed = subprocess.run(
            args,
            check=False,
            capture_output=True,
            text=True,
            timeout=180,
        )
        if completed.returncode != 0:
            message = completed.stderr.strip() or "O script terminou com erro."
            raise RuntimeError(message)
        try:
            return json.loads(completed.stdout)
        except json.JSONDecodeError as exc:
            raise RuntimeError("O comando não retornou JSON válido em stdout.") from exc


def normalize_json_value(value: Any) -> Any:
    """Convert common script return types into a persistable JSON value."""

    def default(item: Any) -> Any:
        if dataclasses.is_dataclass(item):
            return dataclasses.asdict(item)
        if hasattr(item, "model_dump"):
            return item.model_dump()
        if hasattr(item, "isoformat"):
            return item.isoformat()
        if hasattr(item, "__dict__"):
            return vars(item)
        return str(item)

    return json.loads(json.dumps(value, ensure_ascii=False, default=default))


def result_is_empty(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, (str, list, tuple, dict, set)):
        return len(value) == 0
    return False

