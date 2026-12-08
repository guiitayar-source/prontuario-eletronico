# PsyWrite — guia para quem mexe no código (pessoas e IA)

Prontuário eletrônico de consultório (psiquiatria). Next.js 16 (App Router, React 19) na
Vercel (`gru1`) + Supabase (Postgres com RLS, Auth com MFA, Storage privado), região São Paulo.
Interface, mensagens, commits e documentação em **português**.

Estado: em uso com dados reais desde 01/10/2026; pendências e rotinas em `OPERACAO_SEGURA.md`.
Cada médico tem a própria clínica (isolada por RLS); novas clínicas são abertas pelo titular com
`scripts/provision-clinic.mjs` (o cadastro público segue fechado).

## Comandos

- `npx tsc --noEmit -p .` — checagem de tipos (ignore erros em `.next/`, gerados pelo `next dev`).
- `npm run lint` / `npm run format` — oxlint / oxfmt. Não rode o formatador em arquivos que
  você não alterou: ele reescreve linhas não relacionadas e polui o diff.
- `npm run dev` — servidor local em 127.0.0.1:3000; precisa de `.env.local` (ver `.env.example`).
- Testes: `npm test` roda tudo o que está direto em `tests/` (`tests/*.mjs`), sem banco nem rede;
  é o que o CI roda, e teste novo desse tipo é só criar o arquivo ali. Um só:
  `node tests/<arquivo>`. Os que exigem Supabase local (`npx supabase start`), contêiner ou build
  ficam em `tests/local/` (o `README.md` de lá diz o que cada um precisa) e rodam à mão; auxiliares
  compartilhados, em `tests/helpers/`. `npm run test:browser` roda as telas num navegador com
  dados sintéticos (`tests/browser/`; o CI também roda).
- Refatoração (etapas concluídas em 13/11/2026): o que foi feito, as regras e o que ficou anotado
  para depois estão em `docs/REFATORACAO.md`.
- Migrações: `npx supabase migration list` e `npx supabase db push` aplicam no projeto remoto
  vinculado (produção). Rode `--dry-run` primeiro e só aplique com o aval do titular.

## Estrutura

- `app/page.tsx` — casca da aplicação: escolhe a tela (Pacientes, Agenda, Equipe, Ajustes,
  Atendimento) e envolve tudo no `AppHeader` (busca de pacientes).
- `app/api/<recurso>/route.ts` — rotas finas que só reexportam o handler de `lib/supabase/<recurso>.ts`.
- `lib/supabase/*.ts` — regras do servidor. Padrão: `handle(async (request, { db, clinic, role, user }) => …)`,
  `check()` em cada resultado do Supabase, `writeGuard(request, 'X-…-Action')` antes de escrever,
  `body()`/`boundedBody()` para ler JSON com limite, erros com `HttpError(status, mensagem em pt)`.
- `supabase/migrations/` — esquema. Escritas passam por funções `security definer` (`*_write`)
  com controle de versão otimista (`version`); leitura por RLS com `has_clinic_role`.
  Nunca edite uma migração já aplicada: crie outra (`AAAAMMDDHHMMSS_nome.sql`).
- `components/` — telas e componentes cliente. Telas grandes viram pasta com `index.tsx`
  (ou `index.ts` reexportando) e a lógica num hook `use-*.ts`, deixando o componente só com a tela:
  - `clinical-record/` — atendimento: `index.tsx` (estado e fluxo), `status-banner`, `actions`,
    `sidebar`, `dialogs`, `types`.
  - `documents/` — `use-documents.ts`, `use-document-ai.ts`, `editor`, `ai-box`, `history`,
    `templates` (modelos do profissional por tipo de documento; receita e demais documentos).
  - `capture/` — anexos: `use-attachments.ts` (lógica), `desktop.tsx` (tela), `client.ts` (API).
    Tela do celular (rota `/celular`): `use-mobile-capture.ts` (lógica), `mobile.tsx` (tela),
    `redact-modal.tsx` (tarja sobre a foto).
  - `agenda/` — agenda do dia: `index.tsx` (tela), `use-agenda.ts` (lógica), `appointment-form.tsx`
    e `use-appointment-form.ts` (formulário de horário), `appointment.ts` (tipo e contas de data e
    duração).
  - `imports/` — importação de outro sistema: `import-panel.tsx` (tela) e `use-import-panel.ts`
    (lógica), `imported-history.tsx` (aba do prontuário), `entry.tsx` (item importado).
  - `diagnoses/` — diagnósticos: `cid-autocomplete.tsx` (busca no catálogo CID, também usada no
    contexto clínico), `icd11-suggestions.tsx` (correspondências da CID-11),
    `consultation-diagnoses.tsx` (tela) e `use-consultation-diagnoses.ts` (lógica) dos
    diagnósticos do atendimento, que escrevem o bloco no fim da evolução.
  - `auth/` — tela de entrada: `index.tsx` (escolhe entre entrar, definir senha, sem clínica e o
    app), `use-auth.ts` (sessão, links do e-mail, vínculo com a clínica), `sign-in-form.tsx`,
    `password-form.tsx` e `access.ts` (`useAccess()`: papel e clínica de quem entrou).
  - `dialog-frame.tsx` — moldura padrão de diálogo (fundo, foco preso, fechar); `modal.tsx` usa
    `<dialog>` nativo. `topbar.tsx` tem a busca global (desenhada por portal na barra da conta,
    em `mfa.tsx`).
- `lib/cid/` — catálogos CID-10/CID-11 e o bloco de diagnósticos da evolução.
- `lib/signature/` — assinatura ICP-Brasil (Bird ID); ver `ARQUITETURA_ASSINATURAS.md`.
  A validação de revogação (LCR/OCSP) é dividida por assunto em `revocation-*.ts`; o mapa está no
  topo de `revocation-validator.ts`, que é o ponto de entrada.
- `app/globals.css` só importa `app/styles/*.css`, **na ordem da cascata** (a ordem importa).
  `styles/tokens.css` tem os tokens do tema "Vidro Noturno" (`:root`, `[data-theme]`); os demais
  arquivos são por tela. Use as variáveis (`--text`, `--surface`, `--border`, `--accent`…), não
  cores soltas. Classes genéricas antigas (`.danger`, `.primary`) valem para o app inteiro.

## Papéis e sigilo

`owner` e `doctor` têm acesso clínico; `secretary` só agenda, cadastro e envio de anexos. A lista
fica em `lib/roles.ts` (`isClinicalRole`, também usada pelas telas). Toda rota clínica começa com
`assertClinicalRole(role, 'mensagem em pt')` (`lib/supabase/server.ts`), que recusa com 403. Rota
nova entra em `tests/clinical-roles.test.mjs`; tela nova, em `tests/browser/roles.spec.ts`. A
tabela de permissões em `components/team.tsx` descreve isso ao usuário — mantenha as duas coisas
em sincronia.

IA e Anamnesator dependem do plano da clínica (`clinic_features`, lista em `lib/plan-features.ts`).
A rota chama `assertFeature(ctx, 'ia')` depois da checagem de papel, e a tela esconde o controle
com `useFeature('ia')` (`components/plan.tsx`). Função nova que dependa de plano segue o mesmo
caminho; o titular escolhe o plano no painel de assinantes (Ajustes, `lib/supabase/platform.ts`,
só para `PSYWRITE_ADMIN_USER_IDS`) ou com `scripts/clinic-plan.mjs` (ver `OPERACAO_SEGURA.md`).

## Regras que não são óbvias

- **Códigos clínicos só de fontes oficiais.** Nunca escreva códigos CID de memória. Os catálogos em
  `lib/cid/data/` são gerados por `node scripts/update-cid.mjs [release]` (DATASUS e OMS); não os
  edite à mão. Nova release da CID-11 gera arquivos novos, sem sobrescrever os antigos.
- **Texto assinado.** O que entra na assinatura da evolução é o texto da consulta
  (`lib/signature/canonical-evolution.ts`). Consulta finalizada ou assinada é imutável; correções
  são adendos. Não altere o formato canônico sem tratar as assinaturas existentes.
- **IA só OpenAI** (`lib/ai/client.ts`), sempre com `store: false`. Nada de IA escreve no
  prontuário sem revisão humana explícita.
- **Fichas mescladas.** Mesclar não move consultas, documentos, anexos, exames nem importações: a
  ficha absorvida ganha `merged_into` e some da busca (`supabase/migrations/20261208120000_patient_merge.sql`,
  tela em `components/patients/duplicates/`). Toda leitura de histórico por paciente usa
  `patientGroup()` (`lib/supabase/patients.ts`) com `.in('patient_id', grupo)`, não `.eq`.
- **Estilo visual sóbrio**: uma cor de destaque para ações e estados; sem cores por categoria,
  ícones decorativos ou cartões aninhados (referência: página Equipe).
- `next dev` gera `AGENTS.md`/`CLAUDE.md` se faltarem; a geração está desligada em `next.config.ts`
  (`agentRules: false`). Não versione arquivos gerados.

## Git

`main` publica em produção pela Vercel a cada push. Mensagens no padrão
`tipo(escopo): descrição em português` (`feat`, `fix`, `refactor`, `style`, `docs`).
Commits pequenos e separados por assunto.
