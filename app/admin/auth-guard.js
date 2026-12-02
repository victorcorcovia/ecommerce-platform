import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { doc, onSnapshot } from "firebase/firestore";
import { temPermissaoAdministrativa } from "./permissoes-admin.js";

export function protegerPaginaAdmin(carregarPagina) {
  const painel = document.querySelector(".admin-container");
  const mensagem = document.getElementById("estadoAcessoAdmin");
  const tentar = document.getElementById("tentarAcessoAdmin");
  let pararPermissoes;
  let carregamento;
  let prazo;
  let geracao = 0;
  let usuarioDaPagina;
  let encerrado = false;

  function bloquear(texto, podeTentar = false) {
    painel.hidden = true;
    painel.inert = true;
    mensagem.textContent = texto;
    tentar.hidden = !podeTentar;
  }

  function informarFalha() {
    clearTimeout(prazo);
    bloquear("Não foi possível confirmar o acesso. Verifique a conexão e tente novamente.", true);
  }

  function voltarAoLogin(acessoNegado = false) {
    clearTimeout(prazo);
    bloquear("Voltando ao login…");
    encerrado = true;
    pararPermissoes?.();
    window.location.replace(acessoNegado ? "./index.html?acesso=negado" : "./index.html");
  }

  function aguardarServidor() {
    bloquear("Verificando acesso…");
    clearTimeout(prazo);
    prazo = setTimeout(informarFalha, 8000);
  }

  function verificar(usuario) {
    if (encerrado) return;
    const atual = ++geracao;
    pararPermissoes?.();
    aguardarServidor();
    if (usuario && usuarioDaPagina && usuario.uid !== usuarioDaPagina) {
      encerrado = true;
      clearTimeout(prazo);
      window.location.reload();
      return;
    }

    if (!usuario) {
      voltarAoLogin();
      return;
    }

    pararPermissoes = onSnapshot(
      doc(db, "usuarios", usuario.uid),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (encerrado || atual !== geracao || auth.currentUser !== usuario) return;
        if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
          if (!painel.hidden) aguardarServidor();
          return;
        }
        if (!temPermissaoAdministrativa(snapshot)) {
          voltarAoLogin(true);
          return;
        }

        clearTimeout(prazo);
        const usuarioEmail = document.getElementById("usuarioEmail");
        if (usuarioEmail) usuarioEmail.textContent = usuario.email;
        usuarioDaPagina = usuario.uid;
        painel.inert = false;
        painel.hidden = false;
        carregamento ??= Promise.resolve().then(carregarPagina).catch(() => {
          if (encerrado) return;
          pararPermissoes?.();
          ++geracao;
          informarFalha();
        });
      },
      () => {
        if (atual === geracao && !encerrado) informarFalha();
      },
    );
  }

  aguardarServidor();
  onAuthStateChanged(auth, verificar, informarFalha);
  tentar.addEventListener("click", () => window.location.reload());

  document.getElementById("btnSair")?.addEventListener("click", async () => {
    clearTimeout(prazo);
    bloquear("Encerrando sessão…");
    encerrado = true;
    pararPermissoes?.();
    try {
      await signOut(auth);
    } catch (erro) {
      console.error("Falha ao encerrar a sessão administrativa:", erro);
    } finally {
      window.location.replace("./index.html");
    }
  });
}
