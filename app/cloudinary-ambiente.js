const { cloudName, raizesImagens, raizLegada, producao } = __LOLLY_CLOUDINARY__;

export function autorizacaoImagemValida(autorizacao, tipo) {
  return autorizacao?.autorizado === true &&
    /^[a-z0-9_-]+$/i.test(autorizacao.cloudName || "") &&
    (cloudName ? autorizacao.cloudName === cloudName : producao) &&
    autorizacao.folder === raizesImagens[0] + "/" + tipo &&
    typeof autorizacao.publicId === "string" &&
    /^[a-z0-9_-]+$/i.test(autorizacao.publicId);
}

export function urlImagemCloudinary(url, tipo, publicId) {
  if (typeof url !== "string" || !url) return "";
  if (producao && !publicId && !/^https?:\/\/res\.cloudinary\.com(?:[/:]|$)/i.test(url)) return url;

  const partes = /^https:\/\/res\.cloudinary\.com\/([a-z0-9_-]+)\/image\/upload\/(?:v\d+\/)?([a-z0-9/_-]+)\.([a-z0-9]+)$/i.exec(url);
  if (!partes || (cloudName ? partes[1] !== cloudName : !producao)) return "";

  const caminho = partes[2];
  if (publicId && caminho !== publicId) return "";
  const raizes = producao ? [...raizesImagens, raizLegada] : raizesImagens;
  if (!raizes.some((raiz) => caminho.startsWith(raiz + "/" + tipo + "/"))) return "";
  if (producao) return url;

  // IDs novos s?o ?nicos e n?o admitem overwrite. A URL de entrega usa o
  // placeholder v1 do Cloudinary para manter a CSP restrita a este prefixo.
  return "https://res.cloudinary.com/" + cloudName + "/image/upload/v1/" + caminho + "." + partes[3];
}
