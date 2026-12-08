import { patientGroup } from './patients.ts';
import {
  isAllowedToolName,
  type ClinicalAssistantToolName,
} from '../clinical-assistant/tools.ts';
import { documentKinds } from '../document-fields.ts';
import {
  activeExamResults,
  normalizeExamSearch,
  type ExamDefinition,
  type ExamResult,
} from '../exams.ts';
import { age } from '../patient-fields.ts';
import { assertFeature } from './features.ts';
import {
  assertClinicalRole,
  check,
  handle,
  HttpError,
  json,
  type Context,
} from './server.ts';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const IMPORT_KINDS = new Set([
  'consultation',
  'condition',
  'medication',
  'allergy',
  'prescription',
  'document',
]);
const NON_PRESCRIPTION_KINDS = new Set(
  documentKinds.filter((kind) => kind !== 'Receita'),
);

function normalizeSearch(value: string): string {
  return normalizeExamSearch(value);
}

function toSpIsoDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (ISO_DATE_REGEX.test(raw)) return raw;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
  }).format(parsed);
}

function toBrDate(raw: string | null | undefined): string | null {
  const iso = toSpIsoDate(raw);
  if (!iso) return null;
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function parseOptionalIsoDate(
  value: unknown,
  label: string,
): string | undefined {
  if (value == null || value === '') return undefined;
  if (typeof value !== 'string' || !ISO_DATE_REGEX.test(value.trim())) {
    throw new HttpError(422, `${label} inválida. Use o formato YYYY-MM-DD.`);
  }
  return value.trim();
}

function parseOptionalString(
  value: unknown,
  max: number,
  label: string,
): string | undefined {
  if (value == null || value === '') return undefined;
  if (typeof value !== 'string' || value.length > max) {
    throw new HttpError(422, `${label} inválido.`);
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}

function clampInt(
  value: unknown,
  defaultValue: number,
  min: number,
  max: number,
): number {
  if (value == null || value === '') return defaultValue;
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number.parseInt(value, 10)
        : Number.NaN;
  if (!Number.isFinite(parsed)) return defaultValue;
  return Math.max(min, Math.min(max, Math.trunc(parsed)));
}

function truncateText(text: string, maxChars: number) {
  if (text.length <= maxChars) return { text, truncated: false };
  return {
    text: text.slice(0, maxChars) + '… [truncado]',
    truncated: true,
  };
}

function inDateRange(
  isoDate: string | null,
  fromDate?: string,
  toDate?: string,
): boolean {
  if (!fromDate && !toDate) return true;
  if (!isoDate) return false;
  if (fromDate && isoDate < fromDate) return false;
  if (toDate && isoDate > toDate) return false;
  return true;
}

function parseToolArgs(url: URL): Record<string, unknown> {
  const rawArgs = url.searchParams.get('args');
  let parsed: Record<string, unknown> = {};
  if (rawArgs != null && rawArgs !== '') {
    if (rawArgs.length > 4096) {
      throw new HttpError(413, 'Parâmetros da ferramenta muito extensos.');
    }
    let decoded: unknown;
    try {
      decoded = JSON.parse(rawArgs);
    } catch {
      throw new HttpError(400, 'Parâmetros JSON da ferramenta inválidos.');
    }
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
      throw new HttpError(400, 'Parâmetros da ferramenta inválidos.');
    }
    parsed = { ...(decoded as Record<string, unknown>) };
  }

  // Segurança estrita: nunca aceita troca de paciente ou clínica pelos argumentos da IA.
  delete parsed.patient_id;
  delete parsed.patientId;
  delete parsed.clinic_id;
  delete parsed.clinicId;

  return parsed;
}

type PatientRow = {
  id: string;
  name: string;
  social_name: string | null;
  dob: string | null;
  gender: string | null;
  occupation: string | null;
  marital_status: string | null;
  schooling: string | null;
  referral_source: string | null;
  created_at: string;
  /** A ficha e as fichas mescladas a ela (o histórico delas continua na ficha de origem). */
  group: string[];
};

async function runOverview(
  db: Context['db'],
  clinic: string,
  patient: PatientRow,
) {
  const [
    conditionsRes,
    medicationsRes,
    medicationStateRes,
    allergiesRes,
    allergyStateRes,
    consultationsRes,
    documentsRes,
    examsRes,
    importsRes,
  ] = await Promise.all([
    db
      .from('patient_conditions')
      .select(
        'id,description,cid_code,icd11_code,icd11_title,status,notes,created_at,updated_at',
      )
      .eq('clinic_id', clinic)
      .in('patient_id', patient.group)
      .order('updated_at', { ascending: false }),
    db
      .from('patient_medications')
      .select('id,name,dose,instructions,status,created_at,updated_at')
      .eq('clinic_id', clinic)
      .in('patient_id', patient.group)
      .order('updated_at', { ascending: false }),
    db
      .from('patient_medication_states')
      .select('state,reviewed_at')
      .eq('clinic_id', clinic)
      .eq('id', patient.id)
      .maybeSingle(),
    db
      .from('patient_allergies')
      .select('id,substance,reaction,status,updated_at')
      .eq('clinic_id', clinic)
      .in('patient_id', patient.group)
      .order('updated_at', { ascending: false }),
    db
      .from('patient_allergy_states')
      .select('state')
      .eq('clinic_id', clinic)
      .eq('id', patient.id)
      .maybeSingle(),
    db
      .from('consultations')
      .select('id,created_at,status')
      .eq('clinic_id', clinic)
      .in('patient_id', patient.group)
      .order('created_at', { ascending: false }),
    db
      .from('clinical_documents')
      .select('id,kind,document_date,status')
      .eq('clinic_id', clinic)
      .in('patient_id', patient.group)
      .order('document_date', { ascending: false }),
    db
      .from('exam_results')
      .select('id,collected_on,supersedes_id')
      .eq('clinic_id', clinic)
      .in('patient_id', patient.group)
      .order('collected_on', { ascending: false }),
    db
      .from('import_records')
      .select('id,kind,occurred_at')
      .eq('clinic_id', clinic)
      .in('patient_id', patient.group)
      .is('withdrawn_at', null)
      .order('occurred_sort', { ascending: false, nullsFirst: false }),
  ]);

  const conditions = check(conditionsRes) as Array<{
    id: string;
    description: string;
    cid_code: string | null;
    icd11_code: string | null;
    icd11_title: string | null;
    status: string;
    notes: string | null;
    created_at: string;
    updated_at: string;
  }>;
  const medications = check(medicationsRes) as Array<{
    id: string;
    name: string;
    dose: string | null;
    instructions: string | null;
    status: string;
    created_at: string;
    updated_at: string;
  }>;
  const medicationState =
    medicationStateRes.error &&
    ['42P01', 'PGRST205'].includes(medicationStateRes.error.code || '')
      ? null
      : (check(medicationStateRes) as {
          state: string;
          reviewed_at: string | null;
        } | null);
  const allergies = check(allergiesRes) as Array<{
    id: string;
    substance: string;
    reaction: string | null;
    status: string;
    updated_at: string;
  }>;
  const allergyState = check(allergyStateRes) as { state: string } | null;
  const consultations = check(consultationsRes) as Array<{
    id: string;
    created_at: string;
    status: string;
  }>;
  const documents = check(documentsRes) as Array<{
    id: string;
    kind: string;
    document_date: string | null;
    status: string;
  }>;
  const rawExams = check(examsRes) as Array<{
    id: string;
    collected_on: string;
    supersedes_id: string | null;
  }>;
  const activeExams = activeExamResults(rawExams as unknown as ExamResult[]);
  const imports = check(importsRes) as Array<{
    id: string;
    kind: string;
    occurred_at: string | null;
  }>;

  const prescriptions = documents.filter((doc) => doc.kind === 'Receita');
  const otherDocuments = documents.filter((doc) => doc.kind !== 'Receita');

  return {
    patient: {
      display_name: patient.social_name || patient.name,
      age: patient.dob ? age(patient.dob) : 'Nascimento não informado',
      dob_iso: patient.dob || null,
      gender: patient.gender || null,
      occupation: patient.occupation || null,
      marital_status: patient.marital_status || null,
      schooling: patient.schooling || null,
      referral_source: patient.referral_source || null,
      registered_date: toBrDate(patient.created_at),
    },
    conditions: conditions.map((c) => ({
      description: c.description,
      cid10: c.cid_code || null,
      icd11: c.icd11_code || null,
      icd11_title: c.icd11_title || null,
      status: c.status,
      notes: c.notes || null,
      updated_date: toBrDate(c.updated_at),
    })),
    medications: medications.map((m) => ({
      name: m.name,
      dose: m.dose || null,
      instructions: m.instructions || null,
      status: m.status,
      created_date: toBrDate(m.created_at),
      updated_date: toBrDate(m.updated_at),
    })),
    medication_review: {
      state: medicationState?.state || 'unknown',
      reviewed_date: toBrDate(medicationState?.reviewed_at),
    },
    allergy_state: allergyState?.state || 'unknown',
    allergies: allergies.map((a) => ({
      substance: a.substance,
      reaction: a.reaction || null,
      status: a.status,
      updated_date: toBrDate(a.updated_at),
    })),
    history_summary: {
      consultations_count: consultations.length,
      latest_consultation_date: toBrDate(consultations[0]?.created_at),
      oldest_consultation_date: toBrDate(
        consultations[consultations.length - 1]?.created_at,
      ),
      prescriptions_count: prescriptions.length,
      latest_prescription_date: toBrDate(prescriptions[0]?.document_date),
      other_documents_count: otherDocuments.length,
      active_exams_count: activeExams.length,
      latest_exam_date: toBrDate(activeExams[0]?.collected_on),
      imported_records_count: imports.length,
    },
  };
}

async function runListConsultations(
  db: Context['db'],
  clinic: string,
  patientIds: string[],
  args: Record<string, unknown>,
) {
  const fromDate = parseOptionalIsoDate(args.from_date, 'Data inicial');
  const toDate = parseOptionalIsoDate(args.to_date, 'Data final');
  const keyword = parseOptionalString(args.keyword, 160, 'Termo de busca');
  const limit = clampInt(args.limit, 8, 1, 20);
  const offset = clampInt(args.offset, 0, 0, 200);

  const [consultationsRes, diagnosesRes] = await Promise.all([
    db
      .from('consultations')
      .select(
        'id,created_at,updated_at,finalized_at,status,text,consultation_addenda(id,created_at,text)',
      )
      .eq('clinic_id', clinic)
      .in('patient_id', patientIds)
      .order('created_at', { ascending: false })
      .limit(200),
    db
      .from('consultation_diagnoses')
      .select('consultation_id,description,cid_code,icd11_code,status')
      .eq('clinic_id', clinic)
      .in('patient_id', patientIds),
  ]);

  const rows = check(consultationsRes) as Array<{
    id: string;
    created_at: string;
    updated_at: string;
    finalized_at: string | null;
    status: string;
    text: string;
    consultation_addenda?: Array<{
      id: string;
      created_at: string;
      text: string;
    }>;
  }>;

  const diagnoses = diagnosesRes.error
    ? []
    : ((diagnosesRes.data || []) as Array<{
        consultation_id: string;
        description: string;
        cid_code: string | null;
        icd11_code: string | null;
        status: string;
      }>);

  const diagMap = new Map<string, typeof diagnoses>();
  for (const diag of diagnoses) {
    const list = diagMap.get(diag.consultation_id) || [];
    list.push(diag);
    diagMap.set(diag.consultation_id, list);
  }

  const normalizedKeyword = keyword ? normalizeSearch(keyword) : '';

  const filtered = rows.filter((row) => {
    const isoDate = toSpIsoDate(row.created_at);
    if (!inDateRange(isoDate, fromDate, toDate)) return false;
    if (!normalizedKeyword) return true;
    const haystack = normalizeSearch(
      [
        row.text,
        ...(row.consultation_addenda || []).map((a) => a.text),
        ...(diagMap.get(row.id) || []).map(
          (d) => `${d.description} ${d.cid_code || ''} ${d.icd11_code || ''}`,
        ),
      ].join(' '),
    );
    return haystack.includes(normalizedKeyword);
  });

  const page = filtered.slice(offset, offset + limit);

  return {
    total_matching: filtered.length,
    returned: page.length,
    offset,
    consultations: page.map((row) => {
      const truncatedBody = truncateText(row.text || '', 3_500);
      const addenda = [...(row.consultation_addenda || [])]
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((a) => ({
          id: a.id,
          date: toBrDate(a.created_at),
          date_iso: toSpIsoDate(a.created_at),
          text: truncateText(a.text, 1_500).text,
        }));

      return {
        id: row.id,
        date: toBrDate(row.created_at),
        date_iso: toSpIsoDate(row.created_at),
        finalized_date: toBrDate(row.finalized_at),
        status: row.status,
        diagnoses: (diagMap.get(row.id) || []).map((d) => ({
          description: d.description,
          cid10: d.cid_code || null,
          icd11: d.icd11_code || null,
          status: d.status,
        })),
        text: truncatedBody.text,
        truncated: truncatedBody.truncated,
        addenda,
      };
    }),
  };
}

async function runGetConsultationDetail(
  db: Context['db'],
  clinic: string,
  patientIds: string[],
  args: Record<string, unknown>,
) {
  const consultationId = parseOptionalString(
    args.consultation_id,
    64,
    'Identificador da consulta',
  );
  if (!consultationId || !UUID_REGEX.test(consultationId)) {
    throw new HttpError(422, 'Identificador da consulta inválido.');
  }

  const [consultationRes, diagnosesRes] = await Promise.all([
    db
      .from('consultations')
      .select(
        'id,created_at,updated_at,finalized_at,status,text,consultation_addenda(id,created_at,text)',
      )
      .eq('clinic_id', clinic)
      .in('patient_id', patientIds)
      .eq('id', consultationId)
      .maybeSingle(),
    db
      .from('consultation_diagnoses')
      .select('description,cid_code,icd11_code,status')
      .eq('clinic_id', clinic)
      .in('patient_id', patientIds)
      .eq('consultation_id', consultationId),
  ]);

  const row = check(consultationRes) as {
    id: string;
    created_at: string;
    updated_at: string;
    finalized_at: string | null;
    status: string;
    text: string;
    consultation_addenda?: Array<{
      id: string;
      created_at: string;
      text: string;
    }>;
  } | null;

  if (!row) {
    throw new HttpError(404, 'Consulta não encontrada para este paciente.');
  }

  const diagnoses = diagnosesRes.error
    ? []
    : ((diagnosesRes.data || []) as Array<{
        description: string;
        cid_code: string | null;
        icd11_code: string | null;
        status: string;
      }>);

  return {
    id: row.id,
    date: toBrDate(row.created_at),
    date_iso: toSpIsoDate(row.created_at),
    updated_date: toBrDate(row.updated_at),
    finalized_date: toBrDate(row.finalized_at),
    status: row.status,
    diagnoses: diagnoses.map((d) => ({
      description: d.description,
      cid10: d.cid_code || null,
      icd11: d.icd11_code || null,
      status: d.status,
    })),
    text: row.text,
    addenda: [...(row.consultation_addenda || [])]
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((a) => ({
        id: a.id,
        date: toBrDate(a.created_at),
        date_iso: toSpIsoDate(a.created_at),
        text: a.text,
      })),
  };
}

async function runListMedicationsAndPrescriptions(
  db: Context['db'],
  clinic: string,
  patientIds: string[],
  args: Record<string, unknown>,
) {
  const medicationName = parseOptionalString(
    args.medication_name,
    120,
    'Nome do medicamento',
  );
  const fromDate = parseOptionalIsoDate(args.from_date, 'Data inicial');
  const toDate = parseOptionalIsoDate(args.to_date, 'Data final');
  const includeStopped = args.include_stopped !== false;
  const limit = clampInt(args.limit, 20, 1, 40);

  const [medicationsRes, medicationStateRes, prescriptionsRes] =
    await Promise.all([
      db
        .from('patient_medications')
        .select('id,name,dose,instructions,status,created_at,updated_at')
        .eq('clinic_id', clinic)
        .in('patient_id', patientIds)
        .order('updated_at', { ascending: false }),
      db
        .from('patient_medication_states')
        .select('state,reviewed_at')
        .eq('clinic_id', clinic)
        .eq('id', patientIds[0])
        .maybeSingle(),
      db
        .from('clinical_documents')
        .select(
          'id,document_date,prescription_category,status,text,rce_fields,created_at,updated_at',
        )
        .eq('clinic_id', clinic)
        .in('patient_id', patientIds)
        .eq('kind', 'Receita')
        .order('document_date', { ascending: false, nullsFirst: false })
        .order('updated_at', { ascending: false })
        .limit(100),
    ]);

  const rawMeds = check(medicationsRes) as Array<{
    id: string;
    name: string;
    dose: string | null;
    instructions: string | null;
    status: string;
    created_at: string;
    updated_at: string;
  }>;
  const medState =
    medicationStateRes.error &&
    ['42P01', 'PGRST205'].includes(medicationStateRes.error.code || '')
      ? null
      : (check(medicationStateRes) as {
          state: string;
          reviewed_at: string | null;
        } | null);
  const rawPrescriptions = check(prescriptionsRes) as Array<{
    id: string;
    document_date: string | null;
    prescription_category: string | null;
    status: string;
    text: string;
    rce_fields: Record<string, unknown> | null;
    created_at: string;
    updated_at: string;
  }>;

  const query = medicationName ? normalizeSearch(medicationName) : '';

  const medications = rawMeds
    .filter((m) => {
      if (!includeStopped && m.status === 'stopped') return false;
      if (query) {
        const hay = normalizeSearch(
          `${m.name} ${m.dose || ''} ${m.instructions || ''}`,
        );
        if (!hay.includes(query)) return false;
      }
      const iso = toSpIsoDate(m.updated_at);
      return inDateRange(iso, fromDate, toDate);
    })
    .slice(0, limit)
    .map((m) => ({
      name: m.name,
      dose: m.dose || null,
      instructions: m.instructions || null,
      status: m.status,
      created_date: toBrDate(m.created_at),
      updated_date: toBrDate(m.updated_at),
    }));

  const prescriptions = rawPrescriptions
    .filter((p) => {
      const refIso = toSpIsoDate(p.document_date || p.created_at);
      if (!inDateRange(refIso, fromDate, toDate)) return false;
      if (!query) return true;
      const hay = normalizeSearch(
        `${p.text || ''} ${JSON.stringify(p.rce_fields || '')}`,
      );
      return hay.includes(query);
    })
    .slice(0, limit)
    .map((p) => {
      const refIso = toSpIsoDate(p.document_date || p.created_at);
      return {
        id: p.id,
        date: toBrDate(refIso),
        date_iso: refIso,
        category: p.prescription_category || null,
        status: p.status,
        text: truncateText(p.text || '', 2_500).text,
        rce_fields: p.rce_fields || null,
      };
    });

  return {
    medication_review: {
      state: medState?.state || 'unknown',
      reviewed_date: toBrDate(medState?.reviewed_at),
    },
    medications,
    prescriptions,
  };
}

async function readAllExamRows(
  db: Context['db'],
  table: 'exam_definitions' | 'exam_results',
  clinic: string,
  patientIds?: string[],
) {
  const rows: unknown[] = [];
  for (let offset = 0; ; offset += 500) {
    let q = db.from(table).select('*').order('id').range(offset, offset + 499);
    q =
      table === 'exam_definitions'
        ? q.or(`clinic_id.is.null,clinic_id.eq.${clinic}`)
        : q.eq('clinic_id', clinic).in('patient_id', patientIds!);
    const page = check(await q) as unknown[];
    rows.push(...page);
    if (page.length < 500) return rows;
  }
}

async function runListExams(
  db: Context['db'],
  clinic: string,
  patientIds: string[],
  args: Record<string, unknown>,
) {
  const examName = parseOptionalString(args.exam_name, 120, 'Nome do exame');
  const fromDate = parseOptionalIsoDate(args.from_date, 'Data inicial');
  const toDate = parseOptionalIsoDate(args.to_date, 'Data final');
  const limit = clampInt(args.limit, 25, 1, 50);

  const [definitionsRaw, resultsRaw] = await Promise.all([
    readAllExamRows(db, 'exam_definitions', clinic),
    readAllExamRows(db, 'exam_results', clinic, patientIds),
  ]);

  const definitions = definitionsRaw as ExamDefinition[];
  const definitionById = new Map(definitions.map((d) => [d.id, d]));
  const activeResults = activeExamResults(resultsRaw as ExamResult[]).sort(
    (a, b) => b.collected_on.localeCompare(a.collected_on),
  );

  const query = examName ? normalizeSearch(examName) : '';

  const mapped = activeResults
    .map((result) => {
      const def = definitionById.get(result.definition_id);
      const fieldsById = new Map((def?.fields || []).map((f) => [f.id, f]));
      const parameters = Object.entries(result.values || {}).map(
        ([fieldId, entry]) => {
          const field = fieldsById.get(fieldId);
          return {
            id: fieldId,
            name: field?.name || fieldId,
            value: entry.value,
            unit: entry.unit || field?.unit || '',
            reference: entry.reference || '',
          };
        },
      );

      return {
        id: result.id,
        exam_name: def?.name || 'Exame',
        aliases: def?.aliases || [],
        collected_on: toBrDate(result.collected_on),
        collected_on_iso: result.collected_on,
        laboratory: result.laboratory || null,
        method: result.method || null,
        specimen: result.specimen || null,
        notes: result.notes || null,
        parameters,
      };
    })
    .filter((item) => {
      if (!inDateRange(item.collected_on_iso, fromDate, toDate)) return false;
      if (!query) return true;
      const hay = normalizeSearch(
        [
          item.exam_name,
          ...item.aliases,
          ...item.parameters.map((p) => p.name),
        ].join(' '),
      );
      return hay.includes(query);
    });

  const limited = mapped.slice(0, limit).map((item) => ({
    id: item.id,
    exam_name: item.exam_name,
    collected_on: item.collected_on,
    collected_on_iso: item.collected_on_iso,
    laboratory: item.laboratory,
    method: item.method,
    specimen: item.specimen,
    notes: item.notes,
    parameters: item.parameters,
  }));

  return {
    total_matching: mapped.length,
    returned: limited.length,
    exams: limited,
  };
}

async function runListClinicalDocuments(
  db: Context['db'],
  clinic: string,
  patientIds: string[],
  args: Record<string, unknown>,
) {
  const kind = parseOptionalString(args.kind, 80, 'Tipo de documento');
  if (kind && !NON_PRESCRIPTION_KINDS.has(kind)) {
    throw new HttpError(422, 'Tipo de documento inválido.');
  }
  const fromDate = parseOptionalIsoDate(args.from_date, 'Data inicial');
  const toDate = parseOptionalIsoDate(args.to_date, 'Data final');
  const limit = clampInt(args.limit, 10, 1, 25);

  let q = db
    .from('clinical_documents')
    .select('id,kind,document_date,status,text,created_at,updated_at')
    .eq('clinic_id', clinic)
    .in('patient_id', patientIds)
    .order('document_date', { ascending: false, nullsFirst: false })
    .order('updated_at', { ascending: false })
    .limit(100);

  if (kind) q = q.eq('kind', kind);
  else q = q.neq('kind', 'Receita');

  const rows = check(await q) as Array<{
    id: string;
    kind: string;
    document_date: string | null;
    status: string;
    text: string;
    created_at: string;
    updated_at: string;
  }>;

  const filtered = rows.filter((doc) =>
    inDateRange(toSpIsoDate(doc.document_date || doc.created_at), fromDate, toDate),
  );
  const page = filtered.slice(0, limit);

  return {
    total_matching: filtered.length,
    returned: page.length,
    documents: page.map((doc) => {
      const refIso = toSpIsoDate(doc.document_date || doc.created_at);
      const body = truncateText(doc.text || '', 3_500);
      return {
        id: doc.id,
        kind: doc.kind,
        date: toBrDate(refIso),
        date_iso: refIso,
        status: doc.status,
        text: body.text,
        truncated: body.truncated,
      };
    }),
  };
}

async function runListImportedHistory(
  db: Context['db'],
  clinic: string,
  patientIds: string[],
  args: Record<string, unknown>,
) {
  const kind = parseOptionalString(args.kind, 40, 'Tipo do registro importado');
  if (kind && !IMPORT_KINDS.has(kind)) {
    throw new HttpError(422, 'Categoria de registro importado inválida.');
  }
  const keyword = parseOptionalString(args.keyword, 160, 'Termo de busca');
  const fromDate = parseOptionalIsoDate(args.from_date, 'Data inicial');
  const toDate = parseOptionalIsoDate(args.to_date, 'Data final');
  const limit = clampInt(args.limit, 15, 1, 30);

  let q = db
    .from('import_records')
    .select(
      'id,source,kind,title,text,occurred_at,source_created_at,source_status',
    )
    .eq('clinic_id', clinic)
    .in('patient_id', patientIds)
    .is('withdrawn_at', null)
    .order('occurred_sort', { ascending: false, nullsFirst: false })
    .order('id')
    .limit(150);

  if (kind) q = q.eq('kind', kind);

  const rows = check(await q) as Array<{
    id: string;
    source: string;
    kind: string;
    title: string;
    text: string;
    occurred_at: string | null;
    source_created_at: string | null;
    source_status: string;
  }>;

  const normalizedKeyword = keyword ? normalizeSearch(keyword) : '';

  const filtered = rows.filter((row) => {
    const refIso = toSpIsoDate(row.occurred_at || row.source_created_at);
    if (!inDateRange(refIso, fromDate, toDate)) return false;
    if (!normalizedKeyword) return true;
    return normalizeSearch(`${row.title} ${row.text}`).includes(
      normalizedKeyword,
    );
  });

  const page = filtered.slice(0, limit);

  return {
    total_matching: filtered.length,
    returned: page.length,
    records: page.map((row) => {
      const refIso = toSpIsoDate(row.occurred_at || row.source_created_at);
      const body = truncateText(row.text || '', 3_000);
      return {
        id: row.id,
        source: row.source,
        kind: row.kind,
        title: row.title,
        date: toBrDate(refIso),
        date_iso: refIso,
        source_status: row.source_status,
        text: body.text,
        truncated: body.truncated,
      };
    }),
  };
}

async function executeReadOnlyTool(
  tool: ClinicalAssistantToolName,
  db: Context['db'],
  clinic: string,
  patient: PatientRow,
  args: Record<string, unknown>,
) {
  switch (tool) {
    case 'get_patient_overview':
      return runOverview(db, clinic, patient);
    case 'list_consultations':
      return runListConsultations(db, clinic, patient.group, args);
    case 'get_consultation_detail':
      return runGetConsultationDetail(db, clinic, patient.group, args);
    case 'list_medications_and_prescriptions':
      return runListMedicationsAndPrescriptions(db, clinic, patient.group, args);
    case 'list_exams':
      return runListExams(db, clinic, patient.group, args);
    case 'list_clinical_documents':
      return runListClinicalDocuments(db, clinic, patient.group, args);
    case 'list_imported_history':
      return runListImportedHistory(db, clinic, patient.group, args);
  }
}

export const clinicalAssistant = handle(
  async (request, { db, clinic, role }) => {
    if (request.method !== 'GET') {
      throw new HttpError(
        405,
        'O assistente clínico opera somente em modo leitura.',
      );
    }

    assertClinicalRole(
      role,
      'O assistente clínico é exclusivo da equipe médica.',
    );
    await assertFeature({ db, clinic }, 'ia');

    const url = new URL(request.url);
    const patientId = url.searchParams.get('patientId')?.trim() || '';
    if (!patientId || patientId.length > 180) {
      throw new HttpError(400, 'Informe o paciente.');
    }

    const tool = url.searchParams.get('tool')?.trim() || '';
    if (!isAllowedToolName(tool)) {
      throw new HttpError(422, 'Ferramenta de leitura não permitida.');
    }

    const args = parseToolArgs(url);

    const patient = check(
      await db
        .from('patients')
        .select(
          'id,name,social_name,dob,gender,occupation,marital_status,schooling,referral_source,created_at',
        )
        .eq('clinic_id', clinic)
        .eq('id', patientId)
        .maybeSingle(),
    ) as Omit<PatientRow, 'group'> | null;

    if (!patient) {
      throw new HttpError(404, 'Paciente não encontrado.');
    }
    const group = await patientGroup({ db, clinic }, patient.id);

    const data = await executeReadOnlyTool(tool, db, clinic, { ...patient, group }, args);
    return json({ tool, data });
  },
);
