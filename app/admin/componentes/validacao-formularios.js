import { inicializarNotificacoes, notificar } from "./notificacoes.js";

inicializarNotificacoes();

let primeiroInvalido;

document.addEventListener("invalid", (event) => {
  const campo = event.target;
  if (!campo.form) return;

  event.preventDefault();
  campo.setAttribute("aria-invalid", "true");
  if (primeiroInvalido) return;
  primeiroInvalido = campo;

  queueMicrotask(() => {
    primeiroInvalido = undefined;
    campo.focus();
    if (!campo.matches(":focus")) {
      campo.form?.querySelector('button[type="submit"]')?.focus();
    }
    const rotulo = campo.labels?.[0]?.textContent.trim().replace(/\s+/g, " ");
    const mensagem = campo.validationMessage || "Confira o valor informado.";
    notificar("aviso", rotulo ? rotulo + ": " + mensagem : mensagem);
  });
}, true);

function atualizarValidade({ target: campo }) {
  if (campo.validity?.valid) campo.removeAttribute("aria-invalid");
}

document.addEventListener("input", atualizarValidade);
document.addEventListener("change", atualizarValidade);
document.addEventListener("reset", ({ target: formulario }) => {
  for (const campo of formulario.querySelectorAll('[aria-invalid="true"]')) {
    campo.removeAttribute("aria-invalid");
  }
});
