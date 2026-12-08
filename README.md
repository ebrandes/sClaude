# sClaude

Terminal de agentes: pastas de projeto à esquerda, grade de terminais com Claude Code (2 contas) e OpenCode, tudo com bypass de permissões.

- **Orquestrador** (`+ nova tarefa`, Ctrl+Shift+T / ⌘T): classifica a tarefa (leve/padrão/pesado) com o haiku e escolhe conta, modelo e esforço; com a conta perto do limite desce um nível; com as duas cheias manda para o OpenCode. `!opus`, `!haiku`, `!opencode`, `!a`, `!b` no início forçam.
- **Cockpit embutido** (`resources/cockpit`): router, conselho de compactação, advisor e limites. No limite (97%) o terminal reabre na outra conta continuando a mesma conversa.
- **Skills do mattpocock** sempre atuais: `git pull` ao abrir (no máximo 1x/hora) e cópia para as duas contas.
- **Imagens**: cole (Ctrl+V / ⌘V) no terminal, anote (seta, caixa, texto, caneta) e envie; arraste arquivos para mandar o caminho.
- Conversas continuam ao reabrir o app; aviso do sistema quando uma tarefa longa termina com o app em segundo plano.
- **Remote Control** (botão `⌁ remote`, por terminal): continue a conversa pelo app do Claude no celular ou em claude.ai/code. Vale ao reabrir o app e na troca de conta (com aviso, porque o celular precisa estar na conta nova). Com ele ligado, o PC não dorme e fechar a janela esconde o sClaude na bandeja.

## Rodar

```bash
npm install
npm run dev
```

Requer `claude` (e opcionalmente `opencode`) no PATH. Dados em `~/.sclaude`; conta b em `~/.claude-b`.
