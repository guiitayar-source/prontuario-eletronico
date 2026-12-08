// O nome do paciente não vai à IA: sai como marcador e volta no rascunho já no servidor.
export const PATIENT_MARKER = '[PACIENTE]';
export const OMITTED_MARKER = '[OMITIDO]';

const NAME_STOPWORDS = new Set([
  'para',
  'pela',
  'pelo',
  'mais',
  'anos',
  'como',
  'esta',
  'este',
  'isso',
  'pode',
  'entre',
  'sobre',
  'desde',
  'apos',
  'após',
  'sem',
  'sob',
  'data',
  'caso',
  'uso',
  'dose',
  'dias',
  'meses',
]);

function escape(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Troca cada ocorrência dos nomes do paciente (sem diferenciar maiúsculas) pelo marcador. */
export function hidePatientNames(
  text: string,
  names: (string | null | undefined)[],
) {
  const unique = [
    ...new Set(
      names
        .map((n) => n?.trim())
        .filter((n): n is string => !!n && n.length >= 3),
    ),
  ]
    // Nomes mais longos primeiro: "Ana Maria Souza" antes de "Ana Maria".
    .sort((a, b) => b.length - a.length);
  if (!text || !unique.length) return text;
  const pattern = new RegExp(unique.map(escape).join('|'), 'giu');
  return text.replace(pattern, PATIENT_MARKER);
}

export function restorePatientName(text: string, displayName: string) {
  return text.replaceAll(PATIENT_MARKER, displayName);
}

/** Nome de arquivo sem o nome original, que muitas vezes traz o do paciente. */
export function neutralFileName(original: string) {
  const ext = /\.([a-z0-9]{1,8})$/i.exec(original)?.[1]?.toLowerCase();
  return ext ? `anexo.${ext}` : 'anexo';
}

function replaceWholeTokens(
  text: string,
  tokens: (string | null | undefined)[],
  marker: string,
) {
  const unique = [
    ...new Set(
      tokens
        .map((t) => t?.trim())
        .filter((t): t is string => {
          if (!t || t.length < 4) return false;
          const normalized = t
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
          return !NAME_STOPWORDS.has(normalized);
        }),
    ),
  ].sort((a, b) => b.length - a.length);

  if (!text || !unique.length) return text;
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${unique.map(escape).join('|')})(?![\\p{L}\\p{N}])`,
    'giu',
  );
  return text.replace(pattern, marker);
}

function replaceLiterals(
  text: string,
  values: (string | null | undefined)[],
  marker: string,
) {
  const unique = [
    ...new Set(
      values
        .map((v) => v?.trim())
        .filter((v): v is string => !!v && v.length >= 4),
    ),
  ].sort((a, b) => b.length - a.length);

  if (!text || !unique.length) return text;
  const pattern = new RegExp(unique.map(escape).join('|'), 'giu');
  return text.replace(pattern, marker);
}

function formatCpfDigits(raw: string | null | undefined): string | null {
  const digits = (raw || '').replace(/\D/g, '');
  if (digits.length !== 11) return null;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

export type DeidentifyPatientFields = {
  name?: string | null;
  social_name?: string | null;
  cpf?: string | null;
  rg?: string | null;
  phone?: string | null;
  secondary_phone?: string | null;
  email?: string | null;
  street?: string | null;
  zip_code?: string | null;
  guardian_name?: string | null;
  guardian_phone?: string | null;
  emergency_name?: string | null;
  emergency_phone?: string | null;
  insurance_number?: string | null;
};

/**
 * Remove identificadores diretos de um resumo clínico antes de enviá-lo a um modelo externo.
 * Preserva idade, gênero, datas clínicas, CIDs, doses e evoluções.
 */
export function deidentifyClinicalSummary(
  text: string,
  patient: DeidentifyPatientFields,
): string {
  if (!text) return text;

  const fullNames = [patient.name, patient.social_name];
  const nameTokens = fullNames
    .flatMap((n) => (n || '').split(/[\s,.-]+/))
    .filter(Boolean);

  let out = hidePatientNames(text, fullNames);
  out = replaceWholeTokens(out, nameTokens, PATIENT_MARKER);

  const guardianParts = [
    patient.guardian_name,
    ...(patient.guardian_name || '').split(/[\s,.-]+/),
  ];
  out = replaceLiterals(out, [patient.guardian_name], '[RESPONSÁVEL]');
  out = replaceWholeTokens(out, guardianParts, '[RESPONSÁVEL]');

  const emergencyParts = [
    patient.emergency_name,
    ...(patient.emergency_name || '').split(/[\s,.-]+/),
  ];
  out = replaceLiterals(out, [patient.emergency_name], '[CONTATO]');
  out = replaceWholeTokens(out, emergencyParts, '[CONTATO]');

  out = replaceLiterals(
    out,
    [
      patient.cpf,
      formatCpfDigits(patient.cpf),
      patient.rg,
      patient.phone,
      patient.secondary_phone,
      patient.guardian_phone,
      patient.emergency_phone,
      patient.email,
      patient.insurance_number,
      patient.street,
      patient.zip_code,
    ],
    OMITTED_MARKER,
  );

  // Padrões defensivos de CPF, e-mail e telefones brasileiros que possam constar no texto livre.
  out = out
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, OMITTED_MARKER)
    .replace(/(?<!\d)\d{11}(?!\d)/g, OMITTED_MARKER)
    .replace(/\b[^\s@]+@[^\s@]+\.[^\s@]{2,}\b/gi, OMITTED_MARKER)
    .replace(
      /(?<!\d)(?:\+?55\s?)?(?:\(\d{2}\)\s*|\b\d{2}\s+)9?\d{4}[-.\s]?\d{4}(?!\d)/g,
      OMITTED_MARKER,
    );

  return out;
}
