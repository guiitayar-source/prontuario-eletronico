import { test, expect, type Page } from '@playwright/test';
import { mockApi } from './fixtures';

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
