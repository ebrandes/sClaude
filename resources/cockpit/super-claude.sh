#!/usr/bin/env bash
# super-claude: Claude Code em modo bypass, painel cockpit à direita, worktree por sessão e duas contas com auto-troca.
# Advisor: fable high, com opus 5.5 high de reserva.
# Uso: super-claude [args]   --here (sem worktree) · --setup (loga as 2 contas) · --trocar · --conta a|b · --contas · --sem-auto
DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
command -v claude >/dev/null || { echo "claude não encontrado no PATH" >&2; exit 1; }
export CLAUDE_CODE_NO_FLICKER="${CLAUDE_CODE_NO_FLICKER:-1}"   # tela cheia: o painel encaixa na direita
export COCKPIT_DIR="$DIR"

SC_HOME="${SUPER_CLAUDE_HOME:-$HOME/.super-claude}"; mkdir -p "$SC_HOME"; export SUPER_CLAUDE_HOME="$SC_HOME"
cfgdir() { [ "$1" = a ] && echo "${SUPER_CLAUDE_A_DIR:-$HOME/.claude}" || echo "$HOME/.claude-$1"; }
# contas compartilham as conversas (para continuar a mesma sessão na outra conta)
link_projects() {
  [ "$1" = a ] && return; local a b; a="$(cfgdir a)/projects"; b="$(cfgdir "$1")/projects"
  mkdir -p "$a" "$(cfgdir "$1")"; [ -e "$b" ] || ln -s "$a" "$b" 2>/dev/null || true
}
logged_in() { CLAUDE_CONFIG_DIR="$(cfgdir "$1")" claude auth status >/dev/null 2>&1; }

acct="$(cat "$SC_HOME/account" 2>/dev/null)"; [ -n "$acct" ] || acct=a
use_wt=1; auto=1; args=()
while [ $# -gt 0 ]; do
  case "$1" in
    --here) use_wt=0 ;;
    --sem-auto) auto=0 ;;
    --conta) shift; acct="${1:-a}" ;;
    --trocar) [ "$acct" = a ] && acct=b || acct=a ;;
    --contas) for x in a b; do printf 'conta %s: %s\n' "$x" "$(logged_in "$x" && echo logada || echo 'NÃO logada')"; done; echo "ativa: $acct"; exit 0 ;;
    --setup)
      for x in a b; do
        link_projects "$x"
        if logged_in "$x"; then echo "conta $x: já logada"; else
          echo "== Entre na conta $x (abre o navegador) =="; CLAUDE_CONFIG_DIR="$(cfgdir "$x")" claude auth login
        fi
      done; echo "Pronto. Agora é só: super-claude (troca sozinha quando o limite chegar)"; exit 0 ;;
    -w|--worktree|--worktree=*|-r|--resume|-c|--continue) use_wt=0; args+=("$1") ;;
    *) args+=("$1") ;;
  esac
  shift
done
[ -n "$SUPER_CLAUDE_NO_WORKTREE" ] && use_wt=0
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || use_wt=0

wt_args=(); name=""; live=""; root=""
if [ "$use_wt" = 1 ]; then
  bash "$DIR/wt-clean.sh" --quiet
  name="sc-$(date +%Y%m%d-%H%M%S)"
  root="$(git rev-parse --show-toplevel 2>/dev/null)"
  live="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)/super-claude-live"
  mkdir -p "$live" && echo $$ > "$live/$name.pid"
  wt_args=(--worktree "$name")
  echo "super-claude: worktree $name (apagada sozinha depois de mergeada)"
fi

# Ctrl+C vai para o launcher e para o claude juntos: o trap faz o launcher sobreviver e limpar depois
trap : INT TERM HUP
rc=0
while :; do
  echo "$acct" > "$SC_HOME/account"
  if [ "$acct" != a ]; then link_projects "$acct"; export CLAUDE_CONFIG_DIR="$(cfgdir "$acct")"
    logged_in "$acct" || echo "super-claude: conta $acct sem login: rode super-claude --setup"
  else unset CLAUDE_CONFIG_DIR; fi
  export SUPER_CLAUDE_ACCOUNT="$acct" SUPER_CLAUDE_AUTO="$auto"
  echo "super-claude: conta $acct"
  rm -f "$SC_HOME/switch"

  # vigia: quando o painel pede a troca (limite cheio), fecha o claude desta sessão
  ( while sleep 2; do [ -f "$SC_HOME/switch" ] && { pkill -TERM -f -- "--plugin-dir $DIR" 2>/dev/null; break; }; done ) &
  watcher=$!
  claude --plugin-dir "$DIR" --dangerously-skip-permissions ${wt_args[@]+"${wt_args[@]}"} ${args[@]+"${args[@]}"}
  rc=$?
  kill $watcher 2>/dev/null; wait $watcher 2>/dev/null

  [ -f "$SC_HOME/switch" ] || break
  # troca: continua a MESMA conversa na outra conta
  sid="$(sed -n 1p "$SC_HOME/switch")"; cwd="$(sed -n 2p "$SC_HOME/switch")"; rm -f "$SC_HOME/switch"
  [ "$acct" = a ] && acct=b || acct=a
  echo; echo "super-claude: limite da conta anterior cheio → continuando a conversa na conta $acct"
  [ -n "$cwd" ] && [ -d "$cwd" ] && cd "$cwd"
  wt_args=(); args=(--resume "$sid")
done

trap - INT TERM HUP
if [ "$use_wt" = 1 ]; then
  rm -f "$live/$name.pid"
  [ -d "$root/.claude/worktrees/$name" ] && bash "$DIR/wt-clean.sh" --only "$root/.claude/worktrees/$name"
  echo "Para limpar depois do merge: bash \"$DIR/wt-clean.sh\""
fi
exit $rc
