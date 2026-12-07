import { validCpf } from '../patient-fields.ts';
import { ufs, validateNumberingInput } from './client.ts';

/** Um medicamento da RCE, como o formulário guarda. */
export type RceMedicineFields = {
  medicine: string;
  concentration: string;
  pharmaceuticalForm: string;
  quantity: string;
  dosage: string;
};
// A RCE aceita até 3 substâncias (Portaria 344/98, mantida pela RDC 1.000/2025, art. 20; ver
// docs/auditorias/sncr/CHECKLIST-DEPLOY.md). Notificações A e B: uma substância por notificação.
export const RCE_MAX_MEDICINES = 3;
/** O 1º medicamento fica nos campos de cima (formato antigo); os demais, em `extra`. */
export type RceFields = RceMedicineFields & {
  crm: string;
  uf: string;
  passport: string;
  extra?: RceMedicineFields[];
};
export const emptyRceMedicine = (): RceMedicineFields => ({
  medicine: '',
  concentration: '',
  pharmaceuticalForm: '',
  quantity: '',
  dosage: '',
});
export const emptyRceFields = (): RceFields => ({
  crm: '',
  uf: '',
  passport: '',
  medicine: '',
  concentration: '',
  pharmaceuticalForm: '',
  quantity: '',
  dosage: '',
});
// Receituários emitidos pelo passo a passo com numeração SNCR: RCE (lote gerado pelo SNCR) e
// Notificações de Receita A e B (números autorizados antes pela Vigilância Sanitária).
// B2, retinoides e talidomida têm modelos e termos próprios e seguem fora.
export const numberedCategories = ['RCE', 'NRA', 'NRB'] as const;
export type NumberedCategory = (typeof numberedCategories)[number];
export const isNumberedCategory = (v: unknown): v is NumberedCategory =>
  typeof v === 'string' && (numberedCategories as readonly string[]).includes(v);
/** Categoria do documento como receituário numerado; legado sem categoria é RCE. */
export const numberedCategoryOf = (value: unknown): NumberedCategory =>
  isNumberedCategory(value || 'RCE') ? ((value || 'RCE') as NumberedCategory) : 'RCE';
export const numberedLabels: Record<
  NumberedCategory,
  { short: string; full: string }
> = {
  RCE: { short: 'RCE', full: 'Receita de Controle Especial' },
  NRA: { short: 'Notificação A', full: 'Notificação de Receita A' },
  NRB: { short: 'Notificação B', full: 'Notificação de Receita B' },
};
export type RceSnapshot = {
  schema: 1;
  // Ausente na RCE: mantém o hash das emissões gravadas antes das notificações.
  category?: 'NRA' | 'NRB';
  patient: { name: string; identifier: string; address: string };
  prescriber: {
    name: string;
    cpf: string;
    crm: string;
    uf: string;
    address: string;
    phone: string;
  };
  medicine: RceSnapshotMedicine;
  // 2º e 3º medicamentos da RCE. Ausente com um só: mantém o hash das emissões anteriores.
  additionalMedicines?: RceSnapshotMedicine[];
  platform: string;
};
export type RceSnapshotMedicine = {
  name: string;
  concentration: string;
  pharmaceuticalForm: string;
  quantity: string;
  dosage: string;
};
const toSnapshotMedicine = (m: RceMedicineFields): RceSnapshotMedicine => ({
  name: m.medicine,
  concentration: m.concentration,
  pharmaceuticalForm: m.pharmaceuticalForm,
  quantity: m.quantity,
  dosage: m.dosage,
});
const fromSnapshotMedicine = (m: Partial<RceSnapshotMedicine> | undefined) => ({
  medicine: m?.name as string,
  concentration: m?.concentration as string,
  pharmaceuticalForm: m?.pharmaceuticalForm as string,
  quantity: m?.quantity as string,
  dosage: m?.dosage as string,
});
/** Medicamentos dos campos no formato do snapshot (o 1º e, se houver, os demais). */
export function snapshotMedicines(f: RceFields): Pick<RceSnapshot, 'medicine' | 'additionalMedicines'> {
  return {
    medicine: toSnapshotMedicine(f),
    ...(f.extra?.length ? { additionalMedicines: f.extra.map(toSnapshotMedicine) } : {}),
  };
}
/** Todos os medicamentos do snapshot, na ordem da receita. */
export const allSnapshotMedicines = (s: RceSnapshot): RceSnapshotMedicine[] => [
  s.medicine,
  ...(s.additionalMedicines || []),
];
function required(v: unknown, label: string, max: number) {
  if (typeof v !== 'string' || !v.trim() || v.length > max || /[<>]/.test(v))
    throw new Error(`Confira ${label}.`);
  return v.trim().normalize('NFC');
}
function validateMedicine(v: Partial<RceMedicineFields> | null | undefined, n: number): RceMedicineFields {
  // "do 2º medicamento" só quando há mais de um; o 1º mantém as mensagens de antes.
  const of = (label: string) => (n > 1 ? `${label} do ${n}º medicamento` : label);
  return {
    medicine: required(v?.medicine, of('o nome do medicamento'), 200),
    concentration: required(v?.concentration, of('a concentração'), 100),
    pharmaceuticalForm: required(v?.pharmaceuticalForm, of('a forma farmacêutica'), 100),
    quantity: required(v?.quantity, of('a quantidade'), 120),
    dosage: required(v?.dosage, of('a posologia'), 10000),
  };
}
function validateExtra(value: unknown): RceMedicineFields[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > RCE_MAX_MEDICINES - 1)
    throw new Error(`A RCE aceita até ${RCE_MAX_MEDICINES} medicamentos.`);
  return value.map((m, i) => validateMedicine(m, i + 2));
}
/** Todos os medicamentos da RCE, na ordem da receita. */
export const rceMedicines = (f: RceFields): RceMedicineFields[] => [f, ...(f.extra || [])];
export function validateRceFields(value: unknown): RceFields {
  const v = value as RceFields | null;
  if (!v) throw new Error('Preencha a RCE.');
  let identity;
  try {
    identity = validateNumberingInput({
      category: 'RCE',
      conselho: 'CRM',
      documento: typeof v.crm === 'string' ? v.crm.replace(/\D/g, '') : v.crm,
      uf: typeof v.uf === 'string' ? v.uf.trim().toUpperCase() : v.uf,
    });
  } catch {
    throw new Error('Preencha “Seu CRM” (só os números) e a “UF” do seu conselho.');
  }
  const extra = validateExtra(v.extra);
  return {
    crm: identity.documento,
    uf: identity.uf,
    passport:
      typeof v.passport === 'string' && /^[A-Za-z0-9 -]{0,30}$/.test(v.passport)
        ? v.passport.trim()
        : '',
    ...validateMedicine(v, 1),
    ...(extra.length ? { extra } : {}),
  };
}
/**
 * CRM e UF do texto “CRM/UF e RQE” dos dados profissionais ("CRM/SP 123456 | RQE 1",
 * "Psiquiatra · CRM 123456/SP"). Nulo quando o texto não traz os dois.
 */
export function crmFromRegistration(text: string | null | undefined): { crm: string; uf: string } | null {
  const t = (text || '').toUpperCase();
  const ufFirst = t.match(/\bCRM\s*[-/:]?\s*([A-Z]{2})\s*[-/:]?\s*(\d[\d.]*)/);
  const numberFirst = t.match(/\bCRM\s*[-/:]?\s*(?:N[º°O.]*\s*)?(\d[\d.]*)\s*[-/:]?\s*([A-Z]{2})\b/);
  const found = ufFirst
    ? { uf: ufFirst[1], crm: ufFirst[2] }
    : numberFirst
      ? { uf: numberFirst[2], crm: numberFirst[1] }
      : null;
  if (!found) return null;
  const crm = found.crm.replace(/\D/g, '');
  return ufs.has(found.uf) && /^\d{1,15}$/.test(crm) ? { crm, uf: found.uf } : null;
}
/** Completa CRM e UF vazios da RCE com os dos dados profissionais; o que foi digitado prevalece. */
export function withRegistrationCrm<T extends { crm?: string; uf?: string }>(
  fields: T,
  registration: string | null | undefined,
): T {
  if (fields.crm?.trim() && fields.uf?.trim()) return fields;
  const found = crmFromRegistration(registration);
  if (!found) return fields;
  return { ...fields, crm: fields.crm?.trim() || found.crm, uf: fields.uf?.trim() || found.uf };
}
/** O que a RCE eletrônica sem numeração precisa, além do texto. Mesma conferência na tela e no servidor. */
export type RceReadinessInput = {
  fields: unknown;
  /** “CRM/UF e RQE” dos dados profissionais: completa CRM e UF vazios. */
  registration?: string | null;
  patientCpf?: string | null;
  patientStreet?: string | null;
  patientNumber?: string | null;
  patientCity?: string | null;
  patientState?: string | null;
  officeAddress?: string | null;
  officePhone?: string | null;
};
/**
 * Lista tudo o que falta de uma vez (campos da RCE, cadastro do paciente, dados profissionais),
 * cada item dizendo onde corrigir. Vazia quando a RCE pode ir para a assinatura.
 */
export function rceReadinessProblems(input: RceReadinessInput): string[] {
  const out: string[] = [];
  const has = (v?: string | null) => !!v?.trim();
  if (!input.fields)
    out.push(
      'preencha os campos de “Dados da RCE eletrônica”, abaixo do texto da receita (CRM/UF e, para cada medicamento, nome, concentração, forma farmacêutica, quantidade e posologia; até 3 por receita). O texto livre não vai para o modelo oficial',
    );
  else
    try {
      validateRceFields(withRegistrationCrm(input.fields as RceFields, input.registration));
    } catch (err) {
      out.push(`em “Dados da RCE eletrônica”, abaixo do texto: ${(err as Error).message.replace(/\.$/, '')}`);
    }
  const passport = (input.fields as { passport?: unknown } | null)?.passport;
  if (!(input.patientCpf || '').replace(/\D/g, '') && !(typeof passport === 'string' && passport.trim()))
    out.push('informe o CPF do paciente no cadastro (ou o passaporte, se estrangeiro)');
  const missingAddress = [
    !has(input.patientStreet) && 'logradouro',
    !has(input.patientNumber) && 'número',
    !has(input.patientCity) && 'cidade',
    !has(input.patientState) && 'UF',
  ].filter(Boolean);
  if (missingAddress.length)
    out.push(
      `complete logradouro, número, cidade e UF do paciente no cadastro (falta: ${missingAddress.join(', ')})`,
    );
  const missingOffice = [
    !has(input.officeAddress) && 'endereço',
    !has(input.officePhone) && 'telefone',
  ].filter(Boolean);
  if (missingOffice.length)
    out.push(
      `informe endereço completo e telefone do consultório em Ajustes › Meus dados profissionais (falta: ${missingOffice.join(' e ')})`,
    );
  return out;
}
/** Junta os problemas numa frase só, para a tela e para o erro do servidor. */
export function rceReadinessMessage(problems: string[]) {
  if (!problems.length) return '';
  if (problems.length === 1) return `RCE eletrônica: ${problems[0]}.`;
  return `RCE eletrônica: antes de assinar, ${problems.map((p, i) => `${i + 1}) ${p}`).join('; ')}.`;
}
export function rceClinicalText(fields: RceMedicineFields & { extra?: RceMedicineFields[] }) {
  // Same layout as the handwritten prescriptions: one item line, then the dosage.
  return [fields, ...(fields.extra || [])]
    .map(
      (m, i) =>
        `${i + 1}) ${m.medicine} ${m.concentration} · ${m.pharmaceuticalForm} · Quantidade: ${m.quantity}\nPosologia: ${m.dosage}`,
    )
    .join('\n\n');
}
export const snapshotCategory = (s: Pick<RceSnapshot, 'category'>): NumberedCategory =>
  s.category ?? 'RCE';
export function validateRceSnapshot(v: RceSnapshot): RceSnapshot {
  if (v?.schema !== 1) throw new Error('Versão da RCE inválida.');
  if (v.category !== undefined && v.category !== 'NRA' && v.category !== 'NRB')
    throw new Error('Tipo de receituário inválido.');
  if (v.category && v.additionalMedicines !== undefined)
    throw new Error('A Notificação de Receita leva uma substância por notificação.');
  if (v.additionalMedicines !== undefined && (!Array.isArray(v.additionalMedicines) || !v.additionalMedicines.length))
    throw new Error('Confira os medicamentos da RCE.');
  const fields = validateRceFields({
    crm: v.prescriber?.crm,
    uf: v.prescriber?.uf,
    passport: '',
    ...fromSnapshotMedicine(v.medicine),
    extra: v.additionalMedicines?.map(fromSnapshotMedicine),
  });
  if (!validCpf(v.prescriber?.cpf || ''))
    throw new Error(
      'Conecte seu certificado Bird ID ou VIDaaS para vincular o CPF do prescritor.',
    );
  const identifier = required(
    v.patient?.identifier,
    'o CPF ou passaporte do paciente',
    40,
  );
  if (
    !validCpf(identifier) &&
    !/^Passaporte [A-Za-z0-9][A-Za-z0-9 -]{0,29}$/.test(identifier)
  )
    throw new Error('Confira o CPF ou passaporte do paciente.');
  return {
    schema: 1,
    ...(v.category ? { category: v.category } : {}),
    patient: {
      name: required(v.patient?.name, 'o nome do paciente', 180),
      identifier,
      address: required(
        v.patient?.address,
        'o endereço completo do paciente',
        350,
      ),
    },
    prescriber: {
      name: required(v.prescriber?.name, 'o nome profissional', 180),
      cpf: v.prescriber.cpf,
      crm: fields.crm,
      uf: fields.uf,
      address: required(v.prescriber?.address, 'o endereço profissional', 350),
      phone: required(v.prescriber?.phone, 'o telefone profissional', 80),
    },
    ...snapshotMedicines(fields),
    platform: required(v.platform, 'a identificação da plataforma', 180),
  };
}
export const rceStateLabels: Record<string, string> = {
  AWAITING_REVIEW:
    'Número reservado. Revise o PDF e confira o vínculo no SNCR antes de assinar.',
  PREPARING: 'Preparando o documento para assinatura.',
  SIGNING: 'Assinatura em andamento. Aguarde; não solicite outro número.',
  SIGNATURE_UNCERTAIN:
    'A assinatura precisa de conferência. O número foi preservado e não será reutilizado.',
  FINALIZING: 'Assinatura recebida. A recuperação do arquivo está pendente.',
  SIGNED:
    'RCE de teste assinada. Original disponível para baixar; sem validade para dispensação.',
  BLOCKED:
    'A verificação do documento falhou. O número foi bloqueado para impedir reutilização.',
  CANCELLED: 'Preparação descartada. O número não será reutilizado.',
};
/** Estado da emissão com o nome do receituário e o ambiente certos. */
export function numberedStateLabel(
  state: string,
  category: NumberedCategory = 'RCE',
  environment: 'hmg' | 'prd' = 'hmg',
) {
  if (state !== 'SIGNED') return rceStateLabels[state] || state;
  const name = numberedLabels[category].short;
  return environment === 'prd'
    ? `${name} assinada. Original disponível para baixar e entregar ao paciente.`
    : `${name} de teste assinada. Original disponível para baixar; sem validade para dispensação.`;
}
