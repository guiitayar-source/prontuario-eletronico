// RCE sem numeração a partir do texto livre: os itens numerados viram os campos do modelo oficial,
// para o médico conferir antes de assinar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { porExtenso, rceFieldsFromText, rceMedicinesBlank, rceMedicinesFromText } from '../lib/sncr/rce-text.ts';
import { emptyRceFields, validateRceFields } from '../lib/sncr/rce.ts';

test('item do jeito que se escreve a receita vira os cinco campos', () => {
  const [m] = rceMedicinesFromText(
    'Via de administração: Uso oral\n\n1) Substancia ficticia 40mg ________________30 comp\n01 comp no jantar',
  );
  assert.deepEqual(m, {
    medicine: 'Substancia ficticia',
    concentration: '40mg',
    pharmaceuticalForm: 'Comprimido',
    quantity: '30 (trinta) comprimidos',
    dosage: '01 comp no jantar',
  });
});

test('até 3 itens; cápsulas, gotas e unidades diferentes', () => {
  const ms = rceMedicinesFromText(
    '1) Ficticio A xl 300 mg ___ 60 comp\n1 comp cedo\n2) Ficticio B 20 mg ___ 28 caps\n1 caps\n3) Ficticio C 2,5 mg/ml ___ 1 fr\n10 gotas à noite\n4) Ficticio D 1 mg __ 10 comp\nx',
  );
  assert.equal(ms.length, 3);
  assert.equal(ms[0].medicine, 'Ficticio A xl');
  assert.equal(ms[1].pharmaceuticalForm, 'Cápsula');
  assert.equal(ms[1].quantity, '28 (vinte e oito) cápsulas');
  assert.equal(ms[2].concentration, '2,5 mg/ml');
  assert.equal(ms[2].pharmaceuticalForm, 'Solução oral (gotas)');
  assert.equal(ms[2].quantity, '1 (um) frasco');
});

test('texto sem itens numerados não propõe nada', () => {
  assert.deepEqual(rceMedicinesFromText('Uso oral\nTomar conforme orientação'), []);
  assert.equal(rceFieldsFromText(null, 'texto livre'), null);
});

test('campos propostos passam na validação e mantêm CRM/UF digitados', () => {
  const f = rceFieldsFromText(
    { ...emptyRceFields(), crm: '123456', uf: 'SP' },
    '1) Ficticio 10 mg ___ 30 comp\n1 comp à noite\n2) Outro 5 mg ___ 30 comp\n1 comp cedo',
  );
  assert.equal(f.crm, '123456');
  assert.equal(f.extra.length, 1);
  assert.doesNotThrow(() => validateRceFields(f));
  assert.equal(rceMedicinesBlank(f), false);
  assert.equal(rceMedicinesBlank({ ...emptyRceFields(), crm: '1', uf: 'SP' }), true);
});

test('quantidade por extenso', () => {
  assert.deepEqual([1, 15, 21, 30, 60, 100, 120, 999].map(porExtenso), [
    'um', 'quinze', 'vinte e um', 'trinta', 'sessenta', 'cem', 'cento e vinte', 'novecentos e noventa e nove',
  ]);
  assert.equal(porExtenso(0), '');
});

test('modelo vazio e orientações gerais não viram medicamento nem posologia', () => {
  assert.deepEqual(
    rceMedicinesFromText(
      'Via de administração: Uso oral\n\n1) [Medicamento, forma farmacêutica e concentração] — [Quantidade]\n   Tomar [dose]\n\nOrientações gerais:\n[Instruções]',
    ),
    [],
  );
  const [m] = rceMedicinesFromText('1) Ficticio 10 mg ___ 30 comp\n1 comp à noite\n\nOrientações gerais:\nRetorno em 30 dias');
  assert.equal(m.dosage, '1 comp à noite');
});
