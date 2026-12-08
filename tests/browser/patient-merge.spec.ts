// Mesclagem de fichas duplicadas (Pacientes › Duplicados), com API sintética: a secretária não vê a
// aba; o médico compara, escolhe os campos, confirma na própria tela e pode desfazer.
import { expect, test } from '@playwright/test';
import { mockApi, patient } from './fixtures';

const other = {
  ...patient,
  id: 'cccccccc-0000-4000-8000-000000000002',
  name: 'Paciente Sintético Completo',
  cpf: '52998224725',
  phone: '11 98888-7777',
  version: 3,
  created_at: 1,
};
const brief = (p: typeof patient) => ({
  id: p.id,
  name: p.name,
  dob: p.dob,
  cpf: p.cpf,
  phone: p.phone,
  archived: false,
  created_at: p.created_at,
});
const counts = (n: number) => ({
  consultations: n,
  documents: 0,
  attachments: 0,
  exams: 0,
  imports: 0,
  appointments: 0,
});

test('secretária não vê a aba Duplicados', async ({ page }) => {
  await mockApi(page, 'secretary');
  const calls: string[] = [];
  page.on(
    'request',
    (r) => r.url().includes('/api/patient-merge') && calls.push(r.url()),
  );
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: /Paciente Sintético/ }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Duplicados' })).toHaveCount(0);
  expect(calls).toEqual([]);
});

test('médico compara, escolhe campos, confirma na tela e desfaz', async ({
  page,
}) => {
  await mockApi(page, 'doctor');
  const posts: { action: string; body: Record<string, unknown> }[] = [];
  let merged = false;
  await page.route('**/api/patient-merge**', async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (request.method() === 'POST') {
      posts.push({
        action: url.searchParams.get('action') || '',
        body: request.postDataJSON(),
      });
      merged = url.searchParams.get('action') === 'merge';
      return route.fulfill({
        json: { merge: { merge_id: 'eeeeeeee-0000-4000-8000-000000000001' } },
      });
    }
    const view = url.searchParams.get('view');
    if (view === 'duplicates')
      return route.fulfill({
        json: merged
          ? { pairs: [], total: 1 }
          : {
              pairs: [
                {
                  a: brief(patient),
                  b: brief(other),
                  reasons: ['nome-contido', 'nascimento'],
                },
              ],
              total: 2,
            },
      });
    if (view === 'history')
      return route.fulfill({
        json: {
          merges: merged
            ? [
                {
                  id: 'eeeeeeee-0000-4000-8000-000000000001',
                  primary: { id: other.id, name: other.name },
                  absorbed: { id: patient.id, name: patient.name },
                  fields: [],
                  merged_at: Date.now(),
                  undone_at: null,
                },
              ]
            : [],
        },
      });
    if (view === 'compare')
      return route.fulfill({
        json: {
          a: { patient, counts: counts(1) },
          b: { patient: other, counts: counts(4) },
        },
      });
    return route.fulfill({ status: 400, json: { error: 'inesperado' } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Duplicados' }).click();
  await expect(
    page.getByText('nome contido no outro, mesma data de nascimento'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Comparar' }).first().click();
  // A ficha com mais histórico vem como principal; campo vazio nela puxa o valor da outra.
  await expect(
    page
      .getByRole('group', { name: 'Ficha principal' })
      .getByRole('radio', { name: /Paciente Sintético Completo/ }),
  ).toBeChecked();
  await page
    .getByRole('radio', {
      name: 'Nome completo: Paciente Sintético (ficha absorvida)',
    })
    .check();
  await page.getByRole('button', { name: 'Mesclar fichas' }).click();
  await expect(
    page.getByRole('alertdialog', { name: 'Confirmar mesclagem' }),
  ).toBeVisible();
  expect(posts).toEqual([]);
  await page.getByRole('button', { name: 'Confirmar mesclagem' }).click();
  await expect(page.getByText('Fichas mescladas.')).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0].body).toMatchObject({
    keep: other.id,
    absorb: patient.id,
    keepVersion: 3,
    absorbVersion: 1,
    values: {
      name: 'Paciente Sintético',
      cpf: '52998224725',
      phone: '11 98888-7777',
    },
  });
  await page.getByRole('button', { name: 'Voltar aos duplicados' }).click();
  await page.getByRole('button', { name: 'Desfazer', exact: true }).click();
  await page.getByRole('button', { name: 'Desfazer mesclagem' }).click();
  await expect
    .poll(() => posts.map((p) => p.action))
    .toEqual(['merge', 'undo']);
  expect(posts[1].body).toEqual({
    mergeId: 'eeeeeeee-0000-4000-8000-000000000001',
  });
});
