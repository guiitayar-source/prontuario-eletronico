// Mesclagem de fichas duplicadas (migração 20261208120000). Só médico ou titular, só na própria
// clínica. Nada clínico muda de ficha: a absorvida passa a apontar para a principal e o servidor lê
// o histórico pelo grupo (patientGroup, em patients.ts). Desfazer devolve tudo como estava.
//
// GET  ?view=duplicates             pares sugeridos (lib/patient-duplicates.ts)
// GET  ?view=compare&a=…&b=…        as duas fichas e quanto histórico cada uma tem
// GET  ?view=history                mesclagens feitas (ativas e desfeitas)
// POST ?action=merge   {keep, absorb, keepVersion, absorbVersion, values}
// POST ?action=undo    {mergeId}
import { fields, validate } from '../patient-fields.ts';
import {
  findDuplicates,
  type DuplicateCandidate,
} from '../patient-duplicates.ts';
import {
  assertClinicalRole,
  body,
  check,
  handle,
  HttpError,
  json,
  writeGuard,
  type Context,
} from './server.ts';
import { patient, present, searchText } from './patients.ts';

const deny = 'A mesclagem de fichas é exclusiva da equipe médica.';
const notReady =
  'A mesclagem de fichas ainda não está disponível neste banco (migração 20261208120000 pendente).';
const id = (v: unknown, label = 'Identificador inválido.') => {
  if (typeof v !== 'string' || !v || v.length > 180)
    throw new HttpError(400, label);
  return v;
};
const missing = (e: { code?: string } | null) =>
  !!e &&
  ['42703', '42P01', 'PGRST204', 'PGRST205', 'PGRST202'].includes(e.code || '');

async function activePatients(ctx: Context) {
  const rows: (DuplicateCandidate & {
    archived_at: string | null;
    created_at: string;
  })[] = [];
  for (let offset = 0; ; offset += 1000) {
    const r = await ctx.db
      .from('patients')
      .select('id,name,social_name,dob,cpf,phone,email,archived_at,created_at')
      .eq('clinic_id', ctx.clinic)
      .is('merged_into', null)
      .order('id')
      .range(offset, offset + 999);
    if (missing(r.error)) throw new HttpError(503, notReady);
    const page = check(r);
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

// Quanto histórico cada ficha tem (só contagens), para ajudar a escolher a principal.
async function counts(ctx: Context, patientId: string) {
  // nullColumn: só conta linhas com essa coluna vazia (anexo não arquivado, importação não retirada).
  const count = async (table: string, nullColumn?: string) => {
    const q = ctx.db
      .from(table)
      .select('id', { count: 'exact', head: true })
      .eq('clinic_id', ctx.clinic)
      .eq('patient_id', patientId);
    const r = await (nullColumn ? q.is(nullColumn, null) : q);
    return r.error ? null : r.count || 0;
  };
  const [consultations, documents, attachments, exams, imports, appointments] =
    await Promise.all([
      count('consultations'),
      count('clinical_documents'),
      count('attachments', 'archived_at'),
      count('exam_results'),
      count('import_records', 'withdrawn_at'),
      count('appointments'),
    ]);
  return {
    consultations,
    documents,
    attachments,
    exams,
    imports,
    appointments,
  };
}

export const patientMerge = handle(async (request, ctx) => {
  assertClinicalRole(ctx.role, deny);
  const url = new URL(request.url);
  if (request.method === 'GET') {
    const view = url.searchParams.get('view');
    if (view === 'duplicates') {
      const rows = await activePatients(ctx);
      const byId = new Map(rows.map((r) => [r.id, r]));
      const brief = (p: (typeof rows)[number]) => ({
        id: p.id,
        name: p.name,
        dob: p.dob || '',
        cpf: p.cpf || '',
        phone: p.phone || '',
        archived: !!p.archived_at,
        created_at: Date.parse(p.created_at),
      });
      return json({
        pairs: findDuplicates(rows).map((pair) => ({
          reasons: pair.reasons,
          a: brief(byId.get(pair.a)!),
          b: brief(byId.get(pair.b)!),
        })),
        total: rows.length,
      });
    }
    if (view === 'compare') {
      const a = id(url.searchParams.get('a')),
        b = id(url.searchParams.get('b'));
      if (a === b) throw new HttpError(422, 'Escolha duas fichas diferentes.');
      const [ra, rb] = await Promise.all([patient(ctx, a), patient(ctx, b)]);
      if (ra.merged_into || rb.merged_into)
        throw new HttpError(
          409,
          'Uma das fichas já foi mesclada. Atualize a lista.',
        );
      const [ca, cb] = await Promise.all([counts(ctx, a), counts(ctx, b)]);
      return json({
        a: { patient: present(ra, ctx.clinic), counts: ca },
        b: { patient: present(rb, ctx.clinic), counts: cb },
      });
    }
    if (view === 'history') {
      const r = await ctx.db
        .from('patient_merges')
        .select(
          'id,primary_id,absorbed_id,actor_id,merged_at,applied,undone_at',
        )
        .eq('clinic_id', ctx.clinic)
        .order('merged_at', { ascending: false })
        .limit(100);
      if (missing(r.error)) return json({ merges: [], available: false });
      const merges = check(r) as {
        id: string;
        primary_id: string;
        absorbed_id: string;
        merged_at: string;
        applied: Record<string, unknown>;
        undone_at: string | null;
      }[];
      const ids = [
        ...new Set(merges.flatMap((m) => [m.primary_id, m.absorbed_id])),
      ];
      const names = ids.length
        ? new Map(
            (
              check(
                await ctx.db
                  .from('patients')
                  .select('id,name')
                  .eq('clinic_id', ctx.clinic)
                  .in('id', ids),
              ) as { id: string; name: string }[]
            ).map((p) => [p.id, p.name]),
          )
        : new Map<string, string>();
      return json({
        available: true,
        merges: merges.map((m) => ({
          id: m.id,
          primary: { id: m.primary_id, name: names.get(m.primary_id) || '' },
          absorbed: { id: m.absorbed_id, name: names.get(m.absorbed_id) || '' },
          fields: Object.keys(m.applied || {}),
          merged_at: Date.parse(m.merged_at),
          undone_at: m.undone_at ? Date.parse(m.undone_at) : null,
        })),
      });
    }
    throw new HttpError(400, 'Consulta inválida.');
  }

  writeGuard(request, 'X-Patient-Merge-Action');
  const data = await body(request),
    action = url.searchParams.get('action');
  if (action === 'merge') {
    const keep = id(data.keep),
      absorb = id(data.absorb);
    if (keep === absorb)
      throw new HttpError(422, 'Escolha duas fichas diferentes.');
    if (
      !Number.isInteger(data.keepVersion) ||
      !Number.isInteger(data.absorbVersion)
    )
      throw new HttpError(400, 'Versão ausente.');
    if (
      !data.values ||
      typeof data.values !== 'object' ||
      Array.isArray(data.values)
    )
      throw new HttpError(422, 'Dados da ficha principal ausentes.');
    const { p, errors } = validate(data.values as Record<string, unknown>);
    if (Object.keys(errors).length)
      return json(
        { error: 'Confira os campos destacados.', fields: errors },
        422,
      );
    const patch = Object.fromEntries(fields.map((f) => [f, p[f] || null]));
    const r = await ctx.db.rpc('patient_merge', {
      c: ctx.clinic,
      keep,
      absorb,
      keep_version: data.keepVersion,
      absorb_version: data.absorbVersion,
      patch,
      search: searchText(p),
    });
    if (missing(r.error)) throw new HttpError(503, notReady);
    if (r.error?.code === '40001')
      return json({ error: r.error.message, conflict: true }, 409);
    if (r.error?.code === '23505')
      throw new HttpError(409, 'Já existe outra ficha ativa com este CPF.');
    return json({ merge: check(r) });
  }
  if (action === 'undo') {
    const mergeId = id(data.mergeId);
    if (!/^[a-f0-9-]{36}$/.test(mergeId))
      throw new HttpError(400, 'Identificador inválido.');
    const r = await ctx.db.rpc('patient_unmerge', {
      c: ctx.clinic,
      merge: mergeId,
    });
    if (missing(r.error)) throw new HttpError(503, notReady);
    const result = check(r) as { primary_id: string };
    // Campos restaurados na principal: recalcula o texto de busca (a função SQL não sabe fazê-lo).
    const row = await patient(ctx, result.primary_id);
    const values = Object.fromEntries(
      fields.map((f) => [f, String(row[f] || '')]),
    );
    check(
      await ctx.db
        .from('patients')
        .update({ search_text: searchText(values) })
        .eq('clinic_id', ctx.clinic)
        .eq('id', result.primary_id)
        .select('id')
        .maybeSingle(),
    );
    return json({ merge: result });
  }
  throw new HttpError(400, 'Ação inválida.');
});
