export function temPermissaoAdministrativa(snapshot) {
  const dados = snapshot.data();
  return dados?.ativo === true
    && dados.funcao === "administrador"
    && dados.lojas?.closet === true;
}
