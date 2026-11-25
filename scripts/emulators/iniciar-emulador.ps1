$ErrorActionPreference = "Stop"

$controlador = Join-Path $PSScriptRoot "controlar-emulador.cjs"
node $controlador
exit $LASTEXITCODE
