import { notificar } from "./componentes/notificacoes.js";
import { IMAGEM_PRODUTO_INDISPONIVEL } from "../imagem-produto.js";
import { urlImagemCloudinary } from "../cloudinary-ambiente.js";
import { db } from "./firebase-config.js";
import { functions } from "./firebase-config.js";
import { httpsCallable } from "firebase/functions";

const salvarNovidadesLoja = httpsCallable(functions, "salvarNovidadesLoja");

import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
} from "firebase/firestore";

const LOJA = "closet";
const listaProdutos = document.getElementById("listaProdutosNovidades");
const botaoSalvarNovidades = document.getElementById("salvarNovidades");

let carregamentoConcluido = false;

async function carregarProdutosNovidades() {
  const loja = LOJA;
  carregamentoConcluido = false;
  botaoSalvarNovidades.disabled = true;

  listaProdutos.textContent = "Carregando produtos...";

  try {
    const consulta = query(
      collection(db, "catalogoPublico"),
      where("loja", "==", loja),
    );

    const [resultado, documentoAparencia] = await Promise.all([
      getDocs(consulta),
      getDoc(doc(db, "aparenciaLojas", loja)),
    ]);

    const produtosSalvos = documentoAparencia.exists()
      ? documentoAparencia.data().novidades?.produtosIds || []
      : [];

    const idsSalvos = new Set(
      Array.isArray(produtosSalvos) ? produtosSalvos : [],
    );

    listaProdutos.replaceChildren();

    carregamentoConcluido = true;
    botaoSalvarNovidades.disabled = false;

    const publicados = resultado.docs.filter((documento) => {
      const { nome } = documento.data();
      return typeof nome === "string" && nome.trim().length > 0;
    });
    if (publicados.length === 0) {
      listaProdutos.textContent = "Nenhum produto publicado nesta loja.";
    }

    const elegiveis = new Set(publicados.map((documento) => documento.id));
    if ([...idsSalvos].some((id) => !elegiveis.has(id))) {
      const aviso = document.createElement("p");
      aviso.setAttribute("role", "status");
      aviso.textContent = "Um destaque salvo deixou de estar publicado nesta loja.";
      listaProdutos.appendChild(aviso);
    }

    publicados.forEach((documento) => {
      const produto = documento.data();

      // Card do produto
      const label = document.createElement("label");
      label.className = "produto-novidade-item";

      // Imagem principal
      const imagem = document.createElement("img");
      imagem.className = "produto-novidade-imagem";

      const urlImagem = urlImagemCloudinary(produto.imagens?.[0], "produtos");

      imagem.src = urlImagem.startsWith("https://")
        ? urlImagem
        : IMAGEM_PRODUTO_INDISPONIVEL;

      imagem.alt = produto.nome || "Imagem do produto";
      imagem.loading = "lazy";

      // Informações do produto
      const informacoes = document.createElement("div");
      informacoes.className = "produto-novidade-info";

      const nome = document.createElement("span");
      nome.className = "produto-novidade-nome";
      nome.textContent = produto.nome || "Produto sem nome";

      const preco = document.createElement("span");
      preco.className = "produto-novidade-preco";

      preco.textContent = Number(produto.preco || 0).toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL",
      });

      // Nome da loja
      const nomeLoja = document.createElement("span");
      nomeLoja.className = "produto-novidade-loja";

      nomeLoja.textContent = "Lolly Closet";

      informacoes.append(nome, preco, nomeLoja);

      // Checkbox
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = documento.id;
      checkbox.name = "produtoNovidade";
      checkbox.checked = idsSalvos.has(documento.id);
      checkbox.addEventListener("change", () => {
        const selecionados = listaProdutos.querySelectorAll(
          'input[name="produtoNovidade"]:checked',
        );

        if (selecionados.length > 3) {
          checkbox.checked = false;
          notificar("aviso", "Você pode selecionar no máximo 3 produtos.");
        }
      });

      // Montar card
      label.append(imagem, informacoes, checkbox);
      listaProdutos.appendChild(label);
    });
  } catch (erro) {
    console.error("Erro ao carregar produtos:", erro);
    listaProdutos.textContent = "Erro ao carregar produtos.";
  }
}

carregarProdutosNovidades();

botaoSalvarNovidades.addEventListener("click", async () => {
  if (!carregamentoConcluido) return;

  const loja = LOJA;

  const produtosIds = Array.from(
    listaProdutos.querySelectorAll('input[name="produtoNovidade"]:checked'),
  ).map((checkbox) => checkbox.value);

  if (produtosIds.length > 3) {
    notificar("aviso", "Selecione no máximo 3 produtos.");
    return;
  }

  botaoSalvarNovidades.disabled = true;

  try {
    const resultado = await salvarNovidadesLoja({
      loja,
      produtosIds,
    });

    if (resultado.data?.sucesso !== true) {
      throw new Error("O salvamento não foi confirmado.");
    }

    notificar("sucesso", "Novidades salvas com sucesso!");
  } catch (erro) {
    console.error("Erro ao salvar Novidades:", erro);
    if (erro?.code === "functions/failed-precondition") {
      await carregarProdutosNovidades();
      notificar("aviso", "A seleção mudou. Confira os produtos publicados e selecione novamente.");
    } else {
      notificar("erro", "Não foi possível salvar as Novidades: " + erro.message);
    }
  } finally {
    if (carregamentoConcluido) {
      botaoSalvarNovidades.disabled = false;
    }
  }
});
