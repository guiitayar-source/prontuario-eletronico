// Sugestão de fichas duplicadas (lib/patient-duplicates.ts), só com dados sintéticos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  comparePatients,
  findDuplicates,
  nameTokens,
} from '../lib/patient-duplicates.ts';

test('nome sem acento, sem caixa e sem partículas', () => {
  assert.deepEqual(nameTokens('  Júlia  DE Assunção dos Santos '), [
    'julia',
    'assuncao',
    'santos',
  ]);
});

test('nome incompleto da importação aparece como nome contido', () => {
  assert.deepEqual(
    comparePatients(
      { id: '1', name: 'Ana Ficticia Souza' },
      { id: '2', name: 'Ana Souza' },
    ),
    ['nome-contido'],
  );
});

test('mesmo nome, com e sem acento, e mesmo nascimento', () => {
  assert.deepEqual(
    comparePatients(
      { id: '1', name: 'Tânia Exemplo', dob: '1980-02-03' },
      { id: '2', name: 'tania exemplo', dob: '1980-02-03' },
    ),
    ['nome', 'nascimento'],
  );
});

test('homônimos com nascimentos diferentes não são sugeridos', () => {
  assert.deepEqual(
    comparePatients(
      { id: '1', name: 'José Teste', dob: '1970-01-01' },
      { id: '2', name: 'Jose Teste', dob: '1999-09-09' },
    ),
    [],
  );
});

test('CPF igual vale mesmo com nome diferente; telefone compara os 8 últimos dígitos', () => {
  assert.deepEqual(
    comparePatients(
      { id: '1', name: 'Bia Sintética', cpf: '529.982.247-25' },
      { id: '2', name: 'Beatriz S.', cpf: '52998224725' },
    ),
    ['cpf'],
  );
  assert.deepEqual(
    comparePatients(
      { id: '1', name: 'Caio Um', phone: '+55 (11) 98888-7777' },
      { id: '2', name: 'Caio Dois', phone: '8888-7777' },
    ),
    ['telefone'],
  );
});

test('só o primeiro nome igual não basta', () => {
  assert.deepEqual(
    comparePatients(
      { id: '1', name: 'Maria Alfa' },
      { id: '2', name: 'Maria Beta' },
    ),
    [],
  );
  assert.deepEqual(
    comparePatients(
      { id: '1', name: 'Maria' },
      { id: '2', name: 'Maria Beta' },
    ),
    [],
  );
});

test('lista ordena pelo sinal mais forte e não repete pares', () => {
  const pairs = findDuplicates([
    { id: 'p1', name: 'Ana Souza' },
    { id: 'p2', name: 'Ana Ficticia Souza' },
    { id: 'p3', name: 'Ana Souza', dob: '1990-01-01', cpf: '52998224725' },
    { id: 'p4', name: 'Outra Pessoa', cpf: '52998224725' },
    { id: 'p5', name: 'Bruno Sozinho' },
  ]);
  assert.deepEqual(pairs[0], { a: 'p3', b: 'p4', reasons: ['cpf'], score: 10 });
  assert.equal(new Set(pairs.map((p) => p.a + p.b)).size, pairs.length);
  assert.ok(
    pairs.some(
      (p) => p.a === 'p1' && p.b === 'p3' && p.reasons.includes('nome'),
    ),
  );
  assert.ok(!pairs.some((p) => p.a === 'p5' || p.b === 'p5'));
});
