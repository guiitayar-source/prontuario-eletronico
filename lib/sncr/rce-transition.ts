// Server only. RCE eletrônica sem numeração SNCR no período de transição (sncrTransitionEnd):
// modelo oficial da Anvisa (rce-pdf.ts) preenchido a partir do documento, assinado com
// certificado ICP-Brasil (RDC 1.000/2025, art. 8º). Campos da Portaria 344, art. 55, na redação
// da RDC 1.000: emitente com endereço completo e telefone; paciente com nome e CPF (ou passaporte).
import type { ClinicalDocument } from '../document-fields.ts';
import {
  rceReadinessMessage,
  rceReadinessProblems,
  snapshotMedicines,
  validateRceFields,
  validateRceSnapshot,
  withRegistrationCrm,
  type RceSnapshot,
} from './rce.ts';
import { rcePdf } from './rce-pdf.ts';
import { verificationUrl } from '../prescription-verification.ts';

export function rceTransitionSnapshot(doc: ClinicalDocument): RceSnapshot {
  // CRM e UF em branco vêm do “CRM/UF e RQE” do documento (dados profissionais).
  const rceFields = doc.rce_fields
    ? withRegistrationCrm(doc.rce_fields, doc.physician_registration)
    : doc.rce_fields;
  // Tudo o que falta sai numa mensagem só, cada item dizendo onde corrigir.
  const problem = rceReadinessMessage(
    rceReadinessProblems({
      fields: rceFields,
      patientCpf: doc.patient_cpf,
      patientStreet: doc.patient_address,
      patientNumber: doc.patient_address_number,
      patientCity: doc.patient_city,
      patientState: doc.patient_state,
      officeAddress: doc.letterhead_address,
      officePhone: doc.letterhead_phone,
    }),
  );
  if (problem) throw new Error(problem);
  const f = validateRceFields(rceFields);
  const cpf = (doc.patient_cpf || '').replace(/\D/g, '');
  if (!cpf && !f.passport)
    throw new Error('RCE eletrônica: confira o passaporte do paciente (só letras, números e hífen).');
  const identifier = cpf || `Passaporte ${f.passport}`;
  return validateRceSnapshot({
    schema: 1,
    patient: {
      name: doc.patient_name,
      identifier,
      address: [
        doc.patient_address,
        `${doc.patient_city}/${doc.patient_state}`,
        doc.patient_zip_code,
      ]
        .filter(Boolean)
        .join(', '),
    },
    prescriber: {
      name: doc.physician_name,
      cpf: doc.prescriber_cpf || '',
      crm: f.crm,
      uf: f.uf,
      address: doc.letterhead_address || '',
      phone: doc.letterhead_phone || '',
    },
    ...snapshotMedicines(f),
    platform: process.env.SNCR_PLATFORM_NAME || 'PsyWrite',
  });
}

/** PDF oficial da RCE eletrônica de transição. A data impressa é a data da assinatura (art. 12). */
export async function rceTransitionPdf(doc: ClinicalDocument, issuedAt: Date) {
  return rcePdf(rceTransitionSnapshot(doc), null, issuedAt, 'transition', {
    verifyUrl: verificationUrl(doc.id),
  });
}
