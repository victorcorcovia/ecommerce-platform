const PROJETO_LOCAL = "demo-lolly-closet";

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

module.exports = { PROJETO_LOCAL, obterAmbiente };
