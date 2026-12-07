# sClaude — plano

Terminal desktop (Electron) onde o **Claude Code é o terminal**. Pastas de projeto, grade de terminais,
imagem colada e anotada, voz local, duas contas Claude + OpenCode, e um orquestrador que escolhe
agente/conta/modelo para poupar token sem perder qualidade. Tudo em modo bypass.

## Princípios
- Terminal de verdade (xterm + node-pty). Nada de chat próprio entre você e o agente.
- Pequeno: meta de poucas milhares de linhas. Se algo não cabe num terminal, não entra.
- O que roda dentro do Claude (router por mensagem, compactação, advisor, limites) vem do plugin
  **cockpit**, embutido em `resources/cockpit` e carregado com `--plugin-dir`. O app só orquestra.

## Arquitetura
- `main/pty.ts` — terminais (spawn, resize, write, status por saída/ociosidade).
- `main/projects.ts` — pastas e terminais salvos (`~/.sclaude/state.json`).
- `main/agents.ts` — como lançar cada agente: claude (conta a/b, bypass, plugin), opencode, shell.
- `main/accounts.ts` — contas Claude (`CLAUDE_CONFIG_DIR`), login, limites lidos do cockpit.
- `main/orchestrator.ts` — "Nova tarefa": classifica (leve/padrão/pesado) e escolhe agente, conta,
  modelo e esforço; troca de conta quando o limite enche.
- `main/skills.ts` — sincroniza `mattpocock/skills` ao abrir (no máx. 1x/h) para as duas contas.
- `main/images.ts` — salva o print colado/anotado e devolve o caminho para `@arquivo.png`.
- `renderer/` — barra de projetos, grade de terminais, anotador, barra de estado, temas.

## Marcos
1. **M1 (agora):** janela, projetos, grade de terminais, status por terminal, colar imagem →
   anotar → `@caminho`, temas, orquestrador de Nova tarefa, contas a/b, skills, cockpit embutido.
2. **M2:** voz local (whisper.cpp, segurar ctrl+alt; reaproveita o pipeline do TalkFlowBy).
3. **M3:** notificações nativas, auto-troca de conta dentro do app, worktree por terminal.
4. **M4:** instaladores (.exe/.dmg) por GitHub Actions.
5. Depois: navegador embutido por terminal.
