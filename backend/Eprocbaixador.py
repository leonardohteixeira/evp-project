#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
SISTEMA DE CONSULTA PROCESSUAL ONLINE - EPROC 1G TJSC
Compatível com Jupyter Notebook, Google Colab e Terminal CLI
"""

import os
import sys
import re
import time
import json
import argparse
from typing import List, Dict, Any, Optional
from urllib.parse import urljoin
from html.parser import HTMLParser

import requests
from bs4 import BeautifulSoup
import pandas as pd


# =============================================================================
# 1. PARSER DO FORMULÁRIO KEYCLOAK SSO
# =============================================================================
class KeycloakFormParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.action = None
        self.inputs = {}

    def handle_starttag(self, tag, attrs):
        attr_dict = dict(attrs)
        if tag == "form" and not self.action:
            self.action = attr_dict.get("action")
        elif tag == "input":
            name = attr_dict.get("name")
            if name:
                self.inputs[name] = attr_dict.get("value", "")


# =============================================================================
# 2. PARSER HTML DO EPROC (CAPA, PARTES E TODOS OS EVENTOS)
# =============================================================================
class EprocHTMLParser:
    @staticmethod
    def _limpar_texto(txt: Optional[str]) -> str:
        if not txt:
            return ""
        txt = re.sub(r"\s+", " ", txt)
        return txt.strip()

    @classmethod
    def extrair_partes(cls, soup: BeautifulSoup) -> Dict[str, Any]:
        partes_info = {"polo_ativo": [], "polo_passivo": []}
        tabela = soup.find("table", id="tblPartesERepresentantes")
        if not tabela:
            return partes_info

        headers = [cls._limpar_texto(th.get_text()) for th in tabela.find_all("th")]
        tds = tabela.find_all("td", class_="autorReu")

        for idx, td in enumerate(tds):
            polo_key = "polo_ativo" if idx == 0 else "polo_passivo"
            tipo_polo = headers[idx] if idx < len(headers) else ("ATIVO" if idx == 0 else "PASSIVO")

            nome_el = td.find("span", class_="infraNomeParte")
            nome = cls._limpar_texto(nome_el.get_text()) if nome_el else None

            doc_id_prefix = "spnCpfParteAutor" if idx == 0 else "spnCpfParteReu"
            doc_el = td.find("span", id=lambda x: x and x.startswith(doc_id_prefix))
            documento = cls._limpar_texto(doc_el.get_text()) if doc_el else None

            tipo_pessoa = None
            tipo_pessoa_el = td.find("span", id="spanDesTipoPessoa")
            if tipo_pessoa_el:
                tipo_pessoa = cls._limpar_texto(tipo_pessoa_el.get_text()).lstrip("- ")
            else:
                for sp in td.find_all("span"):
                    txt = cls._limpar_texto(sp.get_text())
                    if any(t in txt for t in ["Pessoa Física", "Pessoa Jurídica", "Entidade", "Órgão Público"]):
                        tipo_pessoa = txt.lstrip("- ")
                        break

            representantes = []
            for a_rep in td.find_all("a", onmouseover=lambda x: x and "Tipo de Usuário" in x):
                oab = cls._limpar_texto(a_rep.get_text())
                tipo_match = re.search(r"infraTooltipMostrar\('([^']+)'", a_rep.get("onmouseover", ""))
                tipo_rep = tipo_match.group(1) if tipo_match else "ADVOGADO"
                
                prev_text = a_rep.previous_sibling
                nome_rep = cls._limpar_texto(str(prev_text)) if prev_text else ""

                representantes.append({
                    "nome": nome_rep,
                    "oab": oab,
                    "tipo": tipo_rep
                })

            partes_info[polo_key].append({
                "papel": tipo_polo,
                "nome": nome,
                "documento": documento,
                "tipo_pessoa": tipo_pessoa,
                "representantes": representantes
            })

        return partes_info

    @classmethod
    def extrair_todos_os_eventos(cls, soup: BeautifulSoup, base_url: str = "https://eproc1g.tjsc.jus.br/eproc/") -> List[Dict[str, Any]]:
        eventos = []
        tabela = soup.find("table", id="tblEventos")
        if not tabela:
            return eventos

        linhas = tabela.find_all("tr", id=lambda x: x and x.startswith("trEvento"))
        for tr in linhas:
            tds = tr.find_all("td")
            if len(tds) < 4:
                continue

            num_evento = cls._limpar_texto(tds[0].get_text()).replace("&nbsp", "")
            data_evento = cls._limpar_texto(tds[1].get_text())
            descricao = cls._limpar_texto(tds[2].get_text())
            usuario = cls._limpar_texto(tds[3].get_text())

            documentos = []
            if len(tds) >= 5:
                for link in tds[4].find_all("a", href=True):
                    href = link["href"]
                    doc_nome = cls._limpar_texto(link.get_text())
                    documentos.append({
                        "nome": doc_nome,
                        "url": urljoin(base_url, href)
                    })

            eventos.append({
                "evento": num_evento,
                "data_hora": data_evento,
                "descricao": descricao,
                "usuario": usuario,
                "documentos": documentos
            })

        return eventos

    @classmethod
    def parse_processo_html(cls, html: str, base_url: str = "https://eproc1g.tjsc.jus.br/eproc/") -> Dict[str, Any]:
        soup = BeautifulSoup(html, "html.parser")

        num_proc_input = soup.find("input", {"name": "num_processo"})
        num_processo = num_proc_input["value"] if num_proc_input else None

        def get_span(field_id: str) -> Optional[str]:
            el = soup.find("span", id=field_id)
            return cls._limpar_texto(el.get_text()) if el else None

        assuntos = [cls._limpar_texto(el.get_text()) for el in soup.find_all("span", id=lambda x: x and x.startswith("txtAssunto"))]

        dados_gerais = {
            "num_processo": num_processo,
            "classe": get_span("txtClasse"),
            "competencia": get_span("txtCompetencia"),
            "autuacao": get_span("txtAutuacao"),
            "situacao": get_span("txtSituacao"),
            "orgao_julgador": get_span("txtOrgaoJulgador"),
            "magistrado": get_span("txtMagistrado"),
            "valor_causa": get_span("txtValorCausa"),
            "assuntos": assuntos,
        }

        partes = cls.extrair_partes(soup)
        eventos = cls.extrair_todos_os_eventos(soup, base_url)

        return {
            "dados_gerais": dados_gerais,
            "partes": partes,
            "total_eventos": len(eventos),
            "eventos": eventos
        }


# =============================================================================
# 3. CLIENTE HTTP DO EPROC (AUTENTICAÇÃO SSO E CONSULTA ONLINE)
# =============================================================================
class EprocTJSCClient:
    def __init__(self, base_url: str = "https://eproc1g.tjsc.jus.br/eproc/"):
        self.base_url = base_url
        self.session = requests.Session()
        self.session.headers.update({
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
            "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
        })
        self.url_pesquisa_rapida: Optional[str] = None
        self.is_authenticated: bool = False

    def login(self, username: str, password: str) -> bool:
        print(f"[*] Conectando ao eproc e redirecionando para o Keycloak SSO ({username})...")
        r_init = self.session.get(self.base_url, allow_redirects=True, timeout=20)

        if "sso.tjsc.jus.br" not in r_init.url:
            raise RuntimeError(f"Redirecionamento para o SSO falhou. URL obtida: {r_init.url}")

        parser = KeycloakFormParser()
        parser.feed(r_init.text)
        if not parser.action:
            raise RuntimeError("Não foi possível encontrar o formulário de login no Keycloak SSO.")

        login_url = urljoin(r_init.url, parser.action)

        payload = parser.inputs.copy()
        payload["username"] = username
        payload["password"] = password
        payload["credentialId"] = ""
        payload["login"] = "Entrar"

        headers_post = {
            "Origin": "https://sso.tjsc.jus.br",
            "Referer": r_init.url,
            "Content-Type": "application/x-www-form-urlencoded"
        }

        print("[*] Enviando credenciais de acesso...")
        r_auth = self.session.post(login_url, data=payload, headers=headers_post, allow_redirects=True, timeout=25)

        if "login-actions/authenticate" in r_auth.url:
            raise PermissionError("Falha na autenticação: usuário ou senha incorretos.")

        m_action = re.search(r'action=\"([^\"]*processo_pesquisa_rapida[^\"]*)\"', r_auth.text)
        if not m_action:
            m_painel = re.search(r'href=\"([^\"]*painel_analista_advogado[^\"]*)\"', r_auth.text)
            if m_painel:
                painel_url = urljoin(r_auth.url, m_painel.group(1))
                r_painel = self.session.get(painel_url, timeout=20)
                m_action = re.search(r'action=\"([^\"]*processo_pesquisa_rapida[^\"]*)\"', r_painel.text)

        if not m_action:
            raise RuntimeError("Login efetuado, mas não foi possível localizar o formulário de Pesquisa Rápida.")

        self.url_pesquisa_rapida = urljoin(r_auth.url, m_action.group(1).replace("&amp;", "&"))
        self.is_authenticated = True
        print("[+] Login efetuado com sucesso no TJSC!")
        return True

    def consultar_processo(self, num_processo: str) -> Dict[str, Any]:
        if not self.is_authenticated or not self.url_pesquisa_rapida:
            raise RuntimeError("Cliente não autenticado. Execute o login() antes de consultar.")

        num_proc_limpo = num_processo.strip()
        print(f"[*] Consultando processo online: {num_proc_limpo}...")

        payload = {
            "txtNumProcessoPesquisaRapida": num_proc_limpo,
            "btnPesquisaRapidaSubmit": "",
            "acao_retorno_pesquisa_rapida": "processo_selecionar"
        }

        headers = {
            "Referer": self.url_pesquisa_rapida,
            "Content-Type": "application/x-www-form-urlencoded"
        }

        resp = self.session.post(
            self.url_pesquisa_rapida,
            data=payload,
            headers=headers,
            allow_redirects=True,
            timeout=30
        )

        if "processo_selecionar" not in resp.url:
            raise RuntimeError(f"Processo '{num_proc_limpo}' não encontrado ou inacessível. URL: {resp.url}")

        m_next = re.search(r'action=\"([^\"]*processo_pesquisa_rapida[^\"]*)\"', resp.text)
        if m_next:
            self.url_pesquisa_rapida = urljoin(resp.url, m_next.group(1).replace("&amp;", "&"))

        dados = EprocHTMLParser.parse_processo_html(resp.text, base_url=self.base_url)
        return dados


# =============================================================================
# 4. EXECUTOR EM LOTE (LEITURA DE XLSX/JSON E EXPORTAÇÃO COMPLETA)
# =============================================================================
class EprocLoteRunner:
    CNJ_REGEX = re.compile(r'\b\d{7}-?\d{2}\.?\d{4}\.?\d\.?\d{2}\.?\d{4}\b')

    def __init__(self, usuario: str, senha: str, delay_segundos: float = 1.0):
        self.usuario = usuario
        self.senha = senha
        self.delay_segundos = delay_segundos
        self.client = EprocTJSCClient()

    def _conectar(self):
        if not self.client.is_authenticated:
            self.client.login(self.usuario, self.senha)

    @classmethod
    def carregar_processos_xlsx(cls, caminho_xlsx: str, nome_coluna: Optional[str] = None) -> List[str]:
        df = pd.read_excel(caminho_xlsx, dtype=str)
        if df.empty:
            return []

        if nome_coluna and nome_coluna in df.columns:
            return [str(v).strip() for v in df[nome_coluna].dropna() if str(v).strip()]

        nomes_padrao = ["processo", "num_processo", "numero_processo", "nrprocesso", "nr_processo", "cnj", "numero"]
        for col in df.columns:
            if any(p in str(col).lower().replace(" ", "").replace("_", "") for p in nomes_padrao):
                print(f"[+] Coluna identificada no Excel: '{col}'")
                return [str(v).strip() for v in df[col].dropna() if str(v).strip()]

        for col in df.columns:
            amostra = df[col].dropna().astype(str)
            if any(cls.CNJ_REGEX.search(v) for v in amostra[:10]):
                print(f"[+] Coluna identificada pelo padrão CNJ: '{col}'")
                return [str(v).strip() for v in amostra if str(v).strip()]

        primeira_col = df.columns[0]
        print(f"[!] Usando primeira coluna do Excel: '{primeira_col}'")
        return [str(v).strip() for v in df[primeira_col].dropna() if str(v).strip()]

    @classmethod
    def carregar_processos_json(cls, caminho_json: str, chave: Optional[str] = None) -> List[str]:
        with open(caminho_json, "r", encoding="utf-8") as f:
            data = json.load(f)

        if isinstance(data, list):
            if data and isinstance(data[0], str):
                return [str(v).strip() for v in data if str(v).strip()]
            elif data and isinstance(data[0], dict):
                chave_alvo = chave or next(
                    (k for k in ["processo", "num_processo", "nrprocesso", "nr_processo", "cnj", "numero"] if k in data[0]),
                    list(data[0].keys())[0]
                )
                print(f"[+] Chave identificada no JSON: '{chave_alvo}'")
                return [str(item.get(chave_alvo, "")).strip() for item in data if item.get(chave_alvo)]
        return []

    def executar_lote(self, lista_processos: List[str]) -> Dict[str, Any]:
        self._conectar()

        total = len(lista_processos)
        print(f"\n[🚀] Iniciando consulta online para {total} processo(s)...")

        processos_resumo = []
        todos_os_eventos = []
        processos_completos = []
        erros = []

        for idx, nr in enumerate(lista_processos, start=1):
            nr_proc = nr.strip()
            print(f"\n--- [{idx}/{total}] Processo: {nr_proc} ---")

            status = "SUCESSO"
            erro_msg = ""
            dados = None

            try:
                dados = self.client.consultar_processo(nr_proc)
            except Exception as e:
                if "autentica" in str(e).lower() or "sessão" in str(e).lower():
                    try:
                        self.client.login(self.usuario, self.senha)
                        dados = self.client.consultar_processo(nr_proc)
                    except Exception as e2:
                        status = "ERRO"
                        erro_msg = str(e2)
                else:
                    status = "ERRO"
                    erro_msg = str(e)

            if status == "SUCESSO" and dados:
                dg = dados.get("dados_gerais", {})
                partes = dados.get("partes", {})

                autores = partes.get("polo_ativo", [])
                autor_nome = autores[0]["nome"] if autores else ""
                autor_doc = autores[0]["documento"] if autores else ""

                reus = partes.get("polo_passivo", [])
                reu_nome = reus[0]["nome"] if reus else ""
                reu_doc = reus[0]["documento"] if reus else ""

                advs = []
                for p_lista in partes.values():
                    for p in p_lista:
                        for rep in p.get("representantes", []):
                            advs.append(f"{rep['nome']} ({rep['oab']})")
                advs_str = "; ".join(advs)

                eventos = dados.get("eventos", [])
                total_ev = len(eventos)
                ult_ev = eventos[0] if total_ev > 0 else {}

                num_cnj_raw = re.sub(r'\D', '', str(dg.get("num_processo") or nr_proc))
                if len(num_cnj_raw) == 20:
                    num_cnj_formatado = f"{num_cnj_raw[:7]}-{num_cnj_raw[7:9]}.{num_cnj_raw[9:13]}.{num_cnj_raw[13]}.{num_cnj_raw[14:16]}.{num_cnj_raw[16:20]}"
                else:
                    num_cnj_formatado = nr_proc

                processos_resumo.append({
                    "NrProcesso_Original": nr_proc,
                    "NrProcesso_CNJ": num_cnj_formatado,
                    "Classe": dg.get("classe"),
                    "Competencia": dg.get("competencia"),
                    "Situacao": dg.get("situacao"),
                    "Autuacao": dg.get("autuacao"),
                    "OrgaoJulgador": dg.get("orgao_julgador"),
                    "Magistrado": dg.get("magistrado"),
                    "Autor_Exequente": autor_nome,
                    "CPF_CNPJ_Autor": autor_doc,
                    "Reu_Executado": reu_nome,
                    "CPF_CNPJ_Reu": reu_doc,
                    "Advogados": advs_str,
                    "TotalEventos": total_ev,
                    "UltimoEvento_Num": ult_ev.get("evento"),
                    "UltimoEvento_Data": ult_ev.get("data_hora"),
                    "UltimoEvento_Descricao": ult_ev.get("descricao"),
                    "Status": "OK"
                })

                for ev in eventos:
                    docs_str = ", ".join([f"{d['nome']} ({d['url']})" for d in ev.get("documentos", [])])
                    todos_os_eventos.append({
                        "NrProcesso": num_cnj_formatado,
                        "Evento": ev.get("evento"),
                        "DataHora": ev.get("data_hora"),
                        "Descricao": ev.get("descricao"),
                        "Usuario": ev.get("usuario"),
                        "Documentos": docs_str
                    })

                processos_completos.append(dados)
                print(f"[✓] Sucesso! Situação: {dg.get('situacao')} | Total de Eventos: {total_ev}")
            else:
                print(f"[✗] Erro na consulta de {nr_proc}: {erro_msg}")
                erros.append({"processo": nr_proc, "mensagem": erro_msg or "Nenhum dado retornado pelo eproc."})

            if self.delay_segundos > 0 and idx < total:
                time.sleep(self.delay_segundos)

        return {
            "resumo": processos_resumo,
            "eventos": todos_os_eventos,
            "completos": processos_completos,
            "erros": erros
        }

    @staticmethod
    def salvar_excel(resultado: Dict[str, Any], caminho_xlsx: str):
        os.makedirs(os.path.dirname(os.path.abspath(caminho_xlsx)) or ".", exist_ok=True)
        with pd.ExcelWriter(caminho_xlsx, engine="openpyxl") as writer:
            pd.DataFrame(resultado["resumo"]).to_excel(writer, sheet_name="Processos", index=False)
            pd.DataFrame(resultado["eventos"]).to_excel(writer, sheet_name="Eventos", index=False)
        print(f"\n[✓] Relatório Excel gerado: {caminho_xlsx}")


# =============================================================================
# 5. FUNÇÃO DIRETA PARA JUPYTER NOTEBOOK
# =============================================================================
def consultar(
    processo: Optional[str] = None,
    xlsx: Optional[str] = r"C:\Users\NoPression\Processos.xlsx",
    json_in: Optional[str] = None,
    lista: Optional[List[str]] = None,
    usuario: Optional[str] = None,
    senha: Optional[str] = None,
    saida_xlsx: str = r"C:\Users\NoPression\Processos_Resultado.xlsx",
    delay: float = 1.0
):
    """Função direta para uso em Notebooks (Jupyter / Colab / VSCode)."""
    processos = []
    if processo:
        processos = [processo]
    elif lista:
        processos = lista
    elif xlsx and os.path.exists(xlsx):
        print(f"[*] Lendo planilha Excel: {xlsx}...")
        processos = EprocLoteRunner.carregar_processos_xlsx(xlsx)
    elif json_in and os.path.exists(json_in):
        print(f"[*] Lendo arquivo JSON: {json_in}...")
        processos = EprocLoteRunner.carregar_processos_json(json_in)

    if not processos:
        print("[-] Nenhum processo informado ou arquivo não encontrado.")
        return None

    usuario = usuario or os.getenv("EPROC_USUARIO")
    senha = senha or os.getenv("EPROC_SENHA")
    if not usuario or not senha:
        raise RuntimeError("Configure EPROC_USUARIO e EPROC_SENHA com credenciais válidas do eproc TJSC.")
    runner = EprocLoteRunner(usuario=usuario, senha=senha, delay_segundos=delay)
    resultado = runner.executar_lote(processos)

    if saida_xlsx:
        runner.salvar_excel(resultado, saida_xlsx)

    return resultado


# =============================================================================
# 6. EXECUÇÃO VIA TERMINAL (CLI)
# =============================================================================
def main():
    parser = argparse.ArgumentParser(description="Consulta Processual Online eproc 1G TJSC")
    parser.add_argument("--processo", help="Número do processo individual para consulta")
    parser.add_argument("--xlsx", help="Caminho do arquivo Excel (.xlsx) de entrada com os números")
    parser.add_argument("--coluna", help="Nome da coluna com os números de processo no Excel (opcional)")
    parser.add_argument("--json-in", help="Caminho do arquivo JSON (.json) de entrada com os números")
    parser.add_argument("--lista", nargs="+", help="Lista de processos passados no terminal")
    parser.add_argument("--usuario", default=os.getenv("EPROC_USUARIO"), help="Usuário/CPF do eproc")
    parser.add_argument("--senha", default=os.getenv("EPROC_SENHA"), help="Senha do eproc")
    parser.add_argument("--saida-xlsx", help="Caminho para salvar o Excel consolidado")
    parser.add_argument("--delay", type=float, default=1.0, help="Tempo de espera entre consultas em segundos")

    # parse_known_args ignora os argumentos automáticos do Jupyter (-f kernel-*.json)
    args, _ = parser.parse_known_args()

    processos = []
    if args.xlsx:
        print(f"[*] Lendo planilha Excel: {args.xlsx}...")
        processos = EprocLoteRunner.carregar_processos_xlsx(args.xlsx, args.coluna)
    elif args.json_in:
        print(f"[*] Lendo arquivo JSON: {args.json_in}...")
        processos = EprocLoteRunner.carregar_processos_json(args.json_in)
    elif args.lista:
        processos = args.lista
    elif args.processo:
        processos = [args.processo]
    else:
        padrao_xlsx = "Processos.xlsx" if os.path.exists("Processos.xlsx") else r"C:\Users\NoPression\Processos.xlsx"
        if os.path.exists(padrao_xlsx):
            print(f"[*] Jupyter Notebook detectado: Carregando automaticamente '{padrao_xlsx}'...")
            processos = EprocLoteRunner.carregar_processos_xlsx(padrao_xlsx, args.coluna)
            if not args.saida_xlsx:
                args.saida_xlsx = r"C:\Users\NoPression\Processos_Resultado.xlsx"
        else:
            try:
                p = input("Informe o número do processo (ex: 0306812-59.2016.8.24.0008): ").strip()
                if p:
                    processos = [p]
            except Exception:
                pass

    if not processos:
        print("[-] Nenhum número de processo localizado para consulta.")
        return

    if not args.usuario or not args.senha:
        parser.error("Configure EPROC_USUARIO e EPROC_SENHA com credenciais válidas do eproc TJSC.")
    runner = EprocLoteRunner(usuario=args.usuario, senha=args.senha, delay_segundos=args.delay)
    resultado = runner.executar_lote(processos)

    saida_xlsx = args.saida_xlsx or r"C:\Users\NoPression\Processos_Resultado.xlsx"
    runner.salvar_excel(resultado, saida_xlsx)


if __name__ == "__main__":
    main()
