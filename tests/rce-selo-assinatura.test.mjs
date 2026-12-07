// A RCE eletrônica (modelo oficial da Anvisa) sai sem o selo visual de assinatura, que cobria o QR
// de conferência do rodapé; os demais documentos mantêm o selo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawsSignatureStamp } from '../lib/sncr/policy.ts';

test('RCE no modelo oficial não recebe o selo sobre o QR', () => {
  assert.equal(drawsSignatureStamp({ kind: 'Receita', prescription_category: 'RCE' }), false);
  assert.equal(drawsSignatureStamp({ kind: 'Receita', prescription_category: null }), false);
});

test('RET, receita simples e demais documentos mantêm o selo', () => {
  assert.equal(drawsSignatureStamp({ kind: 'Receita', prescription_category: 'RET' }), true);
  assert.equal(drawsSignatureStamp({ kind: 'Receita', prescription_category: 'SIMPLES' }), true);
  assert.equal(drawsSignatureStamp({ kind: 'Atestado', prescription_category: null }), true);
});
