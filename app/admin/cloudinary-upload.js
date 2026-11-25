
import { functions } from "./firebase-config.js";
import { httpsCallable } from "firebase/functions";
import { autorizacaoImagemValida, urlImagemCloudinary } from "../cloudinary-ambiente.js";

// Solicita autorização ao Firebase e envia uma imagem ao Cloudinary.
export async function enviarImagemProduto(arquivo, loja) {
  if (!(arquivo instanceof File) || !arquivo.type.startsWith("image/")) {
    throw new Error("Selecione um arquivo de imagem válido.");
  }

  if (loja !== "closet") {
    throw new Error("Loja inválida.");
  }

  // A assinatura é gerada no servidor, nunca no navegador.
  const autorizarUpload = httpsCallable(
    functions,
    "autorizarUploadProduto"
  );

  const resposta = await autorizarUpload({ loja });
  const autorizacao = resposta.data;

  return enviarImagemAssinada(arquivo, autorizacao, "produtos");
}

export async function enviarImagemAssinada(arquivo, autorizacao, tipo) {
  if (!autorizacaoImagemValida(autorizacao, tipo)) {
    throw new Error("Upload n?o autorizado para este ambiente.");
  }

  const formulario = new FormData();

  formulario.append("file", arquivo);
  formulario.append("api_key", autorizacao.apiKey);
  formulario.append("timestamp", String(autorizacao.timestamp));
  formulario.append("signature", autorizacao.signature);
  formulario.append("folder", autorizacao.folder);
  formulario.append("public_id", autorizacao.publicId);
  formulario.append("overwrite", "false");

  const respostaUpload = await fetch(
    `https://api.cloudinary.com/v1_1/${autorizacao.cloudName}/image/upload`,
    {
      method: "POST",
      body: formulario,
    }
  );

  const resultado = await respostaUpload.json();

  if (!respostaUpload.ok) {
    throw new Error(
      resultado.error?.message || "Erro ao enviar imagem ao Cloudinary."
    );
  }

  const idEsperado = autorizacao.folder + "/" + autorizacao.publicId;
  // O modo din?mico trata a pasta da biblioteca sem distinguir mai?sculas;
  // a compara??o do public_id e da URL continua exata.
  const pastaArmazenada = typeof resultado.asset_folder === "string"
    ? resultado.asset_folder.toLowerCase()
    : resultado.folder;
  if (pastaArmazenada != null && pastaArmazenada !== autorizacao.folder) {
    throw new Error("Cloudinary retornou uma pasta diferente do destino assinado.");
  }
  if (resultado.public_id !== idEsperado || !urlImagemCloudinary(resultado.secure_url, tipo, idEsperado)) {
    throw new Error("Cloudinary retornou um identificador ou URL fora do destino autorizado.");
  }

  return {
    url: resultado.secure_url,
    publicId: resultado.public_id,
  };
}
