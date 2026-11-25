const fs = require("node:fs");
const path = require("node:path");

const ambientes = {
  production: { projeto: "lojas-lolly", pasta: "dist" },
  staging: { projeto: "lolly-homologacao", pasta: "dist-staging" },
};

function verificarArtefato(modo, env) {
  const esperado = Object.hasOwn(ambientes, modo) && ambientes[modo];
  if (!esperado || env.GCLOUD_PROJECT !== esperado.projeto) {
    throw new Error("Projeto Firebase incompativel com a configuracao do Hosting.");
  }

  const raiz = path.resolve(__dirname, "../..");
  const pasta = path.join(raiz, esperado.pasta);
  if (!env.RESOURCE_DIR || path.relative(pasta, path.resolve(env.RESOURCE_DIR)) ||
      !fs.existsSync(pasta) ||
      path.relative(path.join(fs.realpathSync(raiz), esperado.pasta), fs.realpathSync(pasta))) {
    throw new Error("Diretorio de Hosting incorreto ou ausente. Gere o build do ambiente selecionado.");
  }

  const entradas = fs.readdirSync(pasta, { recursive: true, withFileTypes: true });
  const paginas = entradas.filter((entrada) => entrada.isFile() && entrada.name.endsWith(".html"));
  const marcador = '<meta name="lolly-build-project" content="' + esperado.projeto + '">';
  if (!paginas.some((pagina) => pagina.parentPath === pasta && pagina.name === "index.html") ||
      entradas.some((entrada) => entrada.isSymbolicLink()) ||
      paginas.some((pagina) => !fs.readFileSync(path.join(pagina.parentPath, pagina.name), "utf8").includes(marcador))) {
    throw new Error("Build ausente ou incompativel com o projeto Firebase selecionado.");
  }
}

try {
  verificarArtefato(process.argv[2], process.env);
  console.log("Projeto e artefato do Hosting conferidos.");
} catch (erro) {
  console.error(erro.message);
  process.exitCode = 1;
}
