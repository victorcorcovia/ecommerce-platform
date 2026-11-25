$ErrorActionPreference = "Stop"

$raiz = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$sinal = Join-Path $raiz "backups\encerrar-emulador.sinal"
$trava = Join-Path $raiz "backups\sessao-emulador.lock"

if (-not (Test-Path -LiteralPath $trava)) {
    throw "Nenhuma sessao iniciada pelo controlador."
}

if (Test-Path $sinal) {
    throw "Ja existe uma solicitacao de encerramento."
}

New-Item -Path $sinal -ItemType File -ErrorAction Stop | Out-Null

Write-Host "Solicitacao de encerramento registrada."
