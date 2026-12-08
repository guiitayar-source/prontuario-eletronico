# PsyWrite — Guia de Design (`DESIGN.md`)

Sistema visual **PsyWrite Editorial**, voltado a consultórios de psiquiatria (médicos e secretárias).
Toda a interface, rótulos, mensagens e documentação seguem em **português (pt-BR)**.

---

## 1. Princípios visuais

- **Sobriedade editorial:** espaço em branco generoso, superfícies tonais calmas e hierarquia tipográfica clara no lugar de caixas rígidas empilhadas.
- **Uma única cor de destaque (`--accent`):** usada para ações principais, item ativo no rail, abas selecionadas e foco. Sem cores por categoria para papéis de equipe, tipos de consulta ou diagnósticos.
- **Sem ícones decorativos ou clichês de IA:** ícones (`lucide-react`) entram apenas para localizar ações funcionais (navegação, busca, cronômetro, imprimir, assinar, fechar).
- **Sem cartões aninhados:** seções separadas por divisórias sutis (`1px solid var(--border)`) e camadas tonais suaves. Referência: página **Equipe** ([team.css](file:///home/Guilherme/Projetos/psywrite-main/app/styles/team.css)) e coluna aberta de **Contexto clínico** ([panels.css](file:///home/Guilherme/Projetos/psywrite-main/app/styles/panels.css)).
- **Separação de fluxos:** tarefas frequentes (como imprimir uma receita em PDF para assinatura manual) não devem ser bloqueadas por controles técnicos raros (como numeração SNCR ou conexão de certificado digital).
- **Transparência em IA:** recursos assistidos por IA ficam discretamente delimitados e exigem revisão humana explícita antes de entrar no prontuário.

---

## 2. Temas, modos e efeitos

O visual é controlado por três atributos no elemento `<html>`, aplicados antes da primeira pintura por script inline em [app/layout.tsx](file:///home/Guilherme/Projetos/psywrite-main/app/layout.tsx) e gerenciados em [lib/theme.ts](file:///home/Guilherme/Projetos/psywrite-main/lib/theme.ts):

| Atributo | Valores | Chave `localStorage` | Padrão |
| :--- | :--- | :--- | :--- |
| `data-theme` | `menta`, `ceu`, `lavanda`, `ambar` | `psywrite_theme` | `menta` |
| `data-mode` | `dark`, `light` (resolvido de `dark` \| `light` \| `system`) | `psywrite_mode` | `dark` |
| `data-gradient` | `true`, `false` | `psywrite_gradient` | `true` |

- **Modo escuro (`dark`, padrão):** base em ardósia profunda (`#0f1413`), superfícies tonais em camadas e destaque suave (`--tone-rgb`).
- **Modo claro (`light`):** base em papel limpo levemente matizado (`#f6faf8`), superfícies claras e destaque fechado (`--ink-rgb`) para máximo contraste.
- **Degradê opcional (`data-gradient="false"`):** desliga o degradê radial ambiental (`--bg-mesh`), mantendo o fundo sólido `--bg`.

### As 4 paletas de cor

Cada tema define um par suave para o modo escuro/degradê (`--tone-*`) e um par fechado para o modo claro (`--ink-*`):

| Tema | `data-theme` | Destaque escuro (`--tone-rgb`) | Secundária (`--tone-2-rgb`) | Destaque claro (`--ink-rgb`) | Texto sobre destaque (escuro) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Menta** *(padrão)* | `menta` | `#a9cfc0` (`169, 207, 192`) | `#4d8c80` (`77, 140, 128`) | `#15382e` (`21, 56, 46`) | `#13362c` |
| **Céu** | `ceu` | `#94cae8` (`148, 202, 232`) | `#768ed6` (`118, 142, 214`) | `#1a5680` (`26, 86, 128`) | `#0d2233` |
| **Lavanda** | `lavanda` | `#c7b8ea` (`199, 184, 234`) | `#98aee8` (`152, 174, 232`) | `#563e96` (`86, 62, 150`) | `#1d1530` |
| **Âmbar** | `ambar` | `#e8c68c` (`232, 198, 140`) | `#d6947a` (`214, 148, 122`) | `#805212` (`128, 82, 18`) | `#241908` |

No modo claro (`[data-mode='light']`), `--on-accent` é sempre `#ffffff`.

---

## 3. Tokens de design (`app/styles/tokens.css`)

**Regra obrigatória:** use sempre as variáveis CSS de [tokens.css](file:///home/Guilherme/Projetos/psywrite-main/app/styles/tokens.css). Nunca escreva cores fixas em hex/rgba nos estilos das telas. Os apelidos legados `--theme-*` existem apenas por compatibilidade.

### Superfícies, bordas e elevação

| Token | Escuro (`:root`) | Claro (`[data-mode='light']`) | Uso |
| :--- | :--- | :--- | :--- |
| `--bg` | `#0f1413` | `color-mix(..., 6%, #f6faf8)` | Fundo base da página |
| `--bg-mesh` | 2 gradientes elípticos suaves | 2 gradientes elípticos claros | Atmosfera fixa do `body` |
| `--surface` | `rgba(28, 33, 31, 0.76)` | `rgba(255, 255, 255, 0.88)` | Painéis, inputs e superfícies base |
| `--surface-2` | `rgba(38, 43, 41, 0.72)` | `rgba(24, 29, 27, 0.045)` | Hover, botões secundários, avisos tonais |
| `--surface-3` | `rgba(49, 54, 52, 0.85)` | `rgba(24, 29, 27, 0.08)` | Hover mais intenso |
| `--surface-solid` | `#181d1b` | `#ffffff` | Modais, dropdowns, tooltips e `<option>` |
| `--surface-gradient` | Gradiente tonal 165° | Gradiente papel 165° | Folha editorial (editor, agenda, ajustes) |
| `--inset` | `rgba(10, 15, 14, 0.36)` | `rgba(24, 29, 27, 0.035)` | Áreas rebaixadas (somente leitura, rodapé de ações) |
| `--border` | `rgba(65, 72, 69, 0.55)` | `rgba(193, 200, 196, 0.58)` | Divisórias sutis e contornos padrão |
| `--border-strong` | `rgba(139, 146, 142, 0.38)` | `rgba(113, 121, 117, 0.45)` | Botões secundários, modais, inputs ativos |
| `--text-strong` | `#f2f5f3` | `#0e1412` | Títulos e nomes principais |
| `--text` | `#dfe3e1` | `#181d1b` | Corpo clínico e formulários |
| `--text-muted` | `#c1c8c4` | `#414845` | Descrições, subtítulos e metadados |
| `--text-subtle` | `#8b928e` | `#66706b` | Rótulos discretos, rodapés e contadores |
| `--danger` | `#ffb4ab` | `#ba1a1a` | Erros críticos e ações destrutivas |

### Raios e transições

- `--radius-sm`: `6px` · `--radius`: `10px` · `--radius-md`: `12px` · `--radius-lg`: `16px` · `--radius-xl`: `20px`.
- `--ease-state`: `120ms ease-out` para respostas imediatas e discretas.

---

## 4. Tipografia e iconografia

Carregadas localmente via `next/font/google` em [app/layout.tsx](file:///home/Guilherme/Projetos/psywrite-main/app/layout.tsx):

- **Editorial (`--font-editorial` — `Crimson Pro`):** nomes de pacientes (`h1`, `34px`), títulos de seção (`22–28px`), cabeçalho da evolução (`24px`) e títulos de modais (`26px`).
- **Corpo e UI (`--font-sans` — `Commissioner`):** evolução clínica (`15px`, `line-height: 1.8`), formulários (`14px`), botões e abas (`13px`), rótulos `.eyebrow` (`11px`, uppercase).
- **Monoespaçada (`--font-code` — `Spline Sans Mono`):** cronômetro, horários da agenda, datas, atalhos `<kbd>`, CRM e códigos CID-10 — sempre com `font-variant-numeric: tabular-nums`.
- **Ícones e gráficos:** `lucide-react` e `recharts`.

---

## 5. Layout e fluxos principais

### Casca autenticada
- **Barra superior (`.account-bar`):** `48px`, `position: sticky; top: 0; z-index: 20`, com nome da clínica, busca global (`Ctrl K`) e ações de segurança/conta sem bordas pesadas.
- **Menu lateral (`.rail`):** `64px` ancorado à esquerda (`top: 48px; bottom: 0; left: 0; z-index: 10`), item ativo preenchido com `--accent` e texto `--on-accent`, rótulos acessíveis em tooltip.
- **Conteúdo principal (`main`):** `max-width: 1280px`, `padding: 28px 36px 48px`.

### Atendimento (`.workspace`)
- **Cabeçalho do paciente (`.patient-head`):** aberto e sem caixa fechada, separado apenas por `border-bottom: 1px solid var(--border)`, com cronômetro discreto à direita.
- **Folha de evolução (`.editor-card`):** superfície tonal única (`--surface-gradient`, `--shadow`), aviso do corretor ortográfico em bloco tonal suave e dispensável, diagnósticos integrados e rodapé claro de ações.
- **Contexto clínico (`.clinical-sidebar`):** coluna aberta (`300px`, `sticky`) separada por linha vertical sutil (`border-left: 1px solid var(--border)`), sem cartões aninhados.

### Receitas (`components/documents/editor.tsx`)
Separação explícita logo no topo entre dois caminhos:
1. **Imprimir PDF (assinatura manual):** padrão quando não há certificado digital conectado na sessão. Exibe apenas tipo de receituário, dados em grade compacta de 2 colunas, modelos/IA, texto livre e o botão principal **PDF para impressão e assinatura manual** — sem poluição de Bird ID, VIDaaS ou SNCR.
2. **Assinar digitalmente (ICP-Brasil / RCE):** selecionado automaticamente quando o certificado já está conectado (ou em 1 clique). Exibe status do certificado, escolha de emissão RCE (*Sem numeração* vs. *Com numeração SNCR*) e campos estruturados oficiais da Anvisa.

### Agenda, Pacientes e Ajustes
- **Agenda e Pacientes:** cabeçalho com divisória inferior limpa, folha tonal única para listagens, horários em `Spline Sans Mono` (`tabular-nums`) e foco em agilidade para médico e secretária.
- **Ajustes:** separado do fluxo de receitas, mantendo *Assinantes*, *Backup*, *Dados profissionais*, *Modo (Escuro/Claro/Automático)*, *Tema (4 paletas)* e *Degradê (ligar/desligar)*.

---

## 6. Organização do CSS e checklist

[app/globals.css](file:///home/Guilherme/Projetos/psywrite-main/app/globals.css) carrega Tailwind CSS v4 seguido pelos arquivos de `app/styles/` na ordem estrita da cascata.

- [ ] Usa apenas tokens de `tokens.css` (sem cores hardcoded).
- [ ] Testado nos modos **escuro** e **claro**, nas 4 paletas e com degradê ligado/desligado.
- [ ] Respeita a sobriedade editorial (uma cor de destaque, sem ícones decorativos ou cartões aninhados).
- [ ] Modais usam `DialogFrame` ou `Modal` com `--surface-solid`.
- [ ] Funciona em `<= 760px` e mantém navegação por teclado (`:focus-visible`, `Esc`, `aria-label`).
