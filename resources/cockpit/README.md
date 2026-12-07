# cockpit

Painel lateral clean para o Claude Code: modelo, esforço, contexto (%), conselho de compactar
(com botão), gasto da conversa e do último turno, limites da assinatura (janela de 5h e semana,
com contagem até o reset), subagentes ativos e finalizados, e um router que escolhe modelo e
esforço por mensagem, avisando com um toast quando a troca de modelo perderia o cache.

Comandos:
- `/cockpit` abre o painel
- `/cockpit temas` lista os temas · `/cockpit tema nord` troca (fica salvo)
- `/cockpit router on|off`
- `/anotar` abre `annotator/index.html` (local, sem conta nem internet) no navegador
- `/anotada <pergunta>` envia ao Claude o `anotado-*.png` mais recente de ~/Downloads (botão "salvar PNG" no anotador)

Temas ficam no objeto `THEMES` em `hooks/register.tsx`; regras do router em `classify()`.

## Worktree por sessão (estilo Orca)
`super-claude` dentro de um repositório git abre o Claude numa worktree própria (`.claude/worktrees/sc-<data-hora>`),
então várias sessões rodam em paralelo sem se pisar. Ao sair, `wt-clean` apaga a worktree **só se nada se perde**:
sem alteração sem commit, e a branch já mergeada (merge normal, ou PR squash/rebase mergeado com esse mesmo commit, via `gh`).
Qualquer dúvida, mantém e diz o motivo. Na próxima abertura ele também varre sobras já mergeadas.
- `super-claude --here` abre sem worktree · `SUPER_CLAUDE_NO_WORKTREE=1` desliga de vez
- `-w`, `--resume` e `--continue` seguem o comportamento normal do claude
- limpeza manual: `wt-clean.sh` (bash) ou `wt-clean.ps1` (PowerShell)
- comando do advisor no Claude: `/conselho <pergunta>` (`/advisor` é nativo e não pode ser usado)

## Compatibilidade
Windows (PowerShell 5/7 e Git Bash/MSYS2), macOS (zsh/bash 3.2, PowerShell 7) e Linux. Os scripts `.sh` não usam
recursos de bash 4+, e os `.ps1` montam caminhos com `Join-Path`. No Mac/Linux use `./install.sh`; em qualquer
sistema com PowerShell, `pwsh -File install.ps1`.

## Duas contas
Cada conta tem a própria pasta de login (`CLAUDE_CONFIG_DIR`): `a` = `~/.claude` (a de sempre), `b` = `~/.claude-b`.
- `super-claude --trocar` alterna a<->b e lembra a escolha · `super-claude --conta b` escolhe · `super-claude --contas` mostra a ativa
- na primeira vez numa conta nova, faça `/login` dentro do Claude
- trocar exige sair e abrir de novo (a conta é fixada ao iniciar); a worktree continua lá
- o painel mostra a conta ativa e sugere trocar quando um limite passa de 95%

## Duas contas com auto-troca
- `super-claude --setup` loga as contas a e b (abre o navegador uma vez para cada)
- ao passar de 97% em qualquer limite, o painel pede a troca; o launcher fecha o Claude e reabre na outra conta com
  `--resume` (mesma conversa e worktree). As duas contas compartilham a pasta `projects` (link/junction) por isso.
- se a outra conta também está cheia, só avisa e espera o reset · `--sem-auto` desliga · `--trocar` troca na mão
- tema: `/tema` (próximo), `/tema nome`, `/tema lista`
