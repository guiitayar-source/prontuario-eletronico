import { patientGroup } from './patients.ts';
import {
  assertClinicalRole,
  handle,
  check,
  json,
  HttpError,
  boundedBody,
  writeGuard,
} from './server.ts';
export const consultations = handle(async (request, { db, clinic, role }) => {
  assertClinicalRole(
    role,
    'O acesso às evoluções é exclusivo da equipe médica.',
  );
  const url = new URL(request.url);
  if (request.method === 'GET') {
    const patient = url.searchParams.get('patientId');
    if (!patient) throw new HttpError(400, 'Informe o paciente.');
    // Inclui as fichas mescladas a esta (o histórico delas continua na ficha de origem).
    const group = await patientGroup({ db, clinic }, patient);
    const rows = check(
      await db
        .from('consultations')
        .select(
          '*,consultation_addenda(*),current_signature:evolution_signatures!current_signature_id(*)'
        )
        .eq('clinic_id', clinic)
        .in('patient_id', group)
        .order('created_at', { ascending: false }),
    );
    return json({ consultations: rows });
  }
  writeGuard(request, 'X-Consultation-Action');
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(
      new TextDecoder().decode(await boundedBody(request, 450000)),
    );
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, 'Solicitação inválida.');
  }
  if (!d || typeof d !== 'object' || Array.isArray(d))
    throw new HttpError(400, 'Solicitação inválida.');
  const action = url.searchParams.get('action');
  if (!['create', 'save', 'finalize', 'addendum'].includes(action || ''))
    throw new HttpError(400, 'Operação inválida.');
  if (
    action !== 'create' &&
    (typeof d.text !== 'string' || d.text.length > 100000)
  )
    throw new HttpError(422, 'Texto inválido ou acima de 100 mil caracteres.');
  return json({
    consultation: check(
      await db.rpc('consultation_write', { c: clinic, action, d }),
    ),
  });
});
