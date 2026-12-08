import { test, expect, type Page } from '@playwright/test';
import { mockApi, patient } from './fixtures';

// RCE: duas formas de emitir, escolhidas na tela. Sem SNCR ligado, só "sem numeração" funciona;
// com SNCR ligado, "com numeração" troca o botão de assinar pelo passo a passo.
async function openNewRce(page: Page, sncr: 'prd' | null = null) {
  await mockApi(page);
  // Registradas depois do mockApi para ter precedência sobre ele.
  await page.route('**/api/digital-signature/session', (route) =>
    route.fulfill({
      json: {
        active: true,
        session: {
          provider: 'birdid',
          cpf: '000.000.000-00',
          certificateSubject: 'CERTIFICADO SINTÉTICO',
          expiresAt: new Date(Date.now() + 3600000).toISOString(),
        },
      },
    }),
  );
  await page.route('**/api/sncr/rce**', (route) =>
    route.fulfill({
      json: sncr ? { enabled: true, environment: sncr, emission: null } : { enabled: false },
    }),
  );
  await page.goto('/');
  await page.getByRole('button', { name: /Paciente Sintético/ }).click();
  await page.getByRole('button', { name: /Nova receita/ }).first().click();
  await expect(page.getByRole('group', { name: 'Como emitir esta RCE' })).toBeVisible();
}

test('RCE sem SNCR: sem numeração escolhida e com numeração indisponível', async ({ page }) => {
  await openNewRce(page);
  await expect(page.getByRole('radio', { name: /^Sem numeração/ })).toBeChecked();
  await expect(page.getByRole('radio', { name: /^Com numeração SNCR/ })).toBeDisabled();
  await expect(page.getByText('Ainda não ligada neste sistema.', { exact: false })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Dados da RCE eletrônica' })).toBeVisible();
  await expect(page.getByLabel('Nome', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Assinar sem numeração/ })).toBeVisible();
});

test('RCE com SNCR ligado: com numeração mostra o passo a passo no lugar do botão', async ({ page }) => {
  await openNewRce(page, 'prd');
  const com = page.getByRole('radio', { name: /^Com numeração SNCR/ });
  await expect(com).toBeEnabled();
  await expect(page.getByRole('button', { name: /Assinar sem numeração/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Preparar e reservar número' })).toBeHidden();
  await com.check();
  await expect(page.getByRole('button', { name: 'Preparar e reservar número' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Assinar sem numeração/ })).toHaveCount(0);
  await expect(page.getByText('Com numeração, a assinatura é feita no passo a passo acima.')).toBeVisible();
  await page.getByRole('radio', { name: /^Sem numeração/ }).check();
  await expect(page.getByRole('button', { name: /Assinar sem numeração/ })).toBeVisible();
});

test('RCE aceita até 3 medicamentos e permite remover os adicionados', async ({ page }) => {
  await openNewRce(page);
  const add = page.getByRole('button', { name: /Adicionar medicamento/ });
  await expect(add).toHaveText('Adicionar medicamento (1/3)');
  await add.click();
  await page.getByRole('group', { name: 'Medicamento 2' }).getByLabel('Nome').fill('Serenata');
  await add.click();
  await expect(page.getByRole('group', { name: 'Medicamento 3' })).toBeVisible();
  await expect(add).toHaveCount(0);
  await page.getByRole('group', { name: 'Medicamento 3' }).getByRole('button', { name: 'Remover' }).click();
  await expect(page.getByRole('group', { name: 'Medicamento 3' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Medicamento 2' }).getByLabel('Nome')).toHaveValue('Serenata');
  await expect(add).toHaveText('Adicionar medicamento (2/3)');
});

test('RCE sem numeração: antes do Bird ID, lista tudo o que falta e onde corrigir', async ({ page }) => {
  await openNewRce(page);
  await page.getByRole('button', { name: /Assinar sem numeração/ }).click();
  // Paciente sintético sem CPF nem endereço; profissional sem endereço e telefone do consultório.
  const problem = page.getByText(/^RCE eletrônica: antes de assinar, 1\)/);
  await expect(problem).toBeVisible();
  await expect(problem).toContainText('Dados da RCE eletrônica');
  await expect(problem).toContainText('CPF do paciente no cadastro');
  await expect(problem).toContainText('Ajustes › Meus dados profissionais (falta: endereço e telefone)');
});

test('RCE sem numeração só com o texto livre: preenche os campos do modelo para conferir', async ({ page }) => {
  await openNewRce(page);
  await page
    .getByLabel('Texto do documento')
    .fill('Via de administração: Uso oral\n\n1) Substancia ficticia 40mg ______30 comp\n01 comp no jantar');
  await page.getByRole('button', { name: /Assinar sem numeração/ }).click();
  await expect(page.getByText(/^Preenchi “Dados da RCE eletrônica”/)).toBeVisible();
  const med = page.getByRole('group', { name: 'Medicamento 1' });
  await expect(med.getByLabel('Nome')).toHaveValue('Substancia ficticia');
  await expect(med.getByLabel('Concentração')).toHaveValue('40mg');
  await expect(med.getByLabel('Forma farmacêutica')).toHaveValue('Comprimido');
  await expect(med.getByLabel('Quantidade')).toHaveValue('30 (trinta) comprimidos');
  await expect(med.getByLabel('Posologia e orientações')).toHaveValue('01 comp no jantar');
  // Segundo clique: os campos do medicamento já não aparecem entre as pendências.
  await page.getByRole('button', { name: /Assinar sem numeração/ }).click();
  const problem = page.getByText(/^RCE eletrônica: /);
  await expect(problem).toBeVisible();
  await expect(problem).not.toContainText('medicamento');
});

test('assinar pede confirmação na tela (sem caixa do navegador) e mostra o erro junto ao botão', async ({ page }) => {
  await mockApi(page);
  const full = { ...patient, cpf: '11144477735', street: 'Rua Ficticia', address_number: '10', city: 'Cidade', state: 'SP' };
  await page.route('**/api/patients**', (r) => r.fulfill({ json: { patients: [full], total: 1, patient: full } }));
  await page.route('**/api/digital-signature/session', (r) =>
    r.fulfill({
      json: {
        active: true,
        session: { provider: 'birdid', cpf: '000.000.000-00', certificateSubject: 'X', expiresAt: new Date(Date.now() + 3600000).toISOString() },
      },
    }),
  );
  await page.route('**/api/sncr/rce**', (r) => r.fulfill({ json: { enabled: false } }));
  const profile = {
    physician_name: 'Dra. Ficticia',
    physician_registration: 'CRM/SP 123456 | RQE 1',
    letterhead_title: '',
    letterhead_address: 'Rua do Consultorio, 1',
    letterhead_phone: '(11) 0000-0000',
    cpf: '11144477735',
  };
  let version = 0;
  await page.route('**/api/documents**', (r) => {
    const req = r.request();
    if (req.method() === 'POST') {
      version += 1;
      return r.fulfill({ json: { document: { ...JSON.parse(req.postData() || '{}'), version, status: 'DRAFT' } } });
    }
    return r.fulfill({ json: { documents: [], profile, templates: [] } });
  });
  const signs: string[] = [];
  await page.route('**/api/digital-signature/sign', (r) => {
    signs.push(r.request().postData() || '');
    return r.fulfill({ status: 409, json: { error: 'Erro sintético do servidor.' } });
  });
  let dialogs = 0;
  page.on('dialog', (d) => {
    dialogs += 1;
    void d.dismiss();
  });
  await page.goto('/');
  await page.getByRole('button', { name: /Paciente Sintético/ }).click();
  await page.getByRole('button', { name: /Nova receita/ }).first().click();
  await page
    .getByLabel('Texto do documento')
    .fill('Via de administração: Uso oral\n\n1) Substancia ficticia 40mg ______30 comp\n01 comp no jantar');
  const sign = page.getByRole('button', { name: /Assinar sem numeração/ });
  await sign.click(); // preenche os campos do modelo
  await expect(page.getByRole('group', { name: 'Medicamento 1' }).getByLabel('Nome')).toHaveValue('Substancia ficticia');
  await sign.click();
  const confirm = page.getByRole('group', { name: 'Confirmar assinatura' });
  await expect(confirm).toBeVisible();
  expect(signs).toHaveLength(0);
  await confirm.getByRole('button', { name: 'Assinar agora' }).click();
  await expect(page.locator('.sign-footer-error')).toHaveText('Erro sintético do servidor.');
  expect(signs).toHaveLength(1);
  expect(dialogs).toBe(0);
});

test('excluir rascunhos: um a um ou os listados, com confirmação na tela; assinadas ficam', async ({ page }) => {
  await mockApi(page);
  await page.route('**/api/sncr/rce**', (r) => r.fulfill({ json: { enabled: false } }));
  await page.route('**/api/digital-signature/session', (r) => r.fulfill({ json: { active: false } }));
  const me = '00000000-0000-4000-8000-0000000000aa';
  const row = (n: number, status: string, author = me) => ({
    id: `00000000-0000-4000-8000-00000000000${n}`,
    patient_id: patient.id,
    consultation_id: null,
    kind: 'Receita',
    prescription_category: 'RCE',
    patient_name: patient.name,
    physician_name: 'Dra. Ficticia',
    physician_registration: 'CRM/SP 123456',
    document_date: `2026-12-0${n}`,
    text: `Substancia ficticia ${n}`,
    version: 1,
    status,
    author_id: author,
    rce_emission: null,
  });
  let rows = [
    row(1, 'DRAFT'),
    row(2, 'DRAFT'),
    row(3, 'DRAFT', '00000000-0000-4000-8000-0000000000bb'),
    row(4, 'SIGNED'),
    row(5, 'SIGNATURE_FAILED'),
  ];
  const discards: string[][] = [],
    saves: string[] = [];
  await page.route('**/api/documents**', (r) => {
    const req = r.request(),
      url = new URL(req.url());
    if (req.method() === 'POST' && url.searchParams.get('action') === 'discard') {
      const ids = (JSON.parse(req.postData() || '{}') as { ids: string[] }).ids;
      discards.push(ids);
      rows = rows.filter((x) => !ids.includes(x.id));
      return r.fulfill({ json: { discarded: ids.length } });
    }
    if (req.method() === 'POST') {
      const body = JSON.parse(req.postData() || '{}');
      saves.push(body.id);
      return r.fulfill({ json: { document: { ...body, version: (body.version || 0) + 1, status: 'DRAFT' } } });
    }
    return r.fulfill({ json: { documents: rows, profile: null, templates: [], userId: me } });
  });
  let dialogs = 0;
  page.on('dialog', (d) => {
    dialogs += 1;
    void d.dismiss();
  });
  await page.goto('/');
  await page.getByRole('button', { name: /Paciente Sintético/ }).click();
  await page.getByRole('button', { name: /Nova receita/ }).first().click();
  const list = page.getByRole('list', { name: 'Lista de receitas salvas' });
  await expect(list.getByRole('listitem')).toHaveCount(5);
  // Só os rascunhos (e falhas de assinatura) do próprio autor podem ser excluídos.
  await expect(list.getByRole('button', { name: /^Excluir rascunho de/ })).toHaveCount(3);

  await list.getByRole('button', { name: 'Excluir rascunho de 05/12/2026' }).click();
  const one = page.getByRole('group', { name: 'Confirmar exclusão do rascunho' });
  await one.getByRole('button', { name: 'Voltar' }).click();
  await expect(one).toHaveCount(0);
  expect(discards).toHaveLength(0);
  await list.getByRole('button', { name: 'Excluir rascunho de 05/12/2026' }).click();
  await one.getByRole('button', { name: 'Excluir' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(4);
  expect(discards).toEqual([[row(5, '').id]]);

  await page.getByRole('group', { name: 'Filtrar receitas' }).getByRole('button', { name: /Rascunhos/ }).click();
  await page.getByRole('button', { name: 'Excluir rascunhos listados (2)' }).click();
  const many = page.getByRole('group', { name: 'Confirmar exclusão dos rascunhos' });
  await expect(many).toContainText('Excluir 2 rascunhos?');
  await many.getByRole('button', { name: 'Excluir 2' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  expect(discards[1]).toEqual([row(1, '').id, row(2, '').id]);
  await expect(page.getByRole('button', { name: /Excluir rascunhos listados/ })).toHaveCount(0);

  // Abrir outra receita com alterações no editor salva o rascunho, sem caixa do navegador.
  await page.getByLabel('Texto do documento').fill('Texto sintético alterado');
  await list.getByRole('button', { name: /Continuar/ }).click();
  await expect(page.getByLabel('Texto do documento')).toHaveValue('Substancia ficticia 3');
  expect(saves).toHaveLength(1);
  expect(dialogs).toBe(0);
});

test('sem certificado conectado, Nova receita abre no fluxo direto de PDF manual e permite alternar para digital', async ({ page }) => {
  await mockApi(page);
  await page.route('**/api/digital-signature/session', (r) => r.fulfill({ json: { active: false } }));
  await page.route('**/api/sncr/rce**', (r) => r.fulfill({ json: { enabled: false } }));
  await page.goto('/');
  await page.getByRole('button', { name: /Paciente Sintético/ }).click();
  await page.getByRole('button', { name: /Nova receita/ }).first().click();

  const switcher = page.getByRole('group', { name: 'Forma de emissão da receita' });
  await expect(switcher.getByRole('button', { name: /Imprimir PDF/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: 'Como emitir esta RCE' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /PDF para impressão e assinatura manual/ })).toBeVisible();

  await switcher.getByRole('button', { name: /Assinar digitalmente/ }).click();
  await expect(page.getByRole('group', { name: 'Como emitir esta RCE' })).toBeVisible();
  await expect(
    page.getByRole('dialog').getByRole('button', { name: /Conectar certificado para assinar/ }),
  ).toBeVisible();
});
