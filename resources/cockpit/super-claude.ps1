# super-claude: Claude Code em modo bypass, painel cockpit à direita, worktree por sessão e duas contas com auto-troca.
# Uso: super-claude [args]   --here (sem worktree) · --setup (loga as 2 contas) · --trocar · --conta a|b · --contas · --sem-auto
$cockpit = $PSScriptRoot
if (-not (Get-Command claude -ErrorAction SilentlyContinue)) { Write-Error 'claude não encontrado no PATH'; return }
if (-not $env:CLAUDE_CODE_NO_FLICKER) { $env:CLAUDE_CODE_NO_FLICKER = '1' }   # tela cheia: o painel encaixa na direita
$env:COCKPIT_DIR = $cockpit

$scHome = if ($env:SUPER_CLAUDE_HOME) { $env:SUPER_CLAUDE_HOME } else { Join-Path $HOME '.super-claude' }
New-Item -ItemType Directory -Force -Path $scHome | Out-Null
$env:SUPER_CLAUDE_HOME = $scHome
function CfgDir($x) { if ($x -eq 'a') { Join-Path $HOME '.claude' } else { Join-Path $HOME ".claude-$x" } }
# contas compartilham as conversas (para continuar a mesma sessão na outra conta); junction não pede admin
function LinkProjects($x) {
  if ($x -eq 'a') { return }
  $a = Join-Path (CfgDir 'a') 'projects'; $b = Join-Path (CfgDir $x) 'projects'
  New-Item -ItemType Directory -Force -Path $a, (CfgDir $x) | Out-Null
  if (-not (Test-Path $b)) { try { New-Item -ItemType Junction -Path $b -Target $a | Out-Null } catch { } }
}
function LoggedIn($x) {
  $old = $env:CLAUDE_CONFIG_DIR; if ($x -eq 'a') { Remove-Item Env:CLAUDE_CONFIG_DIR -ErrorAction SilentlyContinue } else { $env:CLAUDE_CONFIG_DIR = CfgDir $x }
  & claude auth status *> $null; $ok = ($LASTEXITCODE -eq 0)
  if ($old) { $env:CLAUDE_CONFIG_DIR = $old } else { Remove-Item Env:CLAUDE_CONFIG_DIR -ErrorAction SilentlyContinue }
  return $ok
}

$acctFile = Join-Path $scHome 'account'
$acct = if (Test-Path $acctFile) { (Get-Content $acctFile -Raw).Trim() } else { 'a' }
if (-not $acct) { $acct = 'a' }
$useWt = $true; $auto = '1'; $rest = @()
for ($i = 0; $i -lt $args.Count; $i++) {
  $a = $args[$i]
  if ($a -eq '--here') { $useWt = $false }
  elseif ($a -eq '--sem-auto') { $auto = '0' }
  elseif ($a -eq '--conta') { $i++; $acct = if ($i -lt $args.Count) { $args[$i] } else { 'a' } }
  elseif ($a -eq '--trocar') { $acct = if ($acct -eq 'a') { 'b' } else { 'a' } }
  elseif ($a -eq '--contas') { foreach ($x in 'a', 'b') { Write-Host ("conta ${x}: " + $(if (LoggedIn $x) { 'logada' } else { 'NÃO logada' })) }; Write-Host "ativa: $acct"; return }
  elseif ($a -eq '--setup') {
    foreach ($x in 'a', 'b') {
      LinkProjects $x
      if (LoggedIn $x) { Write-Host "conta ${x}: já logada" } else {
        Write-Host "== Entre na conta $x (abre o navegador) =="
        if ($x -eq 'a') { Remove-Item Env:CLAUDE_CONFIG_DIR -ErrorAction SilentlyContinue } else { $env:CLAUDE_CONFIG_DIR = CfgDir $x }
        & claude auth login
      }
    }
    Remove-Item Env:CLAUDE_CONFIG_DIR -ErrorAction SilentlyContinue
    Write-Host 'Pronto. Agora é só: super-claude (troca sozinha quando o limite chegar)'; return
  }
  elseif ($a -match '^(-w|--worktree(=.*)?|-r|--resume|-c|--continue)$') { $useWt = $false; $rest += $a }
  else { $rest += $a }
}
if ($env:SUPER_CLAUDE_NO_WORKTREE) { $useWt = $false }
if ((git rev-parse --is-inside-work-tree 2>$null) -ne 'true') { $useWt = $false }

$wtArgs = @(); $name = ''; $root = ''; $live = ''
if ($useWt) {
  & (Join-Path $cockpit 'wt-clean.ps1') -Quiet
  $name = 'sc-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
  $root = (git rev-parse --show-toplevel)
  $wtArgs = @('--worktree', $name)
  $commonDir = (Resolve-Path (git rev-parse --git-common-dir)).Path
  $live = Join-Path $commonDir 'super-claude-live'
  New-Item -ItemType Directory -Force -Path $live | Out-Null
  Set-Content -Path (Join-Path $live "$name.pid") -Value $PID
  Write-Host "super-claude: worktree $name (apagada sozinha depois de mergeada)"
}

$switchFile = Join-Path $scHome 'switch'
$job = $null
# try/finally: roda a limpeza também quando você sai com Ctrl+C
try {
  while ($true) {
    Set-Content -Path $acctFile -Value $acct
    if ($acct -ne 'a') {
      LinkProjects $acct
      $env:CLAUDE_CONFIG_DIR = CfgDir $acct
      if (-not (LoggedIn $acct)) { Write-Host "super-claude: conta $acct sem login: rode super-claude --setup" }
    } else { Remove-Item Env:CLAUDE_CONFIG_DIR -ErrorAction SilentlyContinue }
    $env:SUPER_CLAUDE_ACCOUNT = $acct; $env:SUPER_CLAUDE_AUTO = $auto
    Write-Host "super-claude: conta $acct"
    Remove-Item $switchFile -Force -ErrorAction SilentlyContinue

    # vigia: quando o painel pede a troca (limite cheio), fecha o claude desta sessão
    $job = Start-Job -ArgumentList $switchFile, $cockpit -ScriptBlock {
      param($sw, $cp)
      while (-not (Test-Path $sw)) { Start-Sleep -Seconds 2 }
      Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*--plugin-dir*' -and $_.CommandLine -like "*$cp*" -and $_.Name -notmatch 'powershell|pwsh' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    }
    & claude --plugin-dir $cockpit --dangerously-skip-permissions @wtArgs @rest
    Stop-Job $job -ErrorAction SilentlyContinue; Remove-Job $job -Force -ErrorAction SilentlyContinue; $job = $null

    if (-not (Test-Path $switchFile)) { break }
    $lines = @(Get-Content $switchFile); Remove-Item $switchFile -Force -ErrorAction SilentlyContinue
    $sid = $lines[0]; $cwd = if ($lines.Count -gt 1) { $lines[1] } else { '' }
    $acct = if ($acct -eq 'a') { 'b' } else { 'a' }
    Write-Host ''; Write-Host "super-claude: limite da conta anterior cheio → continuando a conversa na conta $acct"
    if ($cwd -and (Test-Path $cwd)) { Set-Location $cwd }
    $wtArgs = @(); $rest = @('--resume', $sid)
  }
} finally {
  if ($job) { Stop-Job $job -ErrorAction SilentlyContinue; Remove-Job $job -Force -ErrorAction SilentlyContinue }
  if ($useWt) {
    Remove-Item (Join-Path $live "$name.pid") -Force -ErrorAction SilentlyContinue
    $path = Join-Path (Join-Path $root '.claude') (Join-Path 'worktrees' $name)
    if (Test-Path $path) { & (Join-Path $cockpit 'wt-clean.ps1') -Only $path }
    Write-Host ("Para limpar depois do merge: & '" + (Join-Path $cockpit 'wt-clean.ps1') + "'")
  }
}
