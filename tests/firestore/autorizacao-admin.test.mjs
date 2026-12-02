import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertFails } from "@firebase/rules-unit-testing";
import { deleteApp, initializeApp } from "firebase/app";
import { connectAuthEmulator, createUserWithEmailAndPassword, getAuth } from "firebase/auth";
import {
  collection, deleteDoc, doc, getDoc, getDocs, query, runTransaction,
  serverTimestamp, setDoc, updateDoc, where,
} from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions, httpsCallable } from "firebase/functions";

const projectId = "demo-lolly-closet";
const { emulators } = JSON.parse(readFileSync("firebase.autorizacao.test.json", "utf8"));
const authPort = emulators.auth.port;
const firestorePort = emulators.firestore.port;
const functionsPort = emulators.functions.port;
const perfis = [
  ["cliente", { ativo: true, funcao: "cliente", lojas: {} }],
  ["admin", { ativo: true, funcao: "administrador", lojas: { closet: true } }],
  ["inativo", { ativo: false, funcao: "administrador", lojas: { closet: true } }],
  ["sem-cadastro"],
  ["outra-funcao", { ativo: true, funcao: "cliente", lojas: { closet: true } }],
  ["sem-loja", { ativo: true, funcao: "administrador", lojas: {} }],
];
const sessoes = new Map();
const apps = [];
let ambiente;

function criarApp(nome) {
  const app = initializeApp({ projectId, apiKey: "demo" }, nome);
  apps.push(app);
  const functions = getFunctions(app);
  connectFunctionsEmulator(functions, "127.0.0.1", functionsPort);
  return { app, salvarBanner: httpsCallable(functions, "salvarBannerLoja"), salvarNovidades: httpsCallable(functions, "salvarNovidadesLoja") };
}

before(async () => {
  ambiente = await initializeTestEnvironment({
    projectId,
    firestore: {
      host: "127.0.0.1",
      port: firestorePort,
      rules: readFileSync("firestore.rules", "utf8"),
    },
  });
  for (const [nome, perfil] of perfis) {
    const { app, salvarBanner, salvarNovidades } = criarApp(nome);
    const auth = getAuth(app);
    connectAuthEmulator(auth, "http://127.0.0.1:" + authPort, { disableWarnings: true });
    const { user } = await createUserWithEmailAndPassword(auth, nome + "@example.test", "synthetic-password");
    sessoes.set(nome, {
      uid: user.uid,
      db: ambiente.authenticatedContext(user.uid).firestore(),
      salvarBanner,
      salvarNovidades,
    });
    if (perfil) {
      await ambiente.withSecurityRulesDisabled((contexto) =>
        setDoc(doc(contexto.firestore(), "usuarios", user.uid), perfil));
    }
  }
  await ambiente.withSecurityRulesDisabled(async (contexto) => {
    const db = contexto.firestore();
    await setDoc(doc(db, "clientes", "legado"), { nome: "Cliente de teste" });
    await setDoc(doc(db, "produtos", "sintetico"), { loja: "closet", preco: 10, estoque: 2 });
    await setDoc(doc(db, "catalogoPublico", "auth-sintetico"), { loja: "closet", preco: 10 });
  });
});

after(async () => {
  await Promise.all(apps.map(deleteApp));
  await ambiente?.cleanup();
});

const banner = { loja: "closet", tipo: "cor", cor: "#123456" };

async function verificarBloqueio(db) {
  await assertFails(getDocs(collection(db, "clientes")));
  await assertFails(getDoc(doc(db, "clientes", "legado")));
  await assertFails(updateDoc(doc(db, "produtos", "sintetico"), { preco: 15, estoque: 3 }));
  await assertFails(setDoc(doc(db, "categorias", "bloqueada"), { loja: "closet", nome: "Teste" }));
}

for (const [nome] of perfis.filter(([nome]) => nome !== "admin")) {
  test(nome + " conserva vitrine e tem operacoes administrativas bloqueadas", async () => {
    const { db, salvarBanner } = sessoes.get(nome);
    assert.equal((await getDoc(doc(db, "catalogoPublico", "auth-sintetico"))).exists(), true);
    await verificarBloqueio(db);
    await assert.rejects(salvarBanner(banner), { code: "functions/permission-denied" });
  });
}

test("visitante tem vitrine, sem acesso administrativo ao Firestore ou callable", async () => {
  const db = ambiente.unauthenticatedContext().firestore();
  assert.equal((await getDoc(doc(db, "catalogoPublico", "auth-sintetico"))).exists(), true);
  await verificarBloqueio(db);
  const { salvarBanner } = criarApp("visitante");
  await assert.rejects(salvarBanner(banner), { code: "functions/unauthenticated" });
});

test("administrador consulta clientes, edita preco, movimenta estoque, gerencia categorias e salva banner", async () => {
  const { uid, db, salvarBanner } = sessoes.get("admin");
  const referenciaUsuario = doc(db, "usuarios", uid);
  assert.equal((await getDoc(referenciaUsuario)).exists(), true);
  assert.equal((await getDocs(collection(db, "clientes"))).size, 1);
  const produtos = query(collection(db, "produtos"), where("loja", "==", "closet"));
  assert.equal((await getDocs(produtos)).size, 1);
  const produto = doc(db, "produtos", "sintetico");
  await updateDoc(produto, { preco: 15 });
  const movimentacao = doc(db, "movimentacoesEstoque", "sintetica");
  await runTransaction(db, async (transacao) => {
    const { estoque } = (await transacao.get(produto)).data();
    transacao.update(produto, { estoque: estoque + 1 });
    transacao.set(movimentacao, {
      loja: "closet", tipo: "entrada", quantidade: 1,
      produtoId: produto.id, produtoNome: "Produto sintetico",
      estoqueAnterior: estoque, estoqueNovo: estoque + 1, criadoEm: serverTimestamp(),
    });
  });
  assert.equal((await getDoc(produto)).data().preco, 15);
  assert.equal((await getDoc(produto)).data().estoque, 3);
  assert.equal((await getDoc(movimentacao)).exists(), true);
  const categoria = doc(db, "categorias", "sintetica");
  await setDoc(categoria, { loja: "closet", nome: "Categoria" });
  await updateDoc(categoria, { nome: "Categoria editada" });
  await deleteDoc(categoria);
  await salvarBanner(banner);
  const publico = ambiente.unauthenticatedContext().firestore();
  assert.equal((await getDoc(doc(publico, "aparenciaLojas", "closet"))).data().cor, banner.cor);
  await assertFails(updateDoc(referenciaUsuario, { funcao: "cliente", ativo: false }));
});

test("desativacao, remocao da loja e exclusao do cadastro interrompem novas operacoes da sessao", async () => {
  const { uid, db, salvarBanner } = sessoes.get("admin");
  const perfil = perfis.find(([nome]) => nome === "admin")[1];
  for (const mudanca of [{ ativo: false }, { lojas: { closet: false } }, null]) {
    await ambiente.withSecurityRulesDisabled(async (contexto) => {
      const referencia = doc(contexto.firestore(), "usuarios", uid);
      await setDoc(referencia, perfil);
      if (mudanca) await updateDoc(referencia, mudanca);
      else await deleteDoc(referencia);
    });
    await verificarBloqueio(db);
    await assert.rejects(salvarBanner(banner), { code: "functions/permission-denied" });
  }
});

test("Novidades salva publicado e rejeita despublicacao sem alterar a selecao salva", async () => {
  const { salvarNovidades } = sessoes.get("admin");
  await ambiente.withSecurityRulesDisabled(async (contexto) => {
    const db = contexto.firestore();
    await setDoc(doc(db, "usuarios", sessoes.get("admin").uid), perfis[1][1]);
    await setDoc(doc(db, "catalogoPublico", "novidade-publicada"), { loja: "closet", nome: "Novidade" });
  });
  const dados = { loja: "closet", produtosIds: ["novidade-publicada"] };
  assert.equal((await salvarNovidades(dados)).data.sucesso, true);
  await ambiente.withSecurityRulesDisabled((contexto) =>
    deleteDoc(doc(contexto.firestore(), "catalogoPublico", "novidade-publicada")));
  await assert.rejects(salvarNovidades(dados), {
    code: "functions/failed-precondition",
    message: /^Um dos produtos n\u00e3o est\u00e1 publicado nesta loja\.(?: \[400\])?$/,
  });
  const publico = ambiente.unauthenticatedContext().firestore();
  assert.deepEqual((await getDoc(doc(publico, "aparenciaLojas", "closet"))).data().novidades.produtosIds,
    ["novidade-publicada"]);
});
