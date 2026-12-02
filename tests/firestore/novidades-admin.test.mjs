import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, SourceTextModule, SyntheticModule } from "node:vm";

test("seletor usa publicacoes da Closet, avisa sobre destaque antigo e atualiza apos recusa", async () => {
  const elementos = new Map();
  const criar = () => ({
    children: [],
    append(...filhos) { this.children.push(...filhos); },
    appendChild(filho) { this.append(filho); },
    replaceChildren() { this.children = []; },
    setAttribute() {},
    addEventListener(_, fn) { this.click = fn; },
    querySelectorAll() { return [{ value: "publicado" }]; },
  });
  const lista = criar();
  const salvar = criar();
  elementos.set("listaProdutosNovidades", lista);
  elementos.set("salvarNovidades", salvar);
  const avisos = [];
  const consultas = [];
  let publicado = true;
  const registro = (id, data) => ({ id, data: () => data });
  const context = createContext({
    document: { getElementById: (id) => elementos.get(id), createElement: criar },
    console: { error() {} },
  });
  const mocks = {
    "./componentes/notificacoes.js": { notificar: (_, msg) => avisos.push(msg) },
    "../imagem-produto.js": { IMAGEM_PRODUTO_INDISPONIVEL: "placeholder.png" },
    "../cloudinary-ambiente.js": { urlImagemCloudinary: (url) => url || "" },
    "./firebase-config.js": { db: {}, functions: {} },
    "firebase/functions": {
      httpsCallable: () => async () => {
        publicado = false;
        throw Object.assign(new Error("despublicado"), { code: "functions/failed-precondition" });
      },
    },
    "firebase/firestore": {
      collection: (_, nome) => nome,
      doc: () => ({}),
      where: (...args) => args,
      query: (...args) => args,
      getDocs: async (args) => {
        consultas.push(args);
        const docs = [registro("sem-nome", {})];
        if (publicado) docs.push(registro("publicado", { nome: "Produto de teste" }));
        return { docs };
      },
      getDoc: async () => ({ exists: () => true, data: () => ({ novidades: { produtosIds: ["antigo"] } }) }),
    },
  };
  const origem = new URL("../../app/admin/novidades.js", import.meta.url);
  const modulo = new SourceTextModule(readFileSync(origem, "utf8"), { context });
  await modulo.link((nome) => {
    const exports = mocks[nome];
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [chave, valor] of Object.entries(exports)) this.setExport(chave, valor);
    }, { context });
  });
  await modulo.evaluate();
  await new Promise(setImmediate);
  assert.equal(JSON.stringify(consultas[0]), JSON.stringify(["catalogoPublico", ["loja", "==", "closet"]]));
  assert.match(lista.children[0].textContent, /deixou de estar publicado/);
  assert.equal(lista.children.length, 2);
  assert.equal(lista.children[1].children[0].src, "placeholder.png");
  await salvar.click();
  assert.equal(consultas.length, 2);
  assert.equal(lista.children.length, 1);
  assert.match(avisos[0], /selecione novamente/);
});
