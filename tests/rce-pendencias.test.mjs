// RCE eletrônica sem numeração: o que falta (campos do modelo, cadastro do paciente, dados
// profissionais) aparece de uma vez, com o lugar de corrigir, na tela e no servidor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  crmFromRegistration,
  rceReadinessMessage,
  rceReadinessProblems,
  withRegistrationCrm,
} from '../lib/sncr/rce.ts';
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

test('CRM e UF saem do “CRM/UF e RQE” dos dados profissionais', () => {
  assert.deepEqual(crmFromRegistration('CRM/SP 123456 | RQE 7890'), { crm: '123456', uf: 'SP' });
  assert.deepEqual(crmFromRegistration('Psiquiatra · CRM 000000/SP · RQE 00000'), { crm: '000000', uf: 'SP' });
  assert.deepEqual(crmFromRegistration('CRM-RJ 52.123'), { crm: '52123', uf: 'RJ' });
  assert.deepEqual(crmFromRegistration('CRM nº 98765 MG'), { crm: '98765', uf: 'MG' });
  assert.equal(crmFromRegistration('RQE 123'), null);
  assert.equal(crmFromRegistration('CRM/XX 123'), null);
  assert.equal(crmFromRegistration(''), null);
});

test('CRM e UF em branco são completados; o que foi digitado prevalece', () => {
  const blank = { ...fields, crm: '', uf: '' };
  assert.deepEqual(rceReadinessProblems({ ...ready, fields: blank, registration: 'CRM/SP 123456 | RQE 1' }), []);
  const typed = withRegistrationCrm({ ...fields, crm: '111', uf: 'RJ' }, 'CRM/SP 123456');
  assert.equal(typed.crm, '111');
  assert.equal(typed.uf, 'RJ');
});

test('sem CRM em lugar nenhum, a mensagem diz quais campos preencher', () => {
  const [p] = rceReadinessProblems({ ...ready, fields: { ...fields, crm: '', uf: '' }, registration: 'RQE 1' });
  assert.match(p, /Preencha “Seu CRM” \(só os números\) e a “UF” do seu conselho/);
});

test('servidor usa o CRM dos dados profissionais do documento', () => {
  const snap = rceTransitionSnapshot({
    id: '00000000-0000-4000-8000-000000000002',
    kind: 'Receita',
    patient_name: 'Paciente Sintetico',
    physician_name: 'Dra. Ficticia',
    physician_registration: 'CRM/SP 123456 | RQE 1',
    rce_fields: { ...fields, crm: '', uf: '' },
    patient_cpf: '111.444.777-35',
    patient_address: 'Rua Ficticia',
    patient_address_number: '10',
    patient_city: 'Cidade',
    patient_state: 'SP',
    letterhead_address: 'Rua do Consultorio, 1',
    letterhead_phone: '(11) 0000-0000',
    prescriber_cpf: '11144477735',
  });
  assert.equal(snap.prescriber.crm, '123456');
  assert.equal(snap.prescriber.uf, 'SP');
});
