import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  deidentifyClinicalSummary,
  hidePatientNames,
  neutralFileName,
  OMITTED_MARKER,
  PATIENT_MARKER,
  restorePatientName,
} from '../lib/ai/pseudonymize.ts';

test('troca nome civil e social pelo marcador, sem diferenciar maiúsculas', () => {
  const text =
    'Ana Maria Souza veio acompanhada. ANA MARIA SOUZA relata melhora; Aninha prefere ser chamada assim.';
  assert.equal(
    hidePatientNames(text, ['Ana Maria Souza', 'Aninha']),
    `${PATIENT_MARKER} veio acompanhada. ${PATIENT_MARKER} relata melhora; ${PATIENT_MARKER} prefere ser chamada assim.`,
  );
});

test('nome mais longo vence e caracteres especiais não quebram a busca', () => {
  assert.equal(
    hidePatientNames('Ana Maria Souza (Ana Maria) — J. Silva+', [
      'Ana Maria',
      'Ana Maria Souza',
      'J. Silva+',
    ]),
    `${PATIENT_MARKER} (${PATIENT_MARKER}) — ${PATIENT_MARKER}`,
  );
});

test('ignora nomes vazios ou curtos demais', () => {
  assert.equal(
    hidePatientNames('Texto da consulta', ['', null, undefined, 'Al']),
    'Texto da consulta',
  );
});

test('o rascunho volta com o nome que o médico vê', () => {
  assert.equal(
    restorePatientName(
      `Atesto que ${PATIENT_MARKER} esteve em consulta.`,
      'Ana',
    ),
    'Atesto que Ana esteve em consulta.',
  );
});

test('arquivo enviado à IA não leva o nome original', () => {
  assert.equal(neutralFileName('Hemograma Ana Maria Souza.PDF'), 'anexo.pdf');
  assert.equal(neutralFileName('foto'), 'anexo');
});

test('deidentifyClinicalSummary remove nome, partes do nome, documentos e contatos preservando clínica e datas', () => {
  const summary = [
    'Maria Aparecida Oliveira (Mari), 42 anos, feminino.',
    'CPF 123.456.789-00, telefone (15) 99876-5432, e-mail maria@exemplo.com.',
    'Reside na Rua das Flores, 120. Responsável: João Oliveira.',
    'Em 15/10/2026: CID-10 F33, em uso de Mirtazapina 15 mg (0-0-1) e Carbonato de lítio 300 mg.',
  ].join('\n');

  const clean = deidentifyClinicalSummary(summary, {
    name: 'Maria Aparecida Oliveira',
    social_name: 'Mari',
    cpf: '12345678900',
    phone: '(15) 99876-5432',
    email: 'maria@exemplo.com',
    street: 'Rua das Flores, 120',
    guardian_name: 'João Oliveira',
  });

  assert.doesNotMatch(clean, /Maria|Aparecida|Oliveira|Mari\b|João|123\.456|99876|maria@|Rua das Flores/);
  assert.match(clean, new RegExp(PATIENT_MARKER.replace(/[[\]]/g, '\\$&')));
  assert.match(clean, new RegExp(OMITTED_MARKER.replace(/[[\]]/g, '\\$&')));
  assert.match(clean, /42 anos, feminino/);
  assert.match(clean, /15\/10\/2026: CID-10 F33, em uso de Mirtazapina 15 mg \(0-0-1\) e Carbonato de lítio 300 mg\./);
});
