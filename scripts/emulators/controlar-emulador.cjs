const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");

const raiz = path.resolve(__dirname, "..", "..");
const backups = path.join(raiz, "backups");
const indicador = path.join(backups, "backup-ativo.txt");
const sinal = path.join(backups, "encerrar-emulador.sinal");
const trava = path.join(backups, "sessao-emulador.lock");
const configuracao = path.join(raiz, "firebase.json");
const { PROJETO_LOCAL } = require("../../functions/isolamento-ambientes.cjs");
const firebaseRelativo = "node_modules/firebase-tools/lib/bin/firebase.js";
const firebaseJs = [
  path.join(raiz, firebaseRelativo),
  path.join(process.env.APPDATA || raiz, "npm", firebaseRelativo),
].find((arquivo) => fs.existsSync(arquivo));

const arquivos = [
  "firebase-export-metadata.json",
  "firestore_export/firestore_export.overall_export_metadata",
  "firestore_export/all_namespaces/all_kinds/output-0",
  "auth_export/accounts.json"
];

function validarBackup(diretorio) {
  for (const arquivo of arquivos) {
    if (!fs.existsSync(path.join(diretorio, arquivo))) {
      throw new Error(`Backup incompleto: ${arquivo}`);
    }
  }

  const metadata = JSON.parse(
    fs.readFileSync(
      path.join(diretorio, "firebase-export-metadata.json"),
      "utf8"
    )
  );

  if (!metadata.firestore || !metadata.auth) {
    throw new Error("Metadados do backup incompletos.");
  }
}

function iniciarProcesso(executavel, argumentos) {
  const processo = spawn(executavel, argumentos, {
    cwd: raiz,
    // Pipes preservam os logs e permitem ao Windows iniciar sem uma janela de console.
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true
  });
  processo.stdout.pipe(process.stdout, { end: false });
  processo.stderr.pipe(process.stderr, { end: false });
  return processo;
}

function executar(argumentos) {
  return iniciarProcesso(process.execPath, [firebaseJs, ...argumentos]);
}

function aguardar(processo, operacao) {
  return new Promise((resolve, reject) => {
    processo.once("error", reject);
    processo.once("close", (codigo, sinal) => {
      if (codigo === 0) resolve();
      else reject(new Error(operacao + " encerrou com " +
        (sinal ? "sinal " + sinal : "codigo " + codigo)));
    });
  });
}

async function verificarPortas() {
  const { emulators } = JSON.parse(fs.readFileSync(configuracao, "utf8"));
  const servicos = ["auth", "firestore", "functions"];
  if (emulators.ui?.enabled) servicos.push("ui");

  for (const nome of servicos) {
    const { host, port } = emulators[nome];
    await new Promise((resolve, reject) => {
      const servidor = net.createServer();
      servidor.once("error", (erro) => {
        const motivo = erro.code === "EADDRINUSE" ? "ocupada" : "indisponivel (" + erro.code + ")";
        reject(new Error("Porta de " + nome + " " + motivo + ": " + host + ":" + port +
          ". Verifique a sessao existente antes de tentar novamente."));
      });
      servidor.listen({ host, port, exclusive: true }, () => servidor.close(resolve));
    });
  }
}

function dataAtual() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");

  return [
    d.getFullYear(),
    p(d.getMonth() + 1),
    p(d.getDate())
  ].join("-") + "_" + [
    p(d.getHours()),
    p(d.getMinutes()),
    p(d.getSeconds())
  ].join("-");
}

async function main() {
  if (!firebaseJs) {
    throw new Error("Firebase CLI nao encontrado.");
  }

  if (fs.existsSync(sinal)) {
    throw new Error("Existe um sinal de parada antigo. Verifique antes de iniciar.");
  }

  const nome = fs.readFileSync(indicador, "utf8").trim();

  if (!/^automatico-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/.test(nome)) {
    throw new Error("Nome do backup ativo invalido.");
  }

  const origem = path.join(backups, nome);
  validarBackup(origem);
  await verificarPortas();

  console.log("Importando backup:", nome);

  const emulador = executar([
    "emulators:start",
    "--config", configuracao,
    "--project", PROJETO_LOCAL,
    "--only", "auth,firestore,functions",
    "--import", origem
  ]);

  process.on("SIGINT", () => {
    console.log("\nCtrl+C detectado. Solicitando encerramento seguro...");
    try {
      fs.writeFileSync(sinal, "encerrar\n", { flag: "wx" });
    } catch (erro) {
      if (erro.code !== "EEXIST") {
        console.error(erro.message);
      }
    }
  });

  let ativo = true;
  let falha;
  const finalizado = aguardar(emulador, "Firebase CLI (emulators:start)").catch((erro) => { falha = erro; }).finally(() => { ativo = false; });

  async function exportar() {
    const novoNome = "automatico-" + dataAtual();
    const destino = path.join(backups, novoNome);
    if (fs.existsSync(destino)) throw new Error("Destino do backup ja existe.");

    console.log("Exportando backup:", novoNome);
    await aguardar(executar([
      "emulators:export", destino, "--config", configuracao, "--project", PROJETO_LOCAL
    ]), "Firebase CLI (emulators:export)");
    validarBackup(destino);

    if (fs.readFileSync(indicador, "utf8").trim() !== nome) {
      throw new Error("O indicador do backup mudou durante a sessao.");
    }

    const temporario = indicador + "." + process.pid + ".tmp";
    fs.writeFileSync(temporario, novoNome + "\n", { encoding: "utf8", flag: "wx" });
    fs.renameSync(temporario, indicador);
    console.log("Backup ativo atualizado:", novoNome);
  }

  console.log("Aguardando solicitacao de encerramento...");
  while (ativo) {
    if (!fs.existsSync(sinal)) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      continue;
    }

    fs.unlinkSync(sinal);
    try {
      await exportar();
      break;
    } catch (erro) {
      console.error("Exportacao nao concluida. Backup anterior preservado. Solicite a parada novamente:", erro.message);
    }
  }

  if (!ativo) {
    const motivo = falha?.message || "Firebase encerrou antes da exportacao.";
    throw new Error(motivo + ". Consulte a saida acima e o firebase-debug.log, se disponivel.");
  }

  console.log("Exportacao validada. Encerrando Firebase...");

  const encerramento = iniciarProcesso("taskkill.exe", [
    "/PID",
    String(emulador.pid),
    "/T",
    "/F"
  ]);

  await aguardar(encerramento, "Encerramento do processo Firebase");
  await finalizado;
  console.log("Solicitacao de encerramento enviada.");

  if (fs.existsSync(sinal)) fs.unlinkSync(sinal);
  console.log("Backup anterior preservado no local original.");
}

async function executarSessao() {
  const arquivo = fs.openSync(trava, "wx");
  try {
    await main();
  } finally {
    fs.closeSync(arquivo);
    fs.unlinkSync(trava);
  }
}

executarSessao().catch((erro) => {
  console.error("ERRO:", erro.message);
  process.exitCode = 1;
});
