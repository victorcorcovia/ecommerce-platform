const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { PROJETO_LOCAL } = require("../../functions/isolamento-ambientes.cjs");
process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
initializeApp({ projectId: PROJETO_LOCAL });

const db = getFirestore();

const colecoes = [
  "usuarios",
  "categorias",
  "produtos",
  "clientes",
  "pedidos",
  "historicoPedidos",
  "movimentacoesEstoque",
  "custos",
];

async function verificar() {
  for (const nome of colecoes) {
    const resultado = await db.collection(nome).get();
    console.log(`${nome}: ${resultado.size} documentos`);
  }
}

verificar()
  .then(() => process.exit(0))
  .catch((erro) => {
    console.error(erro);
    process.exit(1);
  });
