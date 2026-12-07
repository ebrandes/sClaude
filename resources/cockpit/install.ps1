# Instala/atualiza o comando `super-claude` no seu $PROFILE do PowerShell.
# Remove qualquer definição antiga (função ou alias) e grava a nova. Pode rodar quantas vezes quiser.
$dir = (Resolve-Path $PSScriptRoot).Path
$launcher = Join-Path $dir 'super-claude.ps1'
$begin = '# >>> super-claude >>>'; $end = '# <<< super-claude <<<'
if (-not (Test-Path $PROFILE)) { New-Item -ItemType File -Path $PROFILE -Force | Out-Null }
$text = Get-Content $PROFILE -Raw; if ($null -eq $text) { $text = '' }
Copy-Item $PROFILE "$PROFILE.bak" -Force

# 1) bloco gerenciado por este instalador
$text = [regex]::Replace($text, "(?s)\r?\n?$([regex]::Escape($begin)).*?$([regex]::Escape($end))\r?\n?", "`n")

# 2) função antiga `function super-claude { ... }` (conta as chaves, serve para várias linhas)
while ($true) {
  $m = [regex]::Match($text, '(?im)^[ \t]*function[ \t]+super-claude\b[^{]*\{')
  if (-not $m.Success) { break }
  $i = $m.Index + $m.Length; $depth = 1
  while ($i -lt $text.Length -and $depth -gt 0) {
    if ($text[$i] -eq '{') { $depth++ } elseif ($text[$i] -eq '}') { $depth-- }
    $i++
  }
  $text = $text.Remove($m.Index, $i - $m.Index)
}
# 3) alias antigo
$text = [regex]::Replace($text, '(?im)^[ \t]*(Set-Alias|New-Alias|sal)[ \t]+(-Name[ \t]+)?super-claude\b.*\r?\n?', '')

$new = @"
$begin
function super-claude { & '$launcher' @args }
$end
"@
Set-Content -Path $PROFILE -Value ($text.TrimEnd() + "`r`n`r`n" + $new + "`r`n") -Encoding UTF8
Write-Host "ok: super-claude instalado em $PROFILE (backup: $PROFILE.bak)"
Write-Host "Abra um terminal NOVO (ou rode: . `$PROFILE) e digite: super-claude"
