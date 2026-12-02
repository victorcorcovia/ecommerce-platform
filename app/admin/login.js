import { notificar } from "./componentes/notificacoes.js";
// ==========================================
// LOGIN - PAINEL ADMINISTRATIVO
// ==========================================

import { auth } from "./firebase-config.js";

import { signInWithEmailAndPassword } from "firebase/auth";


// ==========================================
// ELEMENTOS
// ==========================================

const formLogin = document.getElementById("formLogin");
const emailLogin = document.getElementById("emailLogin");
const senhaLogin = document.getElementById("senhaLogin");
const mensagemLogin = document.getElementById("mensagemLogin");

// ==========================================
// USUÁRIO JÁ ESTÁ LOGADO?
// ==========================================

const acessoNegado = new URLSearchParams(window.location.search).get("acesso") === "negado";
const abrirPainel = () => window.location.replace("./dashboard.html");
if (acessoNegado) {
  mensagemLogin.textContent = "Esta conta não tem acesso administrativo à Closet.";
} else {
  auth.authStateReady().then(() => {
    if (auth.currentUser) abrirPainel();
  });
}

// ==========================================
// REALIZAR LOGIN
// ==========================================

if (formLogin) {
  formLogin.addEventListener("submit", async (event) => {
    event.preventDefault();

    const email = emailLogin.value.trim();
    const senha = senhaLogin.value;

    mensagemLogin.textContent = "Entrando...";

    try {

      await signInWithEmailAndPassword(
        auth,
        email,
        senha
      );
      abrirPainel();
    } catch (erro) {

      console.error("Erro no login:", erro);

      mensagemLogin.textContent = "";
      notificar("erro", "E-mail ou senha incorretos.");
    }
  });
}