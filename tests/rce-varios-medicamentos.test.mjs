// RCE com até 3 medicamentos (Portaria 344/98, mantida pela RDC 1.000/2025): cada medicamento
// ocupa a(s) sua(s) página(s) do modelo oficial, com o mesmo número; notificações seguem com uma
// substância. RCE de um medicamento mantém o mesmo snapshot (e o mesmo hash) de antes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import {
  RCE_MAX_MEDICINES,
  rceClinicalText,
  snapshotMedicines,
  validateRceFields,
  validateRceSnapshot,
} from '../lib/sncr/rce.ts';
import { rcePdf } from '../lib/sncr/rce-pdf.ts';
import { rceSnapshotHash } from '../lib/sncr/rce-workflow.ts';
import { syntheticSnapshot } from './helpers/sncr-rce-db.mjs';

const med = (n) => ({
  medicine: `Substancia ficticia ${n}`,
  concentration: `${n}0 mg`,
  pharmaceuticalForm: 'Comprimido',
  quantity: '30 (trinta) comprimidos',
  dosage: `Tomar ${n} comprimido(s) ao dia.`,
});
const fields = (extra) => ({ crm: '000001', uf: 'SP', passport: '', ...med(1), ...(extra ? { extra } : {}) });

test('o limite é de 3 medicamentos por RCE', () => {
  assert.equal(RCE_MAX_MEDICINES, 3);
  assert.equal(validateRceFields(fields([med(2), med(3)])).extra.length, 2);
  assert.throws(() => validateRceFields(fields([med(2), med(3), med(4)])), /até 3 medicamentos/);
});

test('um medicamento só: sem campo extra e com as mensagens de antes', () => {
  assert.equal('extra' in validateRceFields(fields()), false);
  assert.equal('extra' in validateRceFields(fields([])), false);
  assert.throws(() => validateRceFields({ ...fields(), dosage: '' }), /Confira a posologia\./);
});

test('campo faltando no 2º medicamento diz qual é', () => {
  assert.throws(
    () => validateRceFields(fields([{ ...med(2), quantity: '' }])),
    /Confira a quantidade do 2º medicamento\./,
  );
});

test('snapshot de um medicamento continua igual (mesmo hash das emissões antigas)', () => {
  const s = syntheticSnapshot();
  const before = rceSnapshotHash(s);
  const again = validateRceSnapshot(s);
  assert.equal('additionalMedicines' in again, false);
  assert.equal(rceSnapshotHash(again), before);
});

test('snapshot com 3 medicamentos guarda os 2 seguintes; notificação recusa', () => {
  const extra = snapshotMedicines(validateRceFields(fields([med(2), med(3)])));
  const s = validateRceSnapshot({ ...syntheticSnapshot(), ...extra });
  assert.deepEqual(
    s.additionalMedicines.map((m) => m.name),
    ['Substancia ficticia 2', 'Substancia ficticia 3'],
  );
  assert.throws(
    () => validateRceSnapshot({ ...syntheticSnapshot(), category: 'NRB', ...extra }),
    /uma substância por notificação/,
  );
});

test('PDF: uma página do modelo oficial por medicamento, todas com o mesmo número', async () => {
  const s = validateRceSnapshot({
    ...syntheticSnapshot(),
    ...snapshotMedicines(validateRceFields(fields([med(2), med(3)]))),
  });
  for (const [environment, number] of [
    ['transition', null],
    ['prd', '2610.6-35.000112001'],
  ]) {
    const pdf = await PDFDocument.load(await rcePdf(s, number, new Date(), environment));
    assert.equal(pdf.getPageCount(), 3);
  }
});

test('texto do prontuário numera os itens na ordem da receita', () => {
  assert.equal(
    rceClinicalText(fields([med(2)])),
    '1) Substancia ficticia 1 10 mg · Comprimido · Quantidade: 30 (trinta) comprimidos\nPosologia: Tomar 1 comprimido(s) ao dia.\n\n' +
      '2) Substancia ficticia 2 20 mg · Comprimido · Quantidade: 30 (trinta) comprimidos\nPosologia: Tomar 2 comprimido(s) ao dia.',
  );
});
