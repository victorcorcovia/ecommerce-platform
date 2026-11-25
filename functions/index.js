"use strict";

const { setGlobalOptions } = require("firebase-functions/v2");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { defineSecret } = require("firebase-functions/params");

const { initializeApp } = require("firebase-admin/app");
const {
  getFirestore,
  FieldValue,
  FieldPath,
} = require("firebase-admin/firestore");

const { v2: cloudinary } = require("cloudinary");
const crypto = require("node:crypto");

// ==========================================
// IDENTIFICADOR DO CONTROLE DE IMAGENS
// ==========================================

function obterIdControleImagem(publicId) {
  if (typeof publicId !== "string" || !publicId.trim()) {
    throw new HttpsError(
      "invalid-argument",
      "Identificador da imagem invÃ¡lido.",
    );
  }

  return crypto.createHash("sha256").update(publicId, "utf8").digest("hex");
}

function referenciaControleImagem(publicId) {
  return db
    .collection("controleImagensProdutos")
    .doc(obterIdControleImagem(publicId));
}

// ==========================================
// VALIDAR CONTROLE DE IMAGEM
// ==========================================

function verificarControleImagemDisponivel(documento, publicId) {
  if (!documento.exists) {
    return;
  }

  const controle = documento.data();

  if (controle.publicId !== publicId || controle.status !== "ativa") {
    throw new HttpsError(
      "failed-precondition",
      "Esta imagem estÃ¡ bloqueada ou reservada para exclusÃ£o.",
    );
  }
}

// ==========================================
// FIREBASE ADMIN
// ==========================================

const { RAIZ_CLOUDINARY_LEGADA, obterCloudName, obterPastaImagem, imagemDoAmbiente, obterAmbiente } = require("./isolamento-ambientes.cjs");

if (process.env.FUNCTIONS_EMULATOR === "true" && obterAmbiente(process.env) !== "local") {
  throw new Error("Functions locais exigem projeto demo e emuladores Auth e Firestore em loopback.");
}

initializeApp();

const db = getFirestore();

// ==========================================
// SEGREDO DO CLOUDINARY
// ==========================================

const cloudinaryApiSecret = defineSecret("CLOUDINARY_API_SECRET");
// O emulador n?o deve buscar segredos no Secret Manager.
const cloudinaryChaveHomologacao = defineSecret("CLOUDINARY_STAGING_API_KEY");
const segredosCloudinary = process.env.FUNCTIONS_EMULATOR === "true" ? [] : [cloudinaryApiSecret];
if (obterAmbiente(process.env) === "staging") segredosCloudinary.push(cloudinaryChaveHomologacao);

// ==========================================
// CONFIGURAÃ‡Ã•ES GERAIS
// ==========================================

setGlobalOptions({
  maxInstances: 10,
  memory: "256MiB",
  timeoutSeconds: 30,
});

function pastaImagemAtual(tipo) {
  return obterPastaImagem(obterAmbiente(process.env), tipo);
}

function imagemDoAmbienteAtual(tipo, publicId) {
  return imagemDoAmbiente(obterAmbiente(process.env), tipo, publicId);
}

function eReferenciaLegadaLocal(publicId) {
  return obterAmbiente(process.env) === "local" &&
    typeof publicId === "string" &&
    publicId.startsWith(RAIZ_CLOUDINARY_LEGADA + "/produtos/") &&
    imagemDoAmbiente("production", "produtos", publicId);
}

async function validarAdministrador(request, loja) {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "VocÃª precisa estar autenticado.");
  }

  if (loja !== "closet") {
    throw new HttpsError(
      "invalid-argument",
      "Loja inválida. Utilize closet.",
    );
  }

  let usuarioDoc;

  try {
    usuarioDoc = await db.collection("usuarios").doc(request.auth.uid).get();
  } catch (erro) {
    console.error("Erro ao consultar usuÃ¡rio:", erro);

    throw new HttpsError(
      "internal",
      "NÃ£o foi possÃ­vel validar as permissÃµes.",
    );
  }

  if (!usuarioDoc.exists) {
    throw new HttpsError(
      "permission-denied",
      "UsuÃ¡rio nÃ£o cadastrado no sistema.",
    );
  }

  const usuario = usuarioDoc.data();

  if (usuario.ativo !== true) {
    throw new HttpsError("permission-denied", "UsuÃ¡rio desativado.");
  }

  if (usuario.funcao !== "administrador") {
    throw new HttpsError(
      "permission-denied",
      "Apenas administradores podem gerenciar produtos e imagens.",
    );
  }

  if (usuario.lojas?.[loja] !== true) {
    throw new HttpsError(
      "permission-denied",
      "VocÃª nÃ£o possui acesso a esta loja.",
    );
  }
}

// ==========================================
// FUNÃ‡ÃƒO AUXILIAR: CONFIGURAR CLOUDINARY
// ==========================================

function configurarCloudinary() {
  const ambiente = obterAmbiente(process.env);
  const producao = ambiente === "production";
  const cloudName = obterCloudName(process.env, ambiente);
  const apiKey = ambiente === "staging"
    ? cloudinaryChaveHomologacao.value()
    : producao ? process.env.CLOUDINARY_API_KEY : process.env.CLOUDINARY_TEST_API_KEY;

  if (!ambiente || !cloudName || !apiKey) {
    throw new HttpsError("failed-precondition", "Serviço de imagens indisponível neste ambiente.");
  }

  // Na homologa??o, o segredo pertence ao projeto de homologa??o.
  const apiSecret = ambiente === "local"
    ? process.env.CLOUDINARY_TEST_API_SECRET
    : cloudinaryApiSecret.value();

  if (!cloudName || !apiKey || !apiSecret) {
    console.error("ConfiguraÃ§Ã£o do Cloudinary incompleta.");

    throw new HttpsError("internal", "Serviço de imagens indisponível.");
  }

  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
    secure: true,
  });

  return { cloudName, apiKey, apiSecret };
}

// ==========================================
// FUNÃ‡ÃƒO: AUTORIZAR UPLOAD DE PRODUTO
// ==========================================

exports.autorizarUploadProduto = onCall(
  {
    secrets: segredosCloudinary,
    enforceAppCheck: false,
    maxInstances: 5,
  },
  async (request) => {
    const loja = request.data?.loja;

    // 1. Validar usuÃ¡rio e loja
    await validarAdministrador(request, loja);

    // 2. Configurar Cloudinary
    const { cloudName, apiKey, apiSecret } = configurarCloudinary();

    // 3. Preparar upload
    const pastaDestino = pastaImagemAtual("produtos");

    const timestamp = Math.floor(Date.now() / 1000);
    const publicId = crypto.randomUUID();

    const parametrosUpload = {
      timestamp,
      folder: pastaDestino,
      public_id: publicId,
      overwrite: false,
    };

    // 4. Gerar assinatura
    const signature = cloudinary.utils.api_sign_request(
      parametrosUpload,
      apiSecret,
    );

    // 5. Retornar autorizaÃ§Ã£o
    return {
      autorizado: true,
      cloudName,
      apiKey,
      timestamp,
      signature,
      folder: pastaDestino,
      publicId,
      overwrite: false,
    };
  },
);

// ==========================================
// AUTORIZAR UPLOAD DE BANNER
// ==========================================

exports.autorizarUploadBanner = onCall(
  {
    secrets: segredosCloudinary,
    enforceAppCheck: false,
    maxInstances: 5,
  },
  async (request) => {
    const loja = request.data?.loja;

    // Validar administrador e acesso Ã  loja
    await validarAdministrador(request, loja);

    // Configurar Cloudinary
    const { cloudName, apiKey, apiSecret } = configurarCloudinary();

    // Pasta especÃ­fica dos banners
    const pastaDestino = pastaImagemAtual("banners");

    const timestamp = Math.floor(Date.now() / 1000);
    const publicId = crypto.randomUUID();

    const parametrosUpload = {
      timestamp,
      folder: pastaDestino,
      public_id: publicId,
      overwrite: false,
    };

    const signature = cloudinary.utils.api_sign_request(
      parametrosUpload,
      apiSecret,
    );

    return {
      autorizado: true,
      cloudName,
      apiKey,
      timestamp,
      signature,
      folder: pastaDestino,
      publicId,
      overwrite: false,
    };
  },
);

// ==========================================
// AUTORIZAR UPLOAD DE IMAGEM DE CATEGORIA
// ==========================================

exports.autorizarUploadImagemCategoria = onCall(
  {
    secrets: segredosCloudinary,
    enforceAppCheck: false,
    maxInstances: 5,
  },
  async (request) => {
    const loja = request.data?.loja;

    await validarAdministrador(request, loja);

    if (loja !== "closet") {
      throw new HttpsError(
        "invalid-argument",
        "Imagens de categorias disponíveis apenas para a Closet.",
      );
    }

    const { cloudName, apiKey, apiSecret } = configurarCloudinary();

    const pastaDestino = pastaImagemAtual("categorias");
    const timestamp = Math.floor(Date.now() / 1000);
    const publicId = crypto.randomUUID();

    const parametrosUpload = {
      timestamp,
      folder: pastaDestino,
      public_id: publicId,
      overwrite: false,
    };

    const signature = cloudinary.utils.api_sign_request(
      parametrosUpload,
      apiSecret,
    );

    return {
      autorizado: true,
      cloudName,
      apiKey,
      timestamp,
      signature,
      folder: pastaDestino,
      publicId,
      overwrite: false,
    };
  },
);

// ==========================================
// SALVAR IMAGEM DE CATEGORIA
// ==========================================

exports.salvarImagemCategoria = onCall(
  {
    secrets: segredosCloudinary,
    enforceAppCheck: false,
    maxInstances: 5,
  },
  async (request) => {
    const { loja, categoriaId, imagem } = request.data || {};

    await validarAdministrador(request, loja);

    if (loja !== "closet") {
      throw new HttpsError(
        "invalid-argument",
        "Configuração disponível apenas para a Closet.",
      );
    }

    if (
      typeof categoriaId !== "string" ||
      !categoriaId.trim() ||
      categoriaId.includes("/")
    ) {
      throw new HttpsError("invalid-argument", "Categoria inválida.");
    }

    const id = categoriaId.trim();

    if (
      !imagem ||
      typeof imagem.url !== "string" ||
      typeof imagem.publicId !== "string" ||
      !imagemDoAmbienteAtual("categorias", imagem.publicId)
    ) {
      throw new HttpsError("invalid-argument", "Imagem inválida.");
    }

    const referenciaCategoria = db.collection("categorias").doc(id);
    const categoria = await referenciaCategoria.get();

    if (!categoria.exists || categoria.data().loja !== loja) {
      throw new HttpsError(
        "failed-precondition",
        "Categoria não encontrada nesta loja.",
      );
    }

    const { cloudName } = configurarCloudinary();

    let recurso;

    try {
      recurso = await cloudinary.api.resource(imagem.publicId, {
        resource_type: "image",
      });
    } catch (erro) {
      console.error("Erro ao verificar imagem da categoria:", erro);

      throw new HttpsError(
        "failed-precondition",
        "Não foi possível verificar a imagem no Cloudinary.",
      );
    }

    if (
      recurso.public_id !== imagem.publicId ||
      recurso.secure_url !== imagem.url ||
      !recurso.secure_url.startsWith(
        `https://res.cloudinary.com/${cloudName}/image/upload/`,
      )
    ) {
      throw new HttpsError("invalid-argument", "Imagem não autorizada.");
    }

    const TAMANHO_MAXIMO = 5 * 1024 * 1024;

    if (
      !Number.isFinite(recurso.bytes) ||
      recurso.bytes > TAMANHO_MAXIMO ||
      !["jpg", "png", "webp"].includes(recurso.format)
    ) {
      throw new HttpsError(
        "invalid-argument",
        "A imagem deve ser JPG, PNG ou WebP e ter no máximo 5 MB.",
      );
    }

    const referenciaAparencia = db.collection("aparenciaLojas").doc(loja);

    await db.runTransaction(async (transacao) => {
      const categoriaAtual = await transacao.get(referenciaCategoria);

      if (!categoriaAtual.exists || categoriaAtual.data().loja !== loja) {
        throw new HttpsError(
          "failed-precondition",
          "A categoria foi alterada ou removida.",
        );
      }

      transacao.set(
        referenciaAparencia,
        {
          imagensCategorias: {
            [id]: {
              url: imagem.url,
              publicId: imagem.publicId,
            },
          },
          categoriasAtualizadasPor: request.auth.uid,
          categoriasAtualizadasEm: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    });

    return { sucesso: true };
  },
);
// ==========================================
// SALVAR BANNER COM HISTÃ“RICO
// ==========================================

exports.salvarBannerLoja = onCall(
  {
    secrets: segredosCloudinary,
    enforceAppCheck: false,
    maxInstances: 5,
  },
  async (request) => {
    const { loja, tipo, cor, imagem } = request.data || {};

    await validarAdministrador(request, loja);

    if (!["imagem", "cor"].includes(tipo)) {
      throw new HttpsError("invalid-argument", "Tipo de banner invÃ¡lido.");
    }

    let novoBanner;

    if (tipo === "cor") {
      if (typeof cor !== "string" || !/^#[0-9a-fA-F]{6}$/.test(cor)) {
        throw new HttpsError("invalid-argument", "Cor invÃ¡lida.");
      }

      novoBanner = { tipo: "cor", cor: cor.toLowerCase() };
    } else {
      if (
        !imagem ||
        typeof imagem.url !== "string" ||
        typeof imagem.publicId !== "string" ||
        !imagemDoAmbienteAtual("banners", imagem.publicId)
      ) {
        throw new HttpsError("invalid-argument", "Imagem invÃ¡lida.");
      }

      const { cloudName } = configurarCloudinary();

      let recurso;

      try {
        recurso = await cloudinary.api.resource(imagem.publicId, {
          resource_type: "image",
        });
      } catch (erro) {
        console.error("Erro ao verificar banner:", erro);
        throw new HttpsError(
          "failed-precondition",
          "NÃ£o foi possÃ­vel verificar a imagem no Cloudinary.",
        );
      }

      if (
        recurso.public_id !== imagem.publicId ||
        recurso.secure_url !== imagem.url ||
        !recurso.secure_url.startsWith(
          `https://res.cloudinary.com/${cloudName}/image/upload/`,
        )
      ) {
        throw new HttpsError("invalid-argument", "Imagem nÃ£o autorizada.");
      }

      // Validar tamanho real da imagem no Cloudinary
      const TAMANHO_MAXIMO_BANNER = 5 * 1024 * 1024;

      if (
        !Number.isFinite(recurso.bytes) ||
        recurso.bytes > TAMANHO_MAXIMO_BANNER
      ) {
        throw new HttpsError(
          "invalid-argument",
          "A imagem deve ter no máximo 5 MB.",
        );
      }

      // Validar formato real da imagem
      const formatosPermitidos = ["jpg", "png", "webp"];

      if (!formatosPermitidos.includes(recurso.format)) {
        throw new HttpsError(
          "invalid-argument",
          "Formato de imagem não permitido.",
        );
      }

      novoBanner = {
        tipo: "imagem",
        imagem: {
          url: imagem.url,
          publicId: imagem.publicId,
        },
      };
    }

    const referenciaBanner = db.collection("aparenciaLojas").doc(loja);
    const referenciaHistorico = db.collection("historicoBanners").doc();

    await db.runTransaction(async (transacao) => {
      const documentoAtual = await transacao.get(referenciaBanner);

      const bannerAnterior = documentoAtual.exists
        ? documentoAtual.data()
        : null;

      transacao.set(referenciaHistorico, {
        loja,
        anterior: bannerAnterior
          ? {
              tipo: bannerAnterior.tipo ?? null,
              cor: bannerAnterior.cor ?? null,
              imagem: bannerAnterior.imagem ?? null,
            }
          : null,
        novo: novoBanner,
        administradorUid: request.auth.uid,
        dataHora: FieldValue.serverTimestamp(),
        acao: "alteracao",
      });

      transacao.set(
        referenciaBanner,
        {
          ...novoBanner,
          [tipo === "cor" ? "imagem" : "cor"]: FieldValue.delete(),
          atualizadoPor: request.auth.uid,
          atualizadoEm: FieldValue.serverTimestamp(),
        },
        { mergeFields: ["tipo", "imagem", "cor", "atualizadoPor", "atualizadoEm"] },
      );
    });

    return { sucesso: true };
  },
);

exports.removerImagemCategoria = onCall(
  {
    enforceAppCheck: false,
    maxInstances: 5,
  },
  async (request) => {
    const { loja, categoriaId, publicId } = request.data || {};

    await validarAdministrador(request, loja);

    if (loja !== "closet") {
      throw new HttpsError(
        "invalid-argument",
        "Esta operação está disponível apenas para a Closet.",
      );
    }

    if (
      typeof categoriaId !== "string" ||
      !categoriaId.trim() ||
      categoriaId.includes("/") ||
      typeof publicId !== "string" ||
      !imagemDoAmbienteAtual("categorias", publicId)
    ) {
      throw new HttpsError("invalid-argument", "Dados da imagem inválidos.");
    }

    const id = categoriaId.trim();
    const referenciaCategoria = db.collection("categorias").doc(id);
    const referenciaAparencia = db.collection("aparenciaLojas").doc(loja);

    await db.runTransaction(async (transacao) => {
      const categoria = await transacao.get(referenciaCategoria);
      const aparencia = await transacao.get(referenciaAparencia);

      if (!categoria.exists || categoria.data().loja !== loja) {
        throw new HttpsError(
          "failed-precondition",
          "Categoria não encontrada nesta loja.",
        );
      }

      const imagemAtual = aparencia.exists
        ? aparencia.data().imagensCategorias?.[id]
        : null;

      if (!imagemAtual) {
        throw new HttpsError(
          "not-found",
          "Esta categoria não possui imagem cadastrada.",
        );
      }

      if (imagemAtual.publicId !== publicId) {
        throw new HttpsError(
          "aborted",
          "A imagem foi alterada. Atualize a página.",
        );
      }

      transacao.update(
        referenciaAparencia,
        new FieldPath("imagensCategorias", id),
        FieldValue.delete(),
        "categoriasAtualizadasPor",
        request.auth.uid,
        "categoriasAtualizadasEm",
        FieldValue.serverTimestamp(),
      );
    });

    return { sucesso: true };
  },
);

exports.removerBannerLoja = onCall(
  {
    enforceAppCheck: false,
    maxInstances: 5,
  },
  async (request) => {
    const { loja, publicId } = request.data || {};

    await validarAdministrador(request, loja);

    if (
      typeof publicId !== "string" ||
      !imagemDoAmbienteAtual("banners", publicId)
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Identificador do banner inválido.",
      );
    }

    const referenciaAparencia = db.collection("aparenciaLojas").doc(loja);
    const referenciaHistorico = db.collection("historicoBanners").doc();

    await db.runTransaction(async (transacao) => {
      const documento = await transacao.get(referenciaAparencia);

      const atual = documento.exists ? documento.data() : null;

      if (atual?.tipo !== "imagem" || atual.imagem?.publicId !== publicId) {
        throw new HttpsError(
          "aborted",
          "O banner foi alterado ou não existe. Atualize a página.",
        );
      }

      const novoBanner = {
        tipo: "cor",
        cor: "#ffffff",
      };

      transacao.set(referenciaHistorico, {
        loja,
        anterior: {
          tipo: atual.tipo,
          cor: atual.cor || null,
          imagem: atual.imagem || null,
        },
        novo: novoBanner,
        administradorUid: request.auth.uid,
        dataHora: FieldValue.serverTimestamp(),
        acao: "remocao",
      });

      transacao.update(referenciaAparencia, {
        ...novoBanner,
        imagem: FieldValue.delete(),
        atualizadoPor: request.auth.uid,
        atualizadoEm: FieldValue.serverTimestamp(),
      });
    });

    return { sucesso: true };
  },
);

exports.excluirImagemProduto = onCall(
  {
    secrets: segredosCloudinary,
    enforceAppCheck: false,
    maxInstances: 5,
  },
  async (request) => {
    await validarAdministrador(request, request.data?.loja);

    throw new HttpsError(
      "failed-precondition",
      "ExclusÃ£o direta desativada. Utilize o processo seguro de exclusÃ£o.",
    );
  },
);

// ==========================================
// FUNÃ‡ÃƒO AUXILIAR:
// REGISTRAR EXCLUSÃƒO PENDENTE
// ==========================================

function registrarExclusaoPendente(transacao, { loja, produtoId, publicId }) {
  const referencia = db.collection("exclusoesImagensPendentes").doc();

  transacao.set(referencia, {
    loja,
    produtoId,
    publicId,
    status: "pendente",
    tentativas: 0,
    criadoEm: FieldValue.serverTimestamp(),
  });

  return referencia.id;
}

// ==========================================
// FUNÃ‡ÃƒO: ATUALIZAR PRODUTO E IMAGENS
// ==========================================

exports.atualizarImagensProduto = onCall(
  {
    secrets: segredosCloudinary,
    enforceAppCheck: false,
    maxInstances: 5,
  },
  async (request) => {
    const { loja, produtoId, imagens, dadosProduto, imagensOriginaisIds } =
      request.data || {};

    // --------------------------------------
    // 1. Validar administrador
    // --------------------------------------

    await validarAdministrador(request, loja);

    // --------------------------------------
    // 2. Validar dados do produto
    // --------------------------------------

    if (
      !dadosProduto ||
      typeof dadosProduto !== "object" ||
      Array.isArray(dadosProduto)
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Os dados do produto sÃ£o invÃ¡lidos.",
      );
    }

    const { nome, categoriaId, preco, status, descricao } = dadosProduto;
    const cores = validarCoresProduto(dadosProduto.cores);
    const tamanhos = validarTamanhosProduto(dadosProduto.tamanhos);

    const permitePersonalizacao = validarPersonalizacaoProduto(
      dadosProduto.permitePersonalizacao,
      loja,
    );

    if (
      typeof nome !== "string" ||
      !nome.trim() ||
      typeof categoriaId !== "string" ||
      !categoriaId.trim() ||
      categoriaId.includes("/") ||
      typeof preco !== "number" ||
      !Number.isFinite(preco) ||
      preco < 0 ||
      typeof status !== "string" ||
      !status.trim() ||
      typeof descricao !== "string"
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Preencha corretamente os dados do produto.",
      );
    }

    // --------------------------------------
    // 3. Validar identificador do produto
    // --------------------------------------

    if (
      typeof produtoId !== "string" ||
      !produtoId.trim() ||
      produtoId.includes("/")
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Identificador do produto invÃ¡lido.",
      );
    }

    // --------------------------------------
    // 4. Validar lista de imagens
    // --------------------------------------

    if (!Array.isArray(imagens) || imagens.length > 30) {
      throw new HttpsError("invalid-argument", "Lista de imagens invÃ¡lida.");
    }

    const ids = new Set();
    const imagensGerenciadas = [];

    for (const imagem of imagens) {
      if (
        !imagem ||
        typeof imagem.url !== "string" ||
        typeof imagem.publicId !== "string" ||
        (!imagemDoAmbienteAtual("produtos", imagem.publicId) &&
          !eReferenciaLegadaLocal(imagem.publicId)) ||
        !/^[a-zA-Z0-9/_-]+$/.test(imagem.publicId) ||
        ids.has(imagem.publicId)
      ) {
        throw new HttpsError(
          "invalid-argument",
          "Uma das imagens Ã© invÃ¡lida ou estÃ¡ duplicada.",
        );
      }

      ids.add(imagem.publicId);
      if (!eReferenciaLegadaLocal(imagem.publicId)) imagensGerenciadas.push(imagem);
    }

    // --------------------------------------
    // 5. Verificar imagens no Cloudinary
    // --------------------------------------

    const cloudName = obterAmbiente(process.env) !== "local" || imagensGerenciadas.length > 0
      ? configurarCloudinary().cloudName
      : null;

    for (const imagem of imagensGerenciadas) {
      let resultado;

      try {
        resultado = await cloudinary.api.resource(imagem.publicId, {
          resource_type: "image",
        });
      } catch (erro) {
        if (erro.http_code === 404) {
          throw new HttpsError(
            "invalid-argument",
            "Uma das imagens informadas nÃ£o existe no Cloudinary.",
          );
        }

        console.error("Erro ao consultar imagem no Cloudinary:", erro);

        throw new HttpsError(
          "internal",
          "NÃ£o foi possÃ­vel verificar as imagens no Cloudinary.",
        );
      }

      if (
        resultado.public_id !== imagem.publicId ||
        resultado.secure_url !== imagem.url
      ) {
        throw new HttpsError(
          "invalid-argument",
          "Os dados de uma imagem nÃ£o correspondem ao arquivo no Cloudinary.",
        );
      }

      if (
        !resultado.secure_url.startsWith(
          `https://res.cloudinary.com/${cloudName}/image/upload/`,
        )
      ) {
        throw new HttpsError(
          "invalid-argument",
          "Uma das imagens pertence a uma conta invÃ¡lida.",
        );
      }
    }

    // --------------------------------------
    // 6. Preparar referÃªncias Firestore
    // --------------------------------------

    const referenciaProduto = db.collection("produtos").doc(produtoId);

    const referenciaCategoria = db
      .collection("categorias")
      .doc(categoriaId.trim());

    // --------------------------------------
    // 7. Atualizar produto em transaÃ§Ã£o
    // --------------------------------------

    const resultado = await db.runTransaction(async (transacao) => {
      // 1. Ler produto e categoria
      const documento = await transacao.get(referenciaProduto);
      const documentoCategoria = await transacao.get(referenciaCategoria);

      if (!documentoCategoria.exists) {
        throw new HttpsError(
          "failed-precondition",
          "A categoria selecionada nÃ£o existe.",
        );
      }

      if (documentoCategoria.data().loja !== loja) {
        throw new HttpsError(
          "permission-denied",
          "A categoria nÃ£o pertence a esta loja.",
        );
      }

      if (!documento.exists) {
        throw new HttpsError("not-found", "Produto nÃ£o encontrado.");
      }

      const produto = documento.data();

      if (produto.loja !== loja) {
        throw new HttpsError(
          "permission-denied",
          "Produto nÃ£o pertence Ã  loja informada.",
        );
      }

      // 2. Conferir imagens anteriores
      const imagensAnteriores = Array.isArray(produto.imagens)
        ? produto.imagens
        : [];

      const idsAnteriores = imagensAnteriores
        .map((imagem) => imagem?.publicId)
        .filter((id) => typeof id === "string");

      if (
        !Array.isArray(imagensOriginaisIds) ||
        imagensOriginaisIds.length !== idsAnteriores.length ||
        imagensOriginaisIds.some((id, indice) => id !== idsAnteriores[indice])
      ) {
        throw new HttpsError(
          "aborted",
          "As imagens deste produto foram alteradas. Atualize a pÃ¡gina.",
        );
      }

      // 3. Identificar imagens removidas
      const imagensRemovidas = imagensAnteriores.filter(
        (imagem) => !ids.has(imagem.publicId),
      );

      // 4. Validar imagens antigas
      for (const imagem of imagensAnteriores) {
        const publicId = imagem?.publicId;

        if (
          typeof publicId !== "string" ||
          (!imagemDoAmbienteAtual("produtos", publicId) &&
            !eReferenciaLegadaLocal(publicId)) ||
          !/^[a-zA-Z0-9/_-]+$/.test(publicId)
        ) {
          throw new HttpsError(
            "failed-precondition",
            "O produto contÃ©m uma imagem com identificador invÃ¡lido.",
          );
        }
      }

      // 5. Consultar todos os controles antes das escritas
      // A refer?ncia legada pode permanecer apenas no produto em que j? existe,
      // com o mesmo ID e URL. Ela n?o participa do controle de arquivos.
      const imagensParaSalvar = imagens.map((imagem) => {
        if (!eReferenciaLegadaLocal(imagem.publicId)) return imagem;

        const original = imagensAnteriores.find(
          (anterior) => anterior.publicId === imagem.publicId && anterior.url === imagem.url,
        );
        if (!original) {
          throw new HttpsError(
            "invalid-argument",
            "Uma refer?ncia legada s? pode ser mantida no produto original, sem alterar a URL.",
          );
        }
        return original;
      });

      const idsParaConsultar = new Set([
        ...idsAnteriores.filter((publicId) => !eReferenciaLegadaLocal(publicId)),
        ...imagensGerenciadas.map((imagem) => imagem.publicId),
      ]);

      const controles = new Map();

      for (const publicId of idsParaConsultar) {
        const referencia = referenciaControleImagem(publicId);
        const documentoControle = await transacao.get(referencia);

        controles.set(publicId, {
          referencia,
          documento: documentoControle,
        });
      }

      // 6. Validar vÃ­nculos existentes
      for (const publicId of idsParaConsultar) {
        const controle = controles.get(publicId);

        if (!controle.documento.exists) {
          continue;
        }

        const dadosControle = controle.documento.data();

        if (
          dadosControle.publicId !== publicId ||
          dadosControle.produtoId !== produtoId ||
          dadosControle.loja !== loja ||
          dadosControle.status !== "ativa"
        ) {
          throw new HttpsError(
            "failed-precondition",
            "Uma imagem estÃ¡ vinculada a outro produto ou bloqueada.",
          );
        }
      }

      // 7. Registrar imagens mantidas e adicionadas
      for (const imagem of imagensGerenciadas) {
        const publicId = imagem.publicId;
        const controle = controles.get(publicId);

        if (!controle.documento.exists) {
          transacao.create(controle.referencia, {
            publicId,
            loja,
            produtoId,
            status: "ativa",
            criadoEm: FieldValue.serverTimestamp(),
          });
        }
      }

      // 8. Bloquear imagens removidas
      for (const imagem of imagensRemovidas) {
        const publicId = imagem.publicId;
        if (eReferenciaLegadaLocal(publicId)) continue;
        const controle = controles.get(publicId);

        if (controle.documento.exists) {
          transacao.update(controle.referencia, {
            status: "excluindo",
            atualizadoEm: FieldValue.serverTimestamp(),
          });
        } else {
          transacao.create(controle.referencia, {
            publicId,
            loja,
            produtoId,
            status: "excluindo",
            criadoEm: FieldValue.serverTimestamp(),
          });
        }

        registrarExclusaoPendente(transacao, {
          loja,
          produtoId,
          publicId,
        });
      }

      // 9. Atualizar produto
      transacao.update(referenciaProduto, {
        nome: nome.trim(),
        categoriaId: categoriaId.trim(),
        preco,
        status: status.trim(),
        descricao: descricao.trim(),
        imagens: imagensParaSalvar,
        cores,
        tamanhos,
        permitePersonalizacao,
        atualizadoEm: FieldValue.serverTimestamp(),
      });
      return {
        imagensRemovidas: imagensRemovidas.length,
      };
    });

    // --------------------------------------
    // 12. Retornar resultado
    // --------------------------------------

    return {
      sucesso: true,
      ...resultado,
    };
  },
);

exports.sincronizarCatalogoPublico =
  require("./catalogo-publico.js").sincronizarCatalogoPublico;

exports.sincronizarCategoriasPublicas =
  require("./categorias-publicas.js").sincronizarCategoriasPublicas;

// ==========================================
// FUNÃ‡ÃƒO: EXCLUIR PRODUTO COM SEGURANÃ‡A
// ==========================================

exports.excluirProdutoSeguro = onCall(
  {
    maxInstances: 5,
    enforceAppCheck: false,
  },
  async (request) => {
    const { loja, produtoId } = request.data || {};

    // 1. Validar administrador e acesso Ã  loja
    await validarAdministrador(request, loja);

    // 2. Validar identificador
    if (
      typeof produtoId !== "string" ||
      !produtoId.trim() ||
      produtoId.includes("/")
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Identificador do produto invÃ¡lido.",
      );
    }

    const referenciaProduto = db.collection("produtos").doc(produtoId);


    // 3. Excluir produto e reservar suas imagens em uma transaÃ§Ã£o
    const resultado = await db.runTransaction(async (transacao) => {
      const documento = await transacao.get(referenciaProduto);

      if (!documento.exists) {
        throw new HttpsError("not-found", "Produto nÃ£o encontrado.");
      }

      const produto = documento.data();

      if (produto.loja !== loja) {
        throw new HttpsError(
          "permission-denied",
          "O produto nÃ£o pertence Ã  loja informada.",
        );
      }

      const imagens = Array.isArray(produto.imagens) ? produto.imagens : [];

      // Validar identificadores e impedir imagens duplicadas
      const publicIds = new Set();

      for (const imagem of imagens) {
        const publicId = imagem?.publicId;

        if (
          typeof publicId !== "string" ||
          (!imagemDoAmbienteAtual("produtos", publicId) &&
            !eReferenciaLegadaLocal(publicId)) ||
          !/^[a-zA-Z0-9/_-]+$/.test(publicId) ||
          publicIds.has(publicId)
        ) {
          throw new HttpsError(
            "failed-precondition",
            "O produto possui imagens invÃ¡lidas ou duplicadas.",
          );
        }

        publicIds.add(publicId);
      }

      // Ler todos os controles antes de realizar escritas
      const controles = [];

      for (const publicId of publicIds) {
        if (eReferenciaLegadaLocal(publicId)) continue;
        const referencia = referenciaControleImagem(publicId);
        const documentoControle = await transacao.get(referencia);

        controles.push({
          publicId,
          referencia,
          documento: documentoControle,
        });
      }

      // Validar que nenhum controle pertence a outro produto
      // ou estÃ¡ reservado para exclusÃ£o
      for (const controle of controles) {
        if (!controle.documento.exists) {
          continue;
        }

        const dados = controle.documento.data();

        if (
          dados.publicId !== controle.publicId ||
          dados.produtoId !== produtoId ||
          dados.loja !== loja ||
          dados.status !== "ativa"
        ) {
          throw new HttpsError(
            "failed-precondition",
            "Uma imagem estÃ¡ vinculada a outro produto ou bloqueada.",
          );
        }
      }

      // Bloquear as imagens e registrar a limpeza pendente
      for (const controle of controles) {
        if (controle.documento.exists) {
          transacao.update(controle.referencia, {
            status: "excluindo",
            atualizadoEm: FieldValue.serverTimestamp(),
          });
        } else {
          transacao.create(controle.referencia, {
            publicId: controle.publicId,
            loja,
            produtoId,
            status: "excluindo",
            criadoEm: FieldValue.serverTimestamp(),
          });
        }

        registrarExclusaoPendente(transacao, {
          loja,
          produtoId,
          publicId: controle.publicId,
        });
      }

      // Excluir o documento do produto na mesma transaÃ§Ã£o
      transacao.delete(referenciaProduto);

      return {
        imagensPendentes: controles.length,
      };
    });

    return {
      sucesso: true,
      ...resultado,
    };
  },
);

// ==========================================
// FUNÃ‡ÃƒO: PROCESSAR EXCLUSÃ•ES PENDENTES
// ==========================================

exports.processarExclusaoImagemPendente = onDocumentCreated(
  {
    document: "exclusoesImagensPendentes/{exclusaoId}",
    region: "us-central1",
    secrets: segredosCloudinary,
    maxInstances: 5,
    retry: false,
  },
  async (event) => {
    const exclusaoId = event.params.exclusaoId;

    const referenciaExclusao = db
      .collection("exclusoesImagensPendentes")
      .doc(exclusaoId);

    const processamentoId = crypto.randomUUID();

    let dados;

    // ======================================
    // 1. VALIDAR E RESERVAR A EXCLUSÃƒO
    // ======================================

    const reservaConfirmada = await db.runTransaction(async (transacao) => {
      const documento = await transacao.get(referenciaExclusao);

      if (!documento.exists) {
        return false;
      }

      const exclusao = documento.data();

      if (exclusao.status !== "pendente") {
        return false;
      }

      const { loja, produtoId, publicId } = exclusao;

      const dadosValidos =
        typeof loja === "string" &&
        loja === "closet" &&
        typeof produtoId === "string" &&
        produtoId.trim().length > 0 &&
        !produtoId.includes("/") &&
        typeof publicId === "string" &&
        imagemDoAmbienteAtual("produtos", publicId) &&
        /^[a-zA-Z0-9/_-]+$/.test(publicId);

      if (!dadosValidos) {
        transacao.update(referenciaExclusao, {
          status: "invalida",
          motivo: "Dados da exclusÃ£o invÃ¡lidos.",
          finalizadoEm: FieldValue.serverTimestamp(),
        });

        return false;
      }

      dados = {
        loja,
        produtoId,
        publicId,
      };

      transacao.update(referenciaExclusao, {
        status: "processando",
        processamentoId,
        iniciadoEm: FieldValue.serverTimestamp(),
        ultimaTentativaEm: FieldValue.serverTimestamp(),
        tentativas: FieldValue.increment(1),
      });

      return true;
    });

    if (!reservaConfirmada) {
      console.log("ExclusÃ£o indisponÃ­vel ou jÃ¡ reservada:", exclusaoId);

      return;
    }
    // Bloquear exclusões reais enquanto não forem autorizadas.
    // Registros legados da Decor 3D exigem revisão manual e nunca são excluídos aqui.
    if (
      dados.loja !== "closet" ||
      obterAmbiente(process.env) !== "production" ||
      process.env.CLOUDINARY_DELETE_ENABLED !== "true"
    ) {
      await referenciaExclusao.update({
        status: "aguardando_revisao",
        motivo: "Exclusão automática desativada por segurança.",
        finalizadoEm: FieldValue.serverTimestamp(),
      });

      console.warn("Exclusão suspensa por segurança:", exclusaoId);
      return;
    }

    console.log("Exclusão reservada:", exclusaoId);

    // ======================================
    // 2. PROCESSAR COM TRATAMENTO DE ERROS
    // ======================================

    try {
      const { publicId } = dados;

      // ====================================
      // 3. VERIFICAR IMAGENS EM USO
      // ====================================

      // Consulta todos os produtos, inclusive registros históricos, para evitar exclusão de imagem em uso.
      // Se a consulta falhar, nÃ£o exclui a imagem.

      const produtos = await db.collection("produtos").get();

      const imagemEmUso = produtos.docs.some((documento) => {
        const imagens = documento.data().imagens;

        return (
          Array.isArray(imagens) &&
          imagens.some((imagem) => imagem?.publicId === publicId)
        );
      });

      if (imagemEmUso) {
        await db.runTransaction(async (transacao) => {
          const documento = await transacao.get(referenciaExclusao);

          if (
            documento.exists &&
            documento.data().status === "processando" &&
            documento.data().processamentoId === processamentoId
          ) {
            transacao.update(referenciaExclusao, {
              status: "bloqueada",
              motivo: "Imagem ainda vinculada a um produto.",
              finalizadoEm: FieldValue.serverTimestamp(),
            });
          }
        });

        console.warn("ExclusÃ£o bloqueada: imagem em uso.", exclusaoId);

        return;
      }

      // ====================================
      // 4. CONFERIR RESERVA E CONTROLE
      // ====================================

      const referenciaControle = referenciaControleImagem(dados.publicId);

      const exclusaoAutorizada = await db.runTransaction(async (transacao) => {
        const documentoExclusao = await transacao.get(referenciaExclusao);
        const documentoControle = await transacao.get(referenciaControle);

        if (
          !documentoExclusao.exists ||
          documentoExclusao.data().status !== "processando" ||
          documentoExclusao.data().processamentoId !== processamentoId
        ) {
          return false;
        }

        if (!documentoControle.exists) {
          return false;
        }

        const controle = documentoControle.data();

        return (
          controle.publicId === dados.publicId &&
          controle.loja === dados.loja &&
          controle.produtoId === dados.produtoId &&
          controle.status === "excluindo"
        );
      });

      if (!exclusaoAutorizada) {
        console.warn(
          "Exclusão bloqueada: reserva ou controle inconsistente.",
          exclusaoId,
        );

        return;
      }
      // ====================================
      // 5. EXCLUIR NO CLOUDINARY
      // ====================================

      configurarCloudinary();

      const resultado = await cloudinary.uploader.destroy(publicId, {
        resource_type: "image",
        invalidate: true,
      });

      if (!resultado || !["ok", "not found"].includes(resultado.result)) {
        throw new Error("Cloudinary nÃ£o confirmou a exclusÃ£o.");
      }

      // ====================================
      // 6. REGISTRAR SUCESSO
      // ====================================

      await db.runTransaction(async (transacao) => {
        const referenciaControle = referenciaControleImagem(dados.publicId);

        // Todas as leituras antes das escritas
        const documentoExclusao = await transacao.get(referenciaExclusao);
        const documentoControle = await transacao.get(referenciaControle);

        if (
          !documentoExclusao.exists ||
          documentoExclusao.data().status !== "processando" ||
          documentoExclusao.data().processamentoId !== processamentoId
        ) {
          throw new Error(
            "Reserva da exclusão não corresponde ao processamento.",
          );
        }

        if (
          !documentoControle.exists ||
          documentoControle.data().publicId !== dados.publicId ||
          documentoControle.data().loja !== dados.loja ||
          documentoControle.data().produtoId !== dados.produtoId ||
          documentoControle.data().status !== "excluindo"
        ) {
          throw new Error("Controle da imagem inconsistente.");
        }

        transacao.update(referenciaControle, {
          status: "excluida",
          atualizadoEm: FieldValue.serverTimestamp(),
        });

        transacao.update(referenciaExclusao, {
          status: "concluida",
          resultadoCloudinary: resultado.result,
          finalizadoEm: FieldValue.serverTimestamp(),
          motivo: FieldValue.delete(),
        });
      });

      console.log("ExclusÃ£o de imagem concluÃ­da:", exclusaoId);
    } catch (erro) {
      // ====================================
      // 7. REGISTRAR FALHAS
      // ====================================

      console.error("Erro ao processar exclusÃ£o:", exclusaoId, erro);

      try {
        await db.runTransaction(async (transacao) => {
          const documento = await transacao.get(referenciaExclusao);

          if (
            documento.exists &&
            documento.data().status === "processando" &&
            documento.data().processamentoId === processamentoId
          ) {
            transacao.update(referenciaExclusao, {
              status: "erro",
              motivo: "Falha no processamento. Requer revisÃ£o.",
              finalizadoEm: FieldValue.serverTimestamp(),
            });
          }
        });
      } catch (erroRegistro) {
        console.error("Erro ao registrar falha:", exclusaoId, erroRegistro);
      }
    }
  },
);

// ======================================
// CONSULTAR EXCLUSÕES PARA RECUPERAÇÃO
// ======================================

exports.consultarExclusoesImagensPendentes = onCall(
  {
    region: "us-central1",
    maxInstances: 2,
  },
  async (request) => {
    const loja = request.data?.loja;

    // Reutilizar a validação administrativa existente da Lolly
    await validarAdministrador(request, loja);

    const estados = ["aguardando_revisao", "processando", "erro"];

    const resultados = [];

    for (const status of estados) {
      const consulta = await db
        .collection("exclusoesImagensPendentes")
        .where("status", "==", status)
        .where("loja", "==", loja)
        .limit(50)
        .get();

      for (const documento of consulta.docs) {
        const dados = documento.data();

        resultados.push({
          id: documento.id,
          status: dados.status,
          loja: dados.loja,
          produtoId: dados.produtoId,
          publicId: dados.publicId,
          tentativas: dados.tentativas ?? 0,
        });
      }
    }

    return {
      total: resultados.length,
      exclusoes: resultados,
    };
  },
);

exports.consultarExclusaoImagem = onCall(
  {
    region: "us-central1",
    maxInstances: 2,
  },
  async (request) => {
    const loja = request.data?.loja;
    const exclusaoId = request.data?.exclusaoId;

    await validarAdministrador(request, loja);

    if (
      typeof exclusaoId !== "string" ||
      !exclusaoId.trim() ||
      exclusaoId.includes("/")
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Identificador da exclusão inválido.",
      );
    }

    const referenciaExclusao = db
      .collection("exclusoesImagensPendentes")
      .doc(exclusaoId);

    const documentoExclusao = await referenciaExclusao.get();

    if (!documentoExclusao.exists) {
      throw new HttpsError("not-found", "Exclusão não encontrada.");
    }

    const exclusao = documentoExclusao.data();

    if (exclusao.loja !== loja) {
      throw new HttpsError(
        "permission-denied",
        "Exclusão não pertence à loja informada.",
      );
    }

    const publicId = exclusao.publicId;

    if (
      typeof publicId !== "string" ||
      !imagemDoAmbienteAtual("produtos", publicId) ||
      !/^[a-zA-Z0-9/_-]+$/.test(publicId)
    ) {
      throw new HttpsError(
        "failed-precondition",
        "Identificador da imagem inconsistente.",
      );
    }

    const referenciaControle = referenciaControleImagem(publicId);

    const [documentoControle, produtos] = await Promise.all([
      referenciaControle.get(),
      db.collection("produtos").get(),
    ]);

    const controle = documentoControle.exists ? documentoControle.data() : null;

    const imagemEmUso = produtos.docs.some((documento) => {
      const imagens = documento.data().imagens;

      return (
        Array.isArray(imagens) &&
        imagens.some((imagem) => imagem?.publicId === publicId)
      );
    });

    const controleValido =
      controle !== null &&
      controle.publicId === publicId &&
      controle.loja === loja &&
      controle.produtoId === exclusao.produtoId &&
      controle.status === "excluindo";

    return {
      exclusaoId,
      loja,
      produtoId: exclusao.produtoId,
      publicId,
      statusExclusao: exclusao.status,
      statusControle: controle?.status ?? "inexistente",
      controleValido,
      imagemEmUso,
      requerRevisao: true,
      exclusaoExecutada: false,
    };
  },
);

// ==========================================
// VALIDAR TAMANHOS DO PRODUTO
// ==========================================

function validarTamanhosProduto(tamanhos) {
  if (tamanhos === undefined) return [];

  if (!Array.isArray(tamanhos) || tamanhos.length > 30) {
    throw new HttpsError(
      "invalid-argument",
      "A lista de tamanhos do produto Ã© invÃ¡lida.",
    );
  }

  const tamanhosUnicos = new Set();

  return tamanhos.map((tamanho) => {
    if (
      typeof tamanho !== "string" ||
      !tamanho.trim() ||
      tamanho.trim().length > 15
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Um dos tamanhos do produto Ã© invÃ¡lido.",
      );
    }

    const tamanhoNormalizado = tamanho.trim().toUpperCase();

    if (tamanhosUnicos.has(tamanhoNormalizado)) {
      throw new HttpsError(
        "invalid-argument",
        "O produto possui tamanhos duplicados.",
      );
    }

    tamanhosUnicos.add(tamanhoNormalizado);

    return tamanhoNormalizado;
  });
}

// ==========================================
// VALIDAR CORES DO PRODUTO
// ==========================================

// ==========================================
// VALIDAR PERSONALIZAÃ‡ÃƒO DO PRODUTO
// ==========================================

function validarPersonalizacaoProduto(valor, loja) {
  if (valor === undefined) {
    return false;
  }

  if (typeof valor !== "boolean") {
    throw new HttpsError(
      "invalid-argument",
      "A configuraÃ§Ã£o de personalizaÃ§Ã£o Ã© invÃ¡lida.",
    );
  }

  // A Closet não oferece personalização com nome.
  if (valor === true) {
    throw new HttpsError(
      "invalid-argument",
      "Personalização com nome não disponível na Closet.",
    );
  }

  return valor;
}

function validarCoresProduto(cores) {
  if (cores === undefined) return [];

  if (!Array.isArray(cores) || cores.length > 30) {
    throw new HttpsError(
      "invalid-argument",
      "A lista de cores do produto Ã© invÃ¡lida.",
    );
  }

  const codigos = new Set();

  return cores.map((cor) => {
    if (
      !cor ||
      typeof cor !== "object" ||
      Array.isArray(cor) ||
      typeof cor.codigo !== "string" ||
      !/^#[0-9a-fA-F]{6}$/.test(cor.codigo)
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Uma das cores do produto Ã© invÃ¡lida.",
      );
    }

    const codigo = cor.codigo.toLowerCase();

    if (codigos.has(codigo)) {
      throw new HttpsError(
        "invalid-argument",
        "O produto possui cores duplicadas.",
      );
    }

    codigos.add(codigo);

    return {
      nome: codigo,
      codigo,
    };
  });
}

// ==========================================
// FUNÃ‡ÃƒO: CADASTRAR PRODUTO COM SEGURANÃ‡A
// ==========================================

exports.cadastrarProdutoSeguro = onCall(
  {
    secrets: segredosCloudinary,
    enforceAppCheck: false,
    maxInstances: 5,
  },
  async (request) => {
    const dadosProduto = request.data?.dadosProduto;

    // 1. Validar os dados recebidos
    if (
      !dadosProduto ||
      typeof dadosProduto !== "object" ||
      Array.isArray(dadosProduto)
    ) {
      throw new HttpsError("invalid-argument", "Dados do produto invÃ¡lidos.");
    }

    const {
      loja,
      nome,
      categoriaId,
      preco,
      estoque,
      status,
      descricao,
      imagens,
    } = dadosProduto;

    const cores = validarCoresProduto(dadosProduto.cores);
    const tamanhos = validarTamanhosProduto(dadosProduto.tamanhos);
    const permitePersonalizacao = validarPersonalizacaoProduto(
      dadosProduto.permitePersonalizacao,
      loja,
    );

    // 2. Validar administrador e loja
    await validarAdministrador(request, loja);

    // 3. Validar campos do produto
    if (
      typeof nome !== "string" ||
      !nome.trim() ||
      typeof categoriaId !== "string" ||
      !categoriaId.trim() ||
      categoriaId.includes("/") ||
      typeof preco !== "number" ||
      !Number.isFinite(preco) ||
      preco < 0 ||
      !Number.isSafeInteger(estoque) ||
      estoque < 0 ||
      typeof status !== "string" ||
      !status.trim() ||
      typeof descricao !== "string" ||
      !Array.isArray(imagens) ||
      imagens.length > 30
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Preencha corretamente os dados do produto.",
      );
    }

    // 4. Validar identificadores das imagens
    const ids = new Set();

    for (const imagem of imagens) {
      if (
        !imagem ||
        typeof imagem.url !== "string" ||
        typeof imagem.publicId !== "string" ||
        !imagemDoAmbienteAtual("produtos", imagem.publicId) ||
        !/^[a-zA-Z0-9/_-]+$/.test(imagem.publicId) ||
        ids.has(imagem.publicId)
      ) {
        throw new HttpsError(
          "invalid-argument",
          "Uma das imagens Ã© invÃ¡lida ou estÃ¡ duplicada.",
        );
      }

      ids.add(imagem.publicId);
    }

    // 5. Conferir as imagens no Cloudinary
    const { cloudName } = configurarCloudinary();

    for (const imagem of imagens) {
      let resultado;

      try {
        resultado = await cloudinary.api.resource(imagem.publicId, {
          resource_type: "image",
        });
      } catch (erro) {
        if (erro.http_code === 404) {
          throw new HttpsError(
            "invalid-argument",
            "Uma das imagens nÃ£o existe no Cloudinary.",
          );
        }

        console.error("Erro ao consultar imagem no Cloudinary:", erro);

        throw new HttpsError(
          "internal",
          "NÃ£o foi possÃ­vel verificar as imagens.",
        );
      }

      if (
        resultado.public_id !== imagem.publicId ||
        resultado.secure_url !== imagem.url ||
        !resultado.secure_url.startsWith(
          `https://res.cloudinary.com/${cloudName}/image/upload/`,
        )
      ) {
        throw new HttpsError(
          "invalid-argument",
          "Uma das imagens nÃ£o corresponde ao arquivo autorizado.",
        );
      }
    }

    // 6. Preparar referÃªncias
    const referenciaProduto = db.collection("produtos").doc();

    const referenciaCategoria = db
      .collection("categorias")
      .doc(categoriaId.trim());

    // 7. Cadastrar produto, controlar imagens
    // e registrar estoque na mesma transaÃ§Ã£o
    await db.runTransaction(async (transacao) => {
      // Todas as leituras devem acontecer antes das escritas.
      const documentoCategoria = await transacao.get(referenciaCategoria);

      const controles = [];

      for (const imagem of imagens) {
        const referencia = referenciaControleImagem(imagem.publicId);

        const documento = await transacao.get(referencia);

        controles.push({
          referencia,
          documento,
          publicId: imagem.publicId,
        });
      }

      // Validar categoria
      if (!documentoCategoria.exists) {
        throw new HttpsError(
          "failed-precondition",
          "A categoria selecionada nÃ£o existe.",
        );
      }

      if (documentoCategoria.data().loja !== loja) {
        throw new HttpsError(
          "permission-denied",
          "A categoria nÃ£o pertence Ã  loja informada.",
        );
      }

      // Validar controles e impedir reutilizaÃ§Ã£o indevida
      for (const controle of controles) {
        verificarControleImagemDisponivel(
          controle.documento,
          controle.publicId,
        );

        if (controle.documento.exists) {
          throw new HttpsError(
            "failed-precondition",
            "Esta imagem jÃ¡ possui um registro de controle. Atualize a pÃ¡gina e tente novamente.",
          );
        }
      }

      // Registrar as imagens vinculadas ao produto
      for (const controle of controles) {
        transacao.create(controle.referencia, {
          publicId: controle.publicId,
          loja,
          produtoId: referenciaProduto.id,
          status: "ativa",
          criadoEm: FieldValue.serverTimestamp(),
        });
      }

      // Cadastrar produto
      transacao.set(referenciaProduto, {
        loja,
        nome: nome.trim(),
        categoriaId: categoriaId.trim(),
        preco,
        estoque,
        status: status.trim(),
        descricao: descricao.trim(),
        imagens,
        cores,
        tamanhos,
        permitePersonalizacao,
        criadoEm: FieldValue.serverTimestamp(),
      });

      // Registrar entrada inicial no estoque
      if (estoque > 0) {
        const referenciaMovimentacao = db
          .collection("movimentacoesEstoque")
          .doc();

        transacao.set(referenciaMovimentacao, {
          produtoId: referenciaProduto.id,
          produtoNome: nome.trim(),
          loja,
          tipo: "entrada",
          quantidade: estoque,
          estoqueAnterior: 0,
          estoqueNovo: estoque,
          criadoEm: FieldValue.serverTimestamp(),
        });
      }
    });

    return {
      sucesso: true,
      produtoId: referenciaProduto.id,
    };
  },
);

// ==========================================
// SALVAR PRODUTOS EM NOVIDADES
// ==========================================

exports.salvarNovidadesLoja = onCall(
  {
    enforceAppCheck: false,
    maxInstances: 5,
  },
  async (request) => {
    const { loja, produtosIds } = request.data || {};

    // Validar administrador e acesso Ã  loja
    await validarAdministrador(request, loja);

    // Validar a seleÃ§Ã£o
    if (
      !Array.isArray(produtosIds) ||
      produtosIds.length > 3 ||
      produtosIds.some(
        (id) => typeof id !== "string" || !id.trim() || id.includes("/"),
      ) ||
      new Set(produtosIds).size !== produtosIds.length
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Selecione atÃ© 3 produtos vÃ¡lidos, sem duplicaÃ§Ãµes.",
      );
    }

    // Confirmar que os produtos pertencem Ã  loja
    // e estÃ£o disponÃ­veis no catÃ¡logo pÃºblico.
    for (const produtoId of produtosIds) {
      const documento = await db
        .collection("catalogoPublico")
        .doc(produtoId)
        .get();

      if (!documento.exists || documento.data().loja !== loja) {
        throw new HttpsError(
          "failed-precondition",
          "Um dos produtos nÃ£o estÃ¡ publicado nesta loja.",
        );
      }
    }

    // Salvar sem sobrescrever o banner
    await db.collection("aparenciaLojas").doc(loja).set(
      {
        novidades: {
          produtosIds,
        },
        novidadesAtualizadasPor: request.auth.uid,
        novidadesAtualizadasEm: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    return { sucesso: true };
  },
);
