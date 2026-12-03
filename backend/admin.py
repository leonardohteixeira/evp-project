from __future__ import annotations

import argparse
import getpass
import warnings

from backend.auth import AuthStore
from backend.database import DEFAULT_DB, Database


def main() -> None:
    parser = argparse.ArgumentParser(description="Cria o primeiro administrador do Juris SC.")
    parser.add_argument("--usuario", required=True, help="Nome de usuário do administrador.")
    parser.add_argument("--db", default=str(DEFAULT_DB))
    args = parser.parse_args()

    auth = AuthStore(Database(args.db))
    if auth.has_admin():
        parser.exit(1, "Já existe um administrador neste banco.\n")
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        try:
            password = getpass.getpass("Senha do administrador: ")
            confirmation = getpass.getpass("Confirme a senha: ")
        except (getpass.GetPassWarning, EOFError):
            parser.exit(1, "Execute o comando em um terminal com entrada de senha oculta.\n")
    if password != confirmation:
        parser.exit(1, "As senhas não coincidem.\n")
    try:
        user = auth.bootstrap_admin(args.usuario, password)
    except ValueError as exc:
        parser.exit(1, f"{exc}\n")
    if user is None:
        parser.exit(1, "Já existe um administrador neste banco.\n")
    print(f"Administrador criado: {user['username']}")


if __name__ == "__main__":
    main()
