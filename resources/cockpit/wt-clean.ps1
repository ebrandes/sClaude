# wt-clean (PowerShell): apaga worktrees do super-claude já mergeadas, sem perder nada.
# Só remove se: sem alterações sem commit E (ponta da branch já no principal OU PR mergeado com esse commit, via gh).
param([switch]$Quiet, [string]$Only = '')
function Say($m) { if (-not $Quiet) { Write-Host $m } }
$inside = git rev-parse --is-inside-work-tree 2>$null
if ($inside -ne 'true') { Say 'wt-clean: fora de um repositório git.'; return }
$common = (Resolve-Path (git rev-parse --git-common-dir)).Path -replace '\\', '/'
$main = (Split-Path $common -Parent) -replace '\\', '/'
git -C $main fetch --quiet origin 2>$null | Out-Null
$base = git -C $main symbolic-ref --short refs/remotes/origin/HEAD 2>$null
if (-not $base) { foreach ($c in 'origin/main', 'origin/master') { git -C $main rev-parse --verify -q $c 2>$null | Out-Null; if ($LASTEXITCODE -eq 0) { $base = $c; break } } }
if (-not $base) { Say 'wt-clean: não achei o branch principal em origin; nada removido.'; return }
$onlyN = if ($Only) { ((Resolve-Path $Only).Path) -replace '\\', '/' } else { '' }
$removed = 0; $kept = 0
$wt = $null; $br = $null
$lines = @(git -C $main worktree list --porcelain) + ''
foreach ($line in $lines) {
  if ($line -like 'worktree *') { $wt = ($line.Substring(9)) -replace '\\', '/'; $br = $null; continue }
  if ($line -like 'branch refs/heads/*') { $br = $line.Substring(18); continue }
  if ($line -ne '') { continue }
  if (-not $wt -or $wt -eq $main) { $wt = $null; continue }
  if ($wt -notlike '*/.claude/worktrees/*' -and $wt -notlike '*/sc-*') { $wt = $null; continue }
  if ($onlyN -and $onlyN -ne $wt) { $wt = $null; continue }
  if (-not $br) { Say "mantida  $wt  (sem branch)"; $kept++; $wt = $null; continue }
  # sessão ainda aberta? (pid gravado pelo launcher). Sem pid: só vale se o worktree está parado há 30+ min.
  $leaf = Split-Path $wt -Leaf
  $pidf = Join-Path (Join-Path $common 'super-claude-live') "$leaf.pid"
  if (Test-Path $pidf) {
    $livePid = [int]((Get-Content $pidf -Raw).Trim())
    if (Get-Process -Id $livePid -ErrorAction SilentlyContinue) { Say "mantida  $br  (sessão aberta)"; $kept++; $wt = $null; continue }
    Remove-Item $pidf -Force -ErrorAction SilentlyContinue
  } else {
    $gd = git -C $wt rev-parse --absolute-git-dir 2>$null
    if (-not $Only -and $gd -and ((Get-Item $gd).LastWriteTime -gt (Get-Date).AddMinutes(-30))) { Say "mantida  $br  (recente, sem registro de sessão)"; $kept++; $wt = $null; continue }
  }
  # arquivos soltos em .claude/ (configs locais da sessão) não contam como trabalho; o resto conta
  $real = @(git -C $wt status --porcelain --untracked-files=all) | Where-Object { $_ -and $_ -notmatch '^\?\? \.claude/' }
  if ($real.Count -gt 0) { Say "mantida  $br  (alterações sem commit: $($real[0].Trim()) ...)"; $kept++; $wt = $null; continue }
  $tip = git -C $main rev-parse "refs/heads/$br"
  $moved = @(git -C $main reflog show "refs/heads/$br").Count
  $merged = $false
  git -C $main merge-base --is-ancestor $tip $base 2>$null
  if ($LASTEXITCODE -eq 0 -and $moved -gt 1) { $merged = $true }
  if (-not $merged -and (Get-Command gh -ErrorAction SilentlyContinue)) {
    $heads = @(gh pr list --head $br --state merged --json headRefOid --jq '.[].headRefOid' 2>$null)
    if ($heads -contains $tip) { $merged = $true }
  }
  if (-not $merged -and $moved -le 1) { $merged = $true }   # sessão encerrada sem commit nem alteração: nada a perder
  if (-not $merged) { Say "mantida  $br  (não mergeada em $($base -replace '^origin/',''))"; $kept++; $wt = $null; continue }
  git -C $main worktree remove --force $wt 2>$null
  if ($LASTEXITCODE -eq 0) { git -C $main branch -D $br 2>&1 | Out-Null; Say "apagada  $br  (nada a perder)"; $removed++ }
  else { Say "mantida  $br  (git recusou remover)"; $kept++ }
  $wt = $null
}
git -C $main worktree prune
Say "wt-clean: $removed apagada(s), $kept mantida(s)."
