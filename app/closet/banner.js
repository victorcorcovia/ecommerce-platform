import { urlImagemCloudinary } from "../cloudinary-ambiente.js";
import { db } from "./firebase-config.js";
import { doc, getDoc } from "firebase/firestore";

async function carregarBanner() {
  const banner = document.getElementById("banner-principal");

  if (!banner) return;

  try {
    const referencia = doc(db, "aparenciaLojas", "closet");
    const resultado = await getDoc(referencia);

    if (!resultado.exists()) return;

    const configuracao = resultado.data();

    if (configuracao.tipo === "cor") {
      banner.style.backgroundImage = "none";
      banner.style.backgroundColor = configuracao.cor;
    }

    const urlImagem = urlImagemCloudinary(configuracao.imagem?.url, "banners");
    if (configuracao.tipo === "imagem" && urlImagem) {
      banner.style.backgroundImage =
        `url("${urlImagem}")`;

      banner.style.backgroundPosition = "center";
      banner.style.backgroundSize = "cover";
      banner.style.backgroundRepeat = "no-repeat";
    }
  } catch (erro) {
    console.error("Erro ao carregar banner:", erro);
  }
}

carregarBanner();