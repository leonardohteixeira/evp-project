const { chromium } = require("/tmp/juris-sc-qa/node_modules/playwright-core");
const XLSX = require("../frontend/node_modules/xlsx");

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

(async () => {
  const browser = await chromium.launch({
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1024 } });
  const browserErrors = [];
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });

  await page.goto("http://127.0.0.1:8787", { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Nova consulta", exact: true }).waitFor();
  assert(await page.getByText("Script de consulta ainda não conectado").isVisible(), "Aviso de script ausente não apareceu");
  await page.screenshot({ path: "/tmp/juris-sc-desktop.png", fullPage: true });

  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet([
    ["Cliente", "Número do processo", "Observação"],
    ["Ana", "0306812-59.2016.8.24.0008", "válido"],
    ["Beto", "0306812-59.2016.8.24.0008", "duplicado"],
    ["Carla", "não é processo", "inválido"],
    ["Dora", "", "linha sem número"],
  ]);
  XLSX.utils.book_append_sheet(workbook, worksheet, "Processos");
  const buffer = Buffer.from(XLSX.write(workbook, { bookType: "xlsx", type: "buffer" }));
  await page.locator('input[type="file"]').setInputFiles({
    name: "processos-teste.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer,
  });
  await page.getByText("Arquivo carregado").waitFor();
  const metricValues = await page.locator(".summary-metric strong").allTextContents();
  assert(metricValues.join(",") === "4,1,2,1", `Resumo inesperado: ${metricValues.join(",")}`);
  assert(await page.getByRole("button", { name: "Iniciar consultas" }).isDisabled(), "Consulta deveria estar bloqueada sem script");
  await page.screenshot({ path: "/tmp/juris-sc-import.png", fullPage: true });

  await page.getByRole("button", { name: "Resultados", exact: true }).click();
  await page.getByRole("heading", { name: "Resultados", exact: true }).waitFor();
  assert(await page.getByText("Nenhuma execução registrada.").isVisible(), "Estado vazio de resultados ausente");

  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  await page.getByRole("heading", { name: "Dashboard", exact: true }).waitFor();
  assert(await page.getByText("Ainda não há dados para comparar").isVisible(), "Estado vazio do dashboard ausente");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Nova consulta", exact: true }).click();
  await page.getByRole("heading", { name: "Nova consulta", exact: true }).waitFor();
  await page.screenshot({ path: "/tmp/juris-sc-mobile.png", fullPage: true });

  assert(browserErrors.length === 0, `Erros no console: ${browserErrors.join(" | ")}`);
  console.log(JSON.stringify({
    desktop: "/tmp/juris-sc-desktop.png",
    imported: "/tmp/juris-sc-import.png",
    mobile: "/tmp/juris-sc-mobile.png",
    metrics: metricValues,
    consoleErrors: browserErrors,
  }, null, 2));
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
