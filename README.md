# Juris SC

Aplicação local para importar planilhas com números CNJ de processos de Santa Catarina, validar os registros e encaminhá-los ao script de consulta original. O frontend nunca inventa resultados: todas as informações exibidas nas telas de resultados e dashboard vêm do SQLite local.

O script de consulta está em `backend/Eprocbaixador.py`. O backend importa esse módulo e usa o `EprocLoteRunner` e o cliente HTTP do próprio script, mantendo uma sessão autenticada e consultando os processos sequencialmente.

## Requisitos

- Node.js 20+
- Python 3.11+
- Dependências do script: `requests`, `beautifulsoup4`, `pandas` e `openpyxl`

## Executar localmente

Instale as dependências do script e configure credenciais válidas do eproc TJSC no ambiente do terminal:

```bash
python3 -m pip install -r backend/requirements.txt
export EPROC_USUARIO="seu usuário do eproc"
export EPROC_SENHA="sua senha do eproc"
```

Em dois terminais:

```bash
python3 -m backend.server
```

```bash
cd frontend
npm install
npm run dev
```

Acesse `http://localhost:5173`. A API usa `http://127.0.0.1:8787` por padrão.

O backend executa o script Python e requer acesso de rede ao TJSC/Keycloak, credenciais válidas e as dependências listadas. Para alterar o intervalo entre consultas, configure `EPROC_DELAY_SECONDS` (padrão: `1.0`). O script também pode ser apontado por `JURIS_SC_SCRIPT_PATH`; não configure credenciais no código nem as compartilhe.

O parser do script retorna dados gerais, partes, representantes e eventos. O executor original não oferece método individual, então o adaptador passa um processo por vez ao lote original, reutilizando a sessão autenticada. Falhas de consulta são devolvidas ao histórico como erros individuais.

## Testes

```bash
python3 -m unittest discover -s backend/tests -v
cd frontend && npm test
```

## Estrutura

- `frontend/`: React, TypeScript, Vite, SheetJS e Lucide.
- `backend/`: API HTTP local, orquestração sequencial e integração com o script.
- `database/`: SQLite criado na primeira execução.
- `design/reference/`: conceito visual usado como referência de implementação.

