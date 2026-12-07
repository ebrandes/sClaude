#!/usr/bin/env bash
# wt-clean: apaga worktrees do super-claude que já foram mergeadas, sem perder nada.
# Só remove uma worktree se TODAS as condições valem:
#   1. não tem alteração nem arquivo novo sem commit
#   2. a ponta da branch já está no branch principal (merge normal) OU
#      o PR dessa branch foi mergeado com exatamente esse commit (squash/rebase, via gh)
# Qualquer dúvida: mantém e explica o motivo. Uso: wt-clean.sh [--quiet] [--only <caminho>]
quiet=0; only=""
while [ $# -gt 0 ]; do
  case "$1" in --quiet) quiet=1 ;; --only) shift; only="$1" ;; esac; shift
done
say() { [ "$quiet" = 1 ] || echo "$@"; }

git rev-parse --is-inside-work-tree >/dev/null 2>&1 || { say "wt-clean: fora de um repositório git."; exit 0; }
# caminhos no formato do git (C:/... no Windows, /... no Linux/Mac) para comparar iguais em qualquer sistema
common="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)"
[ -n "$common" ] || common="$(cd "$(git rev-parse --git-common-dir)" && pwd)"
main_wt="$(dirname "$common")"
git -C "$main_wt" fetch --quiet origin 2>/dev/null
base="$(git -C "$main_wt" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null)"
if [ -z "$base" ]; then
  for c in origin/main origin/master; do git -C "$main_wt" rev-parse --verify -q "$c" >/dev/null && base="$c" && break; done
fi
[ -n "$base" ] || { say "wt-clean: não achei o branch principal em origin; nada removido."; exit 0; }

removed=0; kept=0
cur=""; branch=""
handle() {
  local wt="$1" br="$2"
  [ -n "$wt" ] || return
  [ "$wt" = "$main_wt" ] && return
  case "$wt" in */.claude/worktrees/*|*/sc-*) ;; *) return ;; esac     # só as nossas
  if [ -n "$only" ] && [ "$(git -C "$only" rev-parse --show-toplevel 2>/dev/null)" != "$wt" ]; then return; fi
  if [ -z "$br" ]; then say "mantida  $wt  (sem branch)"; kept=$((kept+1)); return; fi
  # sessão ainda aberta? (pid gravado pelo launcher). Sem pid: só vale se o worktree está parado há 30+ min.
  local name pidf pid
  name="$(basename "$wt")"; pidf="$common/super-claude-live/$name.pid"
  if [ -f "$pidf" ]; then
    pid="$(cat "$pidf" 2>/dev/null)"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then say "mantida  $br  (sessão aberta)"; kept=$((kept+1)); return; fi
    rm -f "$pidf"
  else
    local gd; gd="$(git -C "$wt" rev-parse --absolute-git-dir 2>/dev/null)"
    if [ -z "$only" ] && [ -n "$gd" ] && [ -z "$(find "$gd" -maxdepth 0 -mmin +30 2>/dev/null)" ]; then
      say "mantida  $br  (recente, sem registro de sessão)"; kept=$((kept+1)); return
    fi
  fi
  # arquivos soltos em .claude/ (configs locais da sessão) não contam como trabalho; o resto conta
  local real
  real="$(git -C "$wt" status --porcelain --untracked-files=all 2>/dev/null | grep -v '^?? \.claude/')"
  if [ -n "$real" ]; then
    say "mantida  $br  (alterações sem commit: $(echo "$real" | head -1 | sed 's/^ *//') ...)"; kept=$((kept+1)); return
  fi
  local tip merged=0 moved
  tip="$(git -C "$main_wt" rev-parse "refs/heads/$br")"
  moved="$(git -C "$main_wt" reflog show "refs/heads/$br" 2>/dev/null | wc -l | tr -d ' ')"
  if git -C "$main_wt" merge-base --is-ancestor "$tip" "$base" 2>/dev/null; then
    # ponta já no principal: só vale se a branch teve trabalho (evita apagar worktree recém-criada de outra sessão)
    [ "$moved" -gt 1 ] && merged=1
  fi
  if [ "$merged" = 0 ] && command -v gh >/dev/null 2>&1; then
    gh pr list --head "$br" --state merged --json headRefOid --jq '.[].headRefOid' 2>/dev/null | grep -qx "$tip" && merged=1
  fi
  if [ "$merged" = 0 ] && [ "$moved" -le 1 ]; then
    merged=1   # sessão encerrada sem nenhum commit nem alteração: não há o que perder
  fi
  if [ "$merged" = 0 ]; then say "mantida  $br  (não mergeada em ${base#origin/})"; kept=$((kept+1)); return; fi
  if git -C "$main_wt" worktree remove --force "$wt" 2>/dev/null; then   # --force só por causa do .claude/ solto, já verificado acima
    git -C "$main_wt" branch -D "$br" >/dev/null 2>&1
    say "apagada  $br  (nada a perder)"; removed=$((removed+1))
  else
    say "mantida  $br  (git recusou remover)"; kept=$((kept+1))
  fi
}
while IFS= read -r line; do
  case "$line" in
    "worktree "*) cur="${line#worktree }"; branch="" ;;
    "branch refs/heads/"*) branch="${line#branch refs/heads/}" ;;
    "") handle "$cur" "$branch"; cur=""; branch="" ;;
  esac
done < <(git -C "$main_wt" worktree list --porcelain; echo)
git -C "$main_wt" worktree prune
say "wt-clean: $removed apagada(s), $kept mantida(s)."
