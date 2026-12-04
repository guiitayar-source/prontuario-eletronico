// RCE eletrônica sem numeração: o que falta (campos do modelo, cadastro do paciente, dados
// profissionais) aparece de uma vez, com o lugar de corrigir, na tela e no servidor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rceReadinessMessage, rceReadinessProblems } from '../lib/sncr/rce.ts';
import { rceTransitionSnapshot } from '../lib/sncr/rce-transition.ts';

const fields = {
  crm: '123456',
  uf: 'SP',
  passport: '',
  medicine: 'Substancia ficticia',
  concentration: '10 mg',
  pharmaceuticalForm: 'Comprimido',
  quantity: '30 (trinta) comprimidos',
  dosage: 'Tomar 1 comprimido ao dia.',
};
const ready = {
  fields,
  patientCpf: '111.444.777-35',
  patientStreet: 'Rua Ficticia, nº 10',
  patientNumber: '10',
  patientCity: 'Cidade',
  patientState: 'SP',
  officeAddress: 'Rua do Consultorio, 1 - Centro',
  officePhone: '(11) 0000-0000',
};

test('nada falta: lista vazia e mensagem vazia', () => {
  assert.deepEqual(rceReadinessProblems(ready), []);
  assert.equal(rceReadinessMessage([]), '');
});

test('dados profissionais sem telefone: diz onde corrigir e o que falta', () => {
  const msg = rceReadinessMessage(rceReadinessProblems({ ...ready, officePhone: ' ' }));
  assert.match(msg, /endereço completo e telefone do consultório em Ajustes › Meus dados profissionais/);
  assert.match(msg, /falta: telefone\)/);
});

test('várias pendências saem numeradas numa mensagem só', () => {
  const msg = rceReadinessMessage(
    rceReadinessProblems({ ...ready, patientCpf: '', patientNumber: '', officeAddress: '', officePhone: '' }),
  );
  assert.match(msg, /^RCE eletrônica: antes de assinar, 1\) informe o CPF do paciente/);
  assert.match(msg, /2\) complete logradouro, número, cidade e UF do paciente no cadastro \(falta: número\)/);
  assert.match(msg, /3\) informe endereço completo e telefone .* \(falta: endereço e telefone\)\.$/);
});

test('passaporte dispensa o CPF', () => {
  assert.deepEqual(
    rceReadinessProblems({ ...ready, patientCpf: '', fields: { ...fields, passport: 'AB123456' } }),
    [],
  );
});

test('campo do medicamento faltando aponta para “Dados da RCE eletrônica”', () => {
  const [p] = rceReadinessProblems({ ...ready, fields: { ...fields, dosage: '' } });
  assert.match(p, /^em “Dados da RCE eletrônica”, abaixo do texto: /);
});

test('servidor recusa com a mesma lista completa', () => {
  const doc = {
    id: '00000000-0000-4000-8000-000000000001',
    kind: 'Receita',
    patient_name: 'Paciente Sintetico',
    physician_name: 'Dra. Ficticia',
    rce_fields: fields,
    patient_cpf: '',
    patient_address: 'Rua Ficticia',
    patient_address_number: '10',
    patient_city: 'Cidade',
    patient_state: 'SP',
    letterhead_address: '',
    letterhead_phone: '(11) 0000-0000',
  };
  assert.throws(
    () => rceTransitionSnapshot(doc),
    /1\) informe o CPF do paciente.*2\) informe endereço completo e telefone do consultório em Ajustes › Meus dados profissionais \(falta: endereço\)/,
  );
});
