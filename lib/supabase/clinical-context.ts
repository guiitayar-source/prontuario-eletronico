import { patientGroup } from './patients.ts';
import {
  assertClinicalRole,
  body,
  check,
  handle,
  HttpError,
  json,
  writeGuard,
} from './server.ts';
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const allowed = {
  condition: ['hypothesis', 'confirmed', 'resolved'],
  medication: ['active', 'stopped'],
  allergy: ['active', 'inactive'],
  allergy_state: ['unknown', 'none', 'known'],
  medication_state: ['unknown', 'none', 'known'],
} as const;
export const clinicalContext = handle(async (request, { db, clinic, role }) => {
  assertClinicalRole(role, 'O contexto clínico é exclusivo da equipe médica.');
  const url = new URL(request.url),
    patient = url.searchParams.get('patientId');
  if (!patient || patient.length > 180)
    throw new HttpError(400, 'Informe o paciente.');
  if (request.method === 'GET') {
    // Diagnósticos, medicamentos e alergias passam para a ficha principal na mesclagem; os vínculos
    // com consultas ficam na ficha de origem da consulta.
    const group = await patientGroup({ db, clinic }, patient);
    const [conditions, medications, allergies, state, links, medicationState] = await Promise.all([
      db
        .from('patient_conditions')
        .select('*')
        .eq('clinic_id', clinic)
        .eq('patient_id', patient)
        .order('updated_at', { ascending: false }),
      db
        .from('patient_medications')
        .select('*')
        .eq('clinic_id', clinic)
        .eq('patient_id', patient)
        .order('updated_at', { ascending: false }),
      db
        .from('patient_allergies')
        .select('*')
        .eq('clinic_id', clinic)
        .eq('patient_id', patient)
        .order('updated_at', { ascending: false }),
      db
        .from('patient_allergy_states')
        .select('*')
        .eq('clinic_id', clinic)
        .eq('id', patient)
        .maybeSingle(),
      db
        .from('consultation_diagnoses')
        .select('*')
        .eq('clinic_id', clinic)
        .in('patient_id', group)
        .order('created_at', { ascending: true }),
      db.from('patient_medication_states').select('*').eq('clinic_id', clinic).eq('id', patient).maybeSingle(),
    ]);
    return json({
      conditions: check(conditions),
      medications: check(medications),
      allergies: check(allergies),
      allergyState: check(state) || { state: 'unknown', version: 0 },
      medicationState: medicationState.error && ['42P01', 'PGRST205'].includes(medicationState.error.code)
        ? { state: 'unknown', version: 0, available: false }
        : { ...(check(medicationState) || { state: 'unknown', version: 0 }), available: true },
      // Tolerante até a migração 20260930010000 ser aplicada.
      consultationDiagnoses: links.error ? [] : links.data,
    });
  }
  writeGuard(request, 'X-Clinical-Context-Action');
  const d = await body(request);
  if (typeof d.entity !== 'string')
    throw new HttpError(422, 'Confira os dados do contexto clínico.');
  const entity = d.entity;
  if (entity === 'consultation_diagnosis') {
    if (
      d.patient_id !== patient ||
      typeof d.consultation_id !== 'string' ||
      !uuid.test(d.consultation_id) ||
      typeof d.condition_id !== 'string' ||
      !uuid.test(d.condition_id) ||
      typeof d.linked !== 'boolean'
    )
      throw new HttpError(422, 'Confira os dados do diagnóstico.');
    return json({
      record: check(
        await db.rpc('consultation_diagnosis_link', {
          c: clinic,
          consultation: d.consultation_id,
          condition: d.condition_id,
          linked: d.linked,
        }),
      ),
    });
  }
  if (
    d.consultation_id != null &&
    (typeof d.consultation_id !== 'string' || !uuid.test(d.consultation_id))
  )
    throw new HttpError(422, 'Identificador de consulta inválido.');
  if (
    !(entity in allowed) ||
    d.patient_id !== patient ||
    !Number.isInteger(d.version) ||
    Number(d.version) < 0
  )
    throw new HttpError(422, 'Confira os dados do contexto clínico.');
  if (
    !['allergy_state', 'medication_state'].includes(entity) &&
    (typeof d.id !== 'string' || !uuid.test(d.id))
  )
    throw new HttpError(422, 'Identificador inválido.');
  const status = ['allergy_state', 'medication_state'].includes(entity) ? d.state : d.status;
  if (
    !(allowed[entity as keyof typeof allowed] as readonly unknown[]).includes(
      status,
    )
  )
    throw new HttpError(422, 'Situação inválida.');
  const field =
    entity === 'condition'
      ? 'description'
      : entity === 'medication'
        ? 'name'
        : entity === 'allergy'
          ? 'substance'
          : '';
  if (
    field &&
    (!(d[field] as string)?.trim() ||
      String(d[field]).length > (entity === 'condition' ? 500 : 300))
  )
    throw new HttpError(422, 'Preencha a descrição principal.');
  for (const [name, max] of [
    ['cid_code', 20],
    ['icd11_code', 20],
    ['icd11_title', 500],
    ['icd11_release', 20],
    ['notes', 4000],
    ['dose', 200],
    ['instructions', 1000],
    ['reaction', 1000],
  ] as const)
    if (
      (d[name] != null && typeof d[name] !== 'string') ||
      (typeof d[name] === 'string' && d[name].length > max)
    )
      throw new HttpError(422, 'Um dos campos está acima do limite permitido.');
  return json({
    record: check(
      await (entity === 'medication_state'
        ? db.rpc('medication_review_write', { c: clinic, d })
        : db.rpc('clinical_context_write', { c: clinic, entity, d })),
    ),
  });
});
