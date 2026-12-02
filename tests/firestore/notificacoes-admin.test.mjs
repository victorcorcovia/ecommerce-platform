import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, SourceTextModule } from "node:vm";

function elemento() {
  return {
    filhos: [], atributos: {}, eventos: {}, dataset: {},
    append(...filhos) { for (const filho of filhos) this.appendChild(filho); },
    appendChild(filho) { this.filhos.push(filho); filho.pai = this; filho.isConnected = true; },
    setAttribute(nome, valor) { this.atributos[nome] = valor; },
    removeAttribute(nome) { delete this.atributos[nome]; },
    addEventListener(nome, callback) { this.eventos[nome] = callback; },
    matches(seletor) { return seletor === ":focus" ? this.focado : false; },
    contains(outro) { return this === outro || this.filhos.some((filho) => filho.contains(outro)); },
    focus() { this.focado = true; },
    remove() {
      this.pai.filhos = this.pai.filhos.filter((filho) => filho !== this);
      this.isConnected = false;
    },
  };
}

async function ambiente() {
  const painel = elemento();
  const document = Object.assign(elemento(), {
    body: elemento(), querySelector: () => painel, createElement: elemento,
  });
  const prazos = new Map();
  let id = 0;
  const contexto = createContext({
    document, requestAnimationFrame: (callback) => callback(), queueMicrotask,
    setTimeout: (callback, duracao) => { prazos.set(++id, { callback, duracao }); return id; },
    clearTimeout: (timer) => prazos.delete(timer),
  });
  const ler = (arquivo) => new SourceTextModule(readFileSync(
    new URL("../../app/admin/componentes/" + arquivo, import.meta.url), "utf8",
  ), { context: contexto });
  const notificacoes = ler("notificacoes.js");
  await notificacoes.link(() => assert.fail("M\u00f3dulo inesperado"));
  await notificacoes.evaluate();
  return { painel, document, prazos, notificacoes, ler };
}

test("notifica\u00e7\u00f5es anunciam o tipo, evitam duplicatas e limitam a pilha", async () => {
  const { painel, notificacoes, prazos } = await ambiente();
  const { notificar } = notificacoes.namespace;
  notificar("sucesso", "Produto salvo");
  const [raiz] = painel.filhos;
  const [lista, educado, urgente] = raiz.filhos;
  notificar("sucesso", "Produto salvo");
  assert.equal(lista.filhos.length, 1);
  assert.equal(educado.textContent, "Sucesso. Produto salvo");
  assert.equal(educado.atributos["aria-live"], "polite");
  notificar("aviso", "Confira o pre\u00e7o");
  notificar("informacao", "Sele\u00e7ão cancelada");
  notificar("erro", "Falha no envio");
  assert.equal(lista.filhos.length, 3);
  assert.equal(urgente.textContent, "Erro. Falha no envio");
  assert.equal(urgente.atributos["aria-live"], "assertive");
  const erro = lista.filhos.at(-1);
  assert(erro.filhos[1].atributos["aria-label"]);
  erro.eventos.mouseenter();
  assert.equal([...prazos.values()].some(({ duracao }) => duracao === 10000), false);
  erro.eventos.mouseleave();
  assert.equal([...prazos.values()].some(({ duracao }) => duracao === 10000), true);
  erro.filhos[1].eventos.click();
  assert.equal(lista.filhos.length, 2);
});

test("valida\u00e7ão nativa mantém campos inv\u00e1lidos bloqueados e avisa apenas sobre o primeiro", async () => {
  const { painel, document, notificacoes, ler } = await ambiente();
  const validacao = ler("validacao-formularios.js");
  await validacao.link(() => notificacoes);
  await validacao.evaluate();
  const form = elemento();
  const campo = Object.assign(elemento(), { form, validationMessage: "Campo obrigat\u00f3rio", labels: [{ textContent: "Nome" }] });
  const segundo = Object.assign(elemento(), { form, validationMessage: "Outro campo obrigat\u00f3rio" });
  let bloqueados = 0;
  document.eventos.invalid({ target: campo, preventDefault() { bloqueados++; } });
  document.eventos.invalid({ target: segundo, preventDefault() { bloqueados++; } });
  await Promise.resolve();
  assert.equal(bloqueados, 2);
  assert.equal(campo.focado, true);
  assert.equal(campo.atributos["aria-invalid"], "true");
  assert.equal(painel.filhos[0].filhos[0].filhos.length, 1);
  assert.equal(painel.filhos[0].filhos[1].textContent, "Aviso. Nome: Campo obrigat\u00f3rio");
  campo.validity = { valid: true };
  document.eventos.input({ target: campo });
  assert.equal(campo.atributos["aria-invalid"], undefined);
});
