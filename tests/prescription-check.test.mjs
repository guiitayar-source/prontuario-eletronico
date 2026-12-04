// Conferência pública da receita pela farmácia: endereço com ID + código HMAC, só receitas
// assinadas, original conferido pelo hash, e o QR da RCE sem numeração apontando para ela.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';

process.env.SIGNATURE_ENCRYPTION_KEY = 'chave-sintetica-de-teste-0123456789';
process.env.PSYWRITE_PUBLIC_URL = 'https://www.exemplo.com.br';
const { verificationCode, verificationUrl, verifiedDocumentId } = await import(
  '../lib/prescription-verification.ts'
);
const { publicPrescriptionResponse } = await import('../lib/supabase/public-prescription.ts');
const { rcePdf, rceQrUrl, rceVerifyLine } = await import('../lib/sncr/rce-pdf.ts');
const { syntheticSnapshot } = await import('./helpers/sncr-rce-db.mjs');

const id = randomUUID();
const pdfBytes = new TextEncoder().encode('%PDF-sintetico');
const sha = createHash('sha256').update(pdfBytes).digest('hex');
const doc = (over = {}) => ({
  id,
  clinic_id: randomUUID(),
  author_id: randomUUID(),
  kind: 'Receita',
  prescription_category: 'RCE',
  status: 'SIGNED',
  version: 3,
  patient_name: 'Paciente Ficticio',
  physician_name: 'Prescritor Ficticio',
  physician_registration: 'CRM/SP 000001',
  text: '1) Texto livre',
  rce_fields: {
    crm: '000001',
    uf: 'SP',
    passport: '',
    medicine: 'Substancia A',
    concentration: '10 mg',
    pharmaceuticalForm: 'Comprimido',
    quantity: '30',
    dosage: 'Tomar 1 ao dia.',
  },
  signed_pdf_path: 'c/x.pdf',
  ...over,
});
function store(over = {}) {
  const audits = [];
  return {
    audits,
    document: async () => doc(),
    emission: async () => null,
    signature: async () => ({ signed_pdf_hash: sha, signed_pdf_storage_path: 'c/x.pdf', signed_at: '2026-11-29T14:00:00Z' }),
    download: async () => pdfBytes,
    audit: async (_d, action) => audits.push(action),
    ...over,
  };
}
const get = (s, ref, file = false) =>
  publicPrescriptionResponse(
    new Request(`https://x/api/prescription-check?ref=${encodeURIComponent(ref)}${file ? '&file=1' : ''}`),
    s,
  ).catch((e) => e);
const ref = () => `${id}.${verificationCode(id)}`;

test('o código é curto, legível e não abre outro documento', () => {
  assert.match(verificationCode(id), /^[0-9A-HJKMNP-TV-Z]{8}$/);
  assert.equal(verificationUrl(id), `https://www.exemplo.com.br/r/${id}.${verificationCode(id)}`);
  assert.equal(verifiedDocumentId(ref()), id);
  assert.equal(verifiedDocumentId(ref().toLowerCase()), id);
  assert.equal(verifiedDocumentId(`${randomUUID()}.${verificationCode(id)}`), null);
  assert.equal(verifiedDocumentId(id), null);
  assert.equal(verifiedDocumentId(`${id}.AAAAAAAA`), null);
});

test('sem endereço público configurado, não há link (o PDF fica como antes)', async () => {
  const saved = process.env.PSYWRITE_PUBLIC_URL;
  delete process.env.PSYWRITE_PUBLIC_URL;
  try {
    assert.equal(verificationUrl(id), null);
  } finally {
    process.env.PSYWRITE_PUBLIC_URL = saved;
  }
});

test('receita assinada: dados mínimos, medicamentos dos campos e auditoria', async () => {
  const s = store();
  const r = await get(s, ref());
  assert.equal(r.status, 200);
  const { prescription } = await r.json();
  assert.equal(prescription.title, 'Receita de Controle Especial');
  assert.equal(prescription.patient, 'Paciente Ficticio');
  assert.equal(prescription.medicines[0].name, 'Substancia A');
  assert.equal(prescription.text, null);
  assert.equal(JSON.stringify(prescription).includes('000.000'), false);
  assert.deepEqual(s.audits, ['prescription.public_view']);
});

test('original só sai se o hash bater', async () => {
  const ok = await get(store(), ref(), true);
  assert.equal(ok.headers.get('content-type'), 'application/pdf');
  assert.deepEqual(new Uint8Array(await ok.arrayBuffer()), pdfBytes);
  const bad = await get(store({ download: async () => new TextEncoder().encode('outro') }), ref(), true);
  assert.equal(bad.status, 503);
});

test('código errado, rascunho, documento que não é receita e assinatura sem hash: não encontrada', async () => {
  for (const [s, r] of [
    [store(), `${id}.AAAAAAAA`],
    [store({ document: async () => doc({ status: 'DRAFT' }) }), ref()],
    [store({ document: async () => doc({ kind: 'Atestado' }) }), ref()],
    [store({ signature: async () => ({ signed_pdf_hash: null, signed_pdf_storage_path: 'c/x.pdf', signed_at: null }) }), ref()],
  ]) {
    const e = await get(s, r);
    assert.equal(e.status, 404, r);
    assert.match(e.message, /Receita não encontrada/);
  }
});

test('RCE numerada em produção usa a emissão; a de treinamento não aparece', async () => {
  const emission = (environment) => ({
    environment,
    number: '2610.6-35.000112001',
    snapshot: syntheticSnapshot(),
    signed_pdf_path: 'c/rce.pdf',
    signed_pdf_hash: sha,
    signed_at: '2026-11-29T14:00:00Z',
  });
  const prd = await (await get(store({ document: async () => doc({ status: 'DRAFT' }), emission: async () => emission('prd') }), ref())).json();
  assert.equal(prd.prescription.number, '2610.6-35.000112001');
  const hmg = await get(store({ document: async () => doc({ status: 'DRAFT' }), emission: async () => emission('hmg') }), ref());
  assert.equal(hmg.status, 404);
});

test('PDF: sem numeração o QR e o rodapé levam à conferência; com numeração o QR segue no SNCR', async () => {
  const url = verificationUrl(id);
  assert.equal(rceQrUrl('transition', null, url), url);
  assert.equal(rceQrUrl('transition', null, null), 'https://validar.iti.gov.br/');
  assert.equal(
    rceQrUrl('prd', '2610.6-35.000112001', url),
    'https://sncr.anvisa.gov.br/receita/consultar?numero=2610.6-35.000112001',
  );
  assert.equal(rceVerifyLine('transition', url), url.replace('https://', ''));
  assert.equal(rceVerifyLine('prd', url), url.replace('https://', ''));
  assert.match(rceVerifyLine('hmg', url), /treinamento/);
  assert.match(rceVerifyLine('transition', null), /validar\.iti/);
  // O endereço cabe numa linha do rodapé oficial (o PDF recusa campo que não cabe).
  for (const [env, number] of [['transition', null], ['prd', '2610.6-35.000112001']]) {
    const pdf = await rcePdf(syntheticSnapshot(), number, new Date(), env, { verifyUrl: url });
    assert.equal((await PDFDocument.load(pdf)).getPageCount(), 1);
  }
});
