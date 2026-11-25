const PROJETO_LOCAL = "demo-lolly-closet";

const RAIZ_CLOUDINARY = "lojas-lolly/closet";
const RAIZ_CLOUDINARY_LEGADA = "Lojas-Lolly/Closet";
const SUFIXOS_AMBIENTE = Object.freeze({
  local: "desenvolvimento",
  staging: "homologacao",
  production: "producao",
});
const TIPOS_IMAGEM = ["produtos", "banners", "categorias"];

function obterCloudName(env, ambiente) {
  if (!Object.hasOwn(SUFIXOS_AMBIENTE, ambiente)) return null;
  const nome = ambiente === "production"
    ? env.CLOUDINARY_CLOUD_NAME
    : env.CLOUDINARY_TEST_CLOUD_NAME || env.CLOUDINARY_CLOUD_NAME;
  return /^[a-z0-9_-]+$/i.test(nome || "") ? nome : null;
}

function obterRaizImagens(ambiente) {
  return Object.hasOwn(SUFIXOS_AMBIENTE, ambiente)
    ? RAIZ_CLOUDINARY + "/" + SUFIXOS_AMBIENTE[ambiente]
    : null;
}

function obterRaizesImagens(ambiente) {
  const raiz = obterRaizImagens(ambiente);
  return raiz ? [raiz, RAIZ_CLOUDINARY_LEGADA + "/" + SUFIXOS_AMBIENTE[ambiente]] : [];
}

function obterPastaImagem(ambiente, tipo) {
  const raiz = obterRaizImagens(ambiente);
  return raiz && TIPOS_IMAGEM.includes(tipo) ? raiz + "/" + tipo : null;
}

function imagemDoAmbiente(ambiente, tipo, publicId) {
  const pasta = obterPastaImagem(ambiente, tipo);
  if (!pasta || typeof publicId !== "string") return false;
  // IDs hist?ricos da Etapa 01 mant?m a caixa e o ambiente em que foram criados.
  const prefixos = obterRaizesImagens(ambiente).map((raiz) => raiz + "/" + tipo + "/");
  if (ambiente === "production") prefixos.push(RAIZ_CLOUDINARY_LEGADA + "/" + tipo + "/");
  return prefixos.some((prefixo) => publicId.startsWith(prefixo) &&
    /^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i.test(publicId.slice(prefixo.length)));
}

function obterAmbiente(env) {
  let projetoFirebase;
  if (env.FIREBASE_CONFIG?.trimStart().startsWith("{")) {
    try {
      projetoFirebase = JSON.parse(env.FIREBASE_CONFIG).projectId;
    } catch {
      return null;
    }
  }

  const projetos = [env.GCLOUD_PROJECT, env.GOOGLE_CLOUD_PROJECT, projetoFirebase].filter(Boolean);
  const projeto = projetos[0];
  if (projetos.some((id) => id !== projeto)) return null;
  if (env.FUNCTIONS_EMULATOR === "true") {
    const loopback = /^(127\.0\.0\.1|localhost):\d+$/;
    if (
      projeto !== PROJETO_LOCAL ||
      !loopback.test(env.FIRESTORE_EMULATOR_HOST || "") ||
      !loopback.test(env.FIREBASE_AUTH_EMULATOR_HOST || "")
    ) return null;
    return "local";
  }
  if (env.FIRESTORE_EMULATOR_HOST || env.FIREBASE_AUTH_EMULATOR_HOST) return null;
  if (projeto === "lolly-homologacao") return "staging";
  if (projeto === "lojas-lolly") return "production";
  return null;
}

module.exports = {
  PROJETO_LOCAL, RAIZ_CLOUDINARY_LEGADA, obterCloudName, obterRaizesImagens,
  obterPastaImagem, imagemDoAmbiente, obterAmbiente,
};
