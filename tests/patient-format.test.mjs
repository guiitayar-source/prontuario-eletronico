import test from 'node:test';
import assert from 'node:assert/strict';
import { formatBrazilPhone, formatCep } from '../lib/patient-fields.ts';

test('formatBrazilPhone formata celular (11 dígitos) e fixo (10 dígitos) ao digitar', () => {
  assert.equal(formatBrazilPhone(''), '');
  assert.equal(formatBrazilPhone('11'), '(11');
  assert.equal(formatBrazilPhone('119924'), '(11) 9924');
  assert.equal(formatBrazilPhone('1133334444'), '(11) 3333-4444');
  assert.equal(formatBrazilPhone('15992408179'), '(15) 99240-8179');
  assert.equal(formatBrazilPhone('(15) 99240-8179999'), '(15) 99240-8179');
  // Número internacional mantém o formato digitado
  assert.equal(formatBrazilPhone('+55 11 99999-0000'), '+55 11 99999-0000');
});

test('formatCep formata 8 dígitos como 00000-000', () => {
  assert.equal(formatCep(''), '');
  assert.equal(formatCep('01310'), '01310');
  assert.equal(formatCep('01310100'), '01310-100');
  assert.equal(formatCep('01310-10099'), '01310-100');
});
