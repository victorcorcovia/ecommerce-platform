
const { defineConfig, loadEnv } = require("vite");
const fs = require("node:fs");
const path = require("node:path");

const appRoot = path.resolve(__dirname, "app");
const { PROJETO_LOCAL } = require("./functions/isolamento-ambientes.cjs");

const paginas = ["admin", "closet"];
const entradas = {};

for (const pasta of paginas) {
  const dir = path.resolve(appRoot, pasta);

  for (const arquivo of fs
    .readdirSync(dir)
    .filter((nome) => nome.endsWith(".html"))) {
    const caminho = path.resolve(dir, arquivo);

    const chave = path
      .relative(appRoot, caminho)
      .replace(/\\/g, "/")
      .replace(/\.html$/, "");

    entradas[chave] = caminho;
  }
}

module.exports = defineConfig(({ command, mode, isPreview }) => {
  const local = command === "serve" && !isPreview;
  if (local ? mode !== "development" : !["production", "staging"].includes(mode)) {
    throw new Error("Use development no servidor local ou staging/production no build.");
  }

  const env = loadEnv(mode, appRoot, "");
  const projeto = local ? PROJETO_LOCAL : mode === "staging" ? "lolly-homologacao" : "lojas-lolly";
  // O ID legado com a flag expl?cita continua aceito, mas o SDK usa apenas o projeto demo.
  const aliasLocal = local && env.VITE_FIREBASE_PROJECT_ID === "lojas-lolly" &&
    env.VITE_USE_EMULATORS === "true";
  if (
    (!aliasLocal && env.VITE_FIREBASE_PROJECT_ID !== undefined && env.VITE_FIREBASE_PROJECT_ID !== projeto) ||
    (env.VITE_USE_EMULATORS !== undefined && env.VITE_USE_EMULATORS !== String(local))
  ) {
    throw new Error("Configura??o Firebase incompat?vel com o modo Vite.");
  }

  const distRoot = path.resolve(__dirname, mode === "staging" ? "dist-staging" : "dist");

  return {
    root: appRoot,
    plugins: [
      {
        name: "lolly-marcador-hosting",
        transformIndexHtml: {
          order: "pre",
          handler() {
            const tags = command === "build" ? [{
              tag: "meta",
              attrs: { name: "lolly-build-project", content: projeto },
              injectTo: "head",
            }] : [];
            return tags;
          },
        },
      },
      {
        name: "lolly-closet-pagina-inicial",

        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const url = req.url?.split("?")[0];

            if (url === "/") {
              res.writeHead(302, {
                Location: "/closet/",
              });
              res.end();
              return;
            }

            next();
          });
        },


        closeBundle() {
          if (command !== "build") return;
          const arquivos = [
            "admin/cabecalho-mobile.js",
            "closet/script.js",
            "closet/menu-mobile.js",
          ];

          for (const arquivo of arquivos) {
            const origem = path.join(appRoot, arquivo);
            const destino = path.join(distRoot, arquivo);

            if (!fs.existsSync(origem)) {
              throw new Error(
                `Script nao encontrado: ${arquivo}`
              );
            }

            fs.mkdirSync(path.dirname(destino), {
              recursive: true,
            });

            fs.copyFileSync(origem, destino);
          }

          // Página inicial do site publicado.
          const indexHtml = `<!doctype html>
  <html lang="pt-BR">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="lolly-build-project" content="${projeto}">
    <title>Lolly Closet</title>
    <meta http-equiv="refresh" content="0;url=./closet/">
    <script>
      window.location.replace("./closet/");
    </script>
  </head>
  <body>
    <p>
      Abrindo a Lolly Closet...
      <a href="./closet/">Entrar na loja</a>
    </p>
  </body>
  </html>`;

          fs.writeFileSync(
            path.join(distRoot, "index.html"),
            indexHtml,
            "utf8"
          );

          console.log(
            "Scripts copiados e p?gina inicial criada na sa?da do modo " + mode
          );
        },
      },
    ],

    server: {
      host: "127.0.0.1",
      watch: {
        ignored: [
          "**/backups/**",
          "**/firebase-export-*/**",
          "**/teste-*/**",
        ],
      },
    },

    build: {
      outDir: distRoot,
      emptyOutDir: true,

      rollupOptions: {
        input: entradas,
      },
    },
  };
});
