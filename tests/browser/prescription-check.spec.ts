import { test, expect } from '@playwright/test';

// Página pública aberta pelo QR da receita: sem login, sem sessão no navegador.
const ref = '3f2b8c1e-9a4d-4e2f-8b1a-0c9d7e6f5a43.FRV8PYTB';

test('conferência pública mostra a receita assinada sem pedir login', async ({ page }) => {
  await page.route('**/api/prescription-check?**', (route) =>
    route.fulfill({
      json: {
        prescription: {
          title: 'Receita de Controle Especial',
          number: null,
          signedAt: '2026-11-29T14:00:00Z',
          prescriber: { name: 'Prescritor Sintético', registration: 'CRM/SP 000001' },
          patient: 'Paciente Sintético',
          medicines: [
            { name: 'Substância A', concentration: '10 mg', pharmaceuticalForm: 'Comprimido', quantity: '30', dosage: 'Tomar 1 ao dia.' },
            { name: 'Substância B', concentration: '20 mg', pharmaceuticalForm: 'Comprimido', quantity: '30', dosage: 'Tomar 1 à noite.' },
          ],
          text: null,
          file: true,
        },
      },
    }),
  );
  await page.goto('/r/' + ref);
  await expect(page.getByRole('heading', { name: 'Receita de Controle Especial' })).toBeVisible();
  await expect(page.getByText('Paciente Sintético')).toBeVisible();
  await expect(page.getByText('Substância B 20 mg')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Abrir original assinado (PDF)' })).toHaveAttribute(
    'href',
    '/api/prescription-check?file=1&ref=' + encodeURIComponent(ref),
  );
  await expect(page.getByRole('button', { name: /Entrar/ })).toHaveCount(0);
});

test('endereço inválido mostra o aviso do servidor', async ({ page }) => {
  await page.route('**/api/prescription-check?**', (route) =>
    route.fulfill({ status: 404, json: { error: 'Receita não encontrada. Confira o QR code ou o endereço impresso na receita.' } }),
  );
  await page.goto('/r/qualquer-coisa');
  await expect(page.getByRole('alert').filter({ hasText: 'Receita não encontrada' })).toBeVisible();
});
