#!/usr/bin/env bash
# Instala/atualiza o comando `super-claude` no zsh/bash. Substitui definição antiga. Pode rodar várias vezes.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
BEGIN='# >>> super-claude >>>'; END='# <<< super-claude <<<'
cur="${SHELL##*/}"
for rc in "$HOME/.zshrc" "$HOME/.bashrc" "$HOME/.bash_profile"; do
  if [ ! -f "$rc" ]; then
    case "$cur:$rc" in zsh:*/.zshrc|bash:*/.bashrc) touch "$rc" ;; *) continue ;; esac
  fi
  cp "$rc" "$rc.bak"
  # remove bloco anterior, função antiga (conta chaves) e alias antigo
  awk -v b="$BEGIN" -v e="$END" '
    $0==b {skip=1; next}  skip && $0==e {skip=0; next}  skip {next}
    infn { n=gsub(/\{/,"{"); m=gsub(/\}/,"}"); depth+=n-m; if (depth<=0) infn=0; next }
    /^[ \t]*(function[ \t]+)?super-claude[ \t]*(\(\))?[ \t]*\{/ { n=gsub(/\{/,"{"); m=gsub(/\}/,"}"); depth=n-m; if (depth>0) infn=1; next }
    /^[ \t]*alias[ \t]+super-claude=/ {next}
    {print}' "$rc.bak" > "$rc"
  cat >> "$rc" <<EOT

$BEGIN
super-claude() { bash "$DIR/super-claude.sh" "\$@"; }
$END
EOT
  echo "ok: super-claude instalado em $rc (backup: $rc.bak)"
done
echo "Abra um terminal novo e digite: super-claude"
