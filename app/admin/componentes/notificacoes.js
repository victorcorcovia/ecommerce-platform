const TIPOS = {
  sucesso: { titulo: "Sucesso", duracao: 4500 },
  erro: { titulo: "Erro", duracao: 10000 },
  aviso: { titulo: "Aviso", duracao: 7500 },
  informacao: { titulo: "Informa\u00e7\u00e3o", duracao: 5500 },
};
const LIMITE = 3;
const abertas = new Map();
let interfaceNotificacoes;

function montarInterface() {
  const raiz = document.createElement("div");
  raiz.className = "admin-notificacoes";
  const lista = document.createElement("div");
  lista.className = "admin-notificacoes-lista";
  lista.setAttribute("role", "region");
  lista.setAttribute("aria-label", "Notifica\u00e7\u00f5es do painel");

  const canais = {};
  for (const urgencia of ["polite", "assertive"]) {
    const canal = document.createElement("div");
    canal.className = "admin-notificacoes-leitor";
    canal.setAttribute("aria-live", urgencia);
    canal.setAttribute("aria-atomic", "true");
    canais[urgencia] = canal;
  }

  raiz.append(lista, canais.polite, canais.assertive);
  (document.querySelector(".admin-container") || document.body).appendChild(raiz);
  return { lista, canais };
}

export function inicializarNotificacoes() {
  interfaceNotificacoes ??= montarInterface();
}

export function notificar(tipo, mensagem) {
  const texto = String(mensagem ?? "").trim();
  if (!texto || !Object.hasOwn(TIPOS, tipo)) return;

  const chave = tipo + ":" + texto;
  if (abertas.has(chave)) return;

  inicializarNotificacoes();
  const { lista, canais } = interfaceNotificacoes;
  const { titulo, duracao } = TIPOS[tipo];

  if (abertas.size >= LIMITE) {
    // Uma nova mensagem nunca remove o bot\u00e3o que est\u00e1 com foco.
    const anterior = [...abertas.values()].find(({ elemento }) =>
      !elemento.contains(document.activeElement));
    anterior?.fechar();
  }

  if (abertas.size >= LIMITE) return;

  const elemento = document.createElement("article");
  elemento.className = "admin-notificacao";
  elemento.dataset.tipo = tipo;
  const conteudo = document.createElement("div");
  const rotulo = document.createElement("strong");
  rotulo.textContent = titulo;
  const descricao = document.createElement("p");
  descricao.textContent = texto;
  conteudo.append(rotulo, descricao);

  const botao = document.createElement("button");
  botao.type = "button";
  botao.textContent = "\u00d7";
  botao.setAttribute("aria-label", "Fechar notifica\u00e7\u00e3o: " + titulo);
  elemento.append(conteudo, botao);

  let prazo;
  function fechar() {
    clearTimeout(prazo);
    abertas.delete(chave);
    elemento.remove();
  }
  function agendar() {
    clearTimeout(prazo);
    if (!elemento.matches(":hover") && !elemento.contains(document.activeElement)) {
      prazo = setTimeout(fechar, duracao);
    }
  }

  botao.addEventListener("click", fechar);
  elemento.addEventListener("mouseenter", () => clearTimeout(prazo));
  elemento.addEventListener("mouseleave", agendar);
  elemento.addEventListener("focusin", () => clearTimeout(prazo));
  elemento.addEventListener("focusout", (event) => {
    if (!elemento.contains(event.relatedTarget)) queueMicrotask(() => {
      if (elemento.isConnected) agendar();
    });
  });

  abertas.set(chave, { elemento, fechar });
  lista.appendChild(elemento);
  agendar();
  const canal = canais[tipo === "erro" ? "assertive" : "polite"];
  canal.textContent = "";
  requestAnimationFrame(() => {
    if (elemento.isConnected) canal.textContent = titulo + ". " + texto;
  });
}
