import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, SourceTextModule, SyntheticModule } from "node:vm";

const autorizado = { ativo: true, funcao: "administrador", lojas: { closet: true } };

async function iniciarPainel(carregarPagina) {
  const body = { inert: true, hidden: true };
  const mensagem = {};
  const tentar = { hidden: true, addEventListener(_, callback) { this.click = callback; } };
  let expirou;
  const urls = [];
  const usuario = { uid: "admin", email: "admin@example.test" };
  const auth = { currentUser: usuario };
  let notificarAuth;
  let notificarPermissao;
  let falharPermissao;
  const context = createContext({
    document: { querySelector: () => body, getElementById: (id) => ({ estadoAcessoAdmin: mensagem, tentarAcessoAdmin: tentar })[id] },
    setTimeout: (callback) => { expirou = callback; },
    clearTimeout: () => { expirou = undefined; },
    window: { location: { replace: (url) => urls.push(url), reload: () => urls.push("reload") } },
  });
  const modulos = {
    "./firebase-config.js": { auth, db: {} },
    "firebase/auth": {
      onAuthStateChanged: (_, callback) => { notificarAuth = callback; },
      signOut: async () => {},
    },
    "firebase/firestore": {
      doc: () => ({}),
      onSnapshot: (_, __, callback, onError) => {
        notificarPermissao = callback;
        falharPermissao = onError;
        return () => {};
      },
    },
  };
  const modulo = (nome) => new SourceTextModule(
    readFileSync(new URL("../../app/admin/" + nome, import.meta.url), "utf8"),
    { context },
  );
  const guard = modulo("auth-guard.js");
  await guard.link((specifier) => {
    if (specifier === "./permissoes-admin.js") return modulo("permissoes-admin.js");
    const exports = modulos[specifier];
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [nome, valor] of Object.entries(exports)) this.setExport(nome, valor);
    }, { context });
  });
  await guard.evaluate();
  guard.namespace.protegerPaginaAdmin(carregarPagina);
  notificarAuth(usuario);
  return {
    body, urls, mensagem, tentar, expirar: () => expirou(),
    falharPermissao: () => falharPermissao(new Error("Falha sintetica de leitura")),
    notificar: (dados, fromCache = false) =>
      notificarPermissao({ data: () => dados, metadata: { fromCache, hasPendingWrites: false } }),
  };
}

test("erro na leitura mantem painel bloqueado e nao inicia a pagina", async () => {
  const painel = await iniciarPainel(() => assert.fail("Pagina inicializada antes da autorizacao"));
  await painel.notificar(autorizado, true);
  assert.equal(painel.body.inert, true);
  painel.falharPermissao();
  assert.equal(painel.body.hidden, true);
  assert.equal(painel.tentar.hidden, false);
  painel.tentar.click();
  assert.deepEqual(painel.urls, ["reload"]);
});

test("painel abre com permissoes do servidor e bloqueia ao perder acesso", async () => {
  let carregamentos = 0;
  const painel = await iniciarPainel(() => { carregamentos++; return Promise.resolve(); });
  await painel.notificar(autorizado);
  assert.equal(painel.body.inert, false);
  assert.equal(painel.body.hidden, false);
  await painel.notificar({ ...autorizado, ativo: false });
  assert.equal(painel.body.inert, true);
  assert.equal(painel.body.hidden, true);
  assert.equal(carregamentos, 1);
  assert.deepEqual(painel.urls, ["./index.html?acesso=negado"]);
});

test("perda de acesso durante o carregamento impede a abertura da pagina", async () => {
  let terminar;
  const painel = await iniciarPainel(() => new Promise((resolve) => { terminar = resolve; }));
  const carregamento = painel.notificar(autorizado);
  await Promise.resolve();
  assert.equal(painel.body.hidden, false);
  await painel.notificar(undefined);
  terminar();
  await carregamento;
  assert.equal(painel.body.inert, true);
  assert.equal(painel.body.hidden, true);
});

test("demora apresenta nova tentativa sem aceitar cache", async () => {
  const painel = await iniciarPainel(() => {});
  painel.expirar();
  await painel.notificar(autorizado, true);
  assert.equal(painel.body.hidden, true);
  assert.equal(painel.tentar.hidden, false);
  await painel.notificar(autorizado);
  assert.equal(painel.body.hidden, false);
});
