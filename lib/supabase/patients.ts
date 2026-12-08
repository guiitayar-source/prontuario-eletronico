import { fields, DEMO_ID, validate, type Patient } from '../patient-fields.ts';
import { body, check, handle, HttpError, json, writeGuard, type Context } from './server.ts';
export const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Texto de busca do cadastro (nome, nome social, CPF, telefone e e-mail, sem acento). */
export const searchText = (p: Record<string, string>) =>
  normalize([p.name, p.social_name, p.cpf, p.phone, (p.phone || '').replace(/\D/g, ''), p.email].join(' '));
// Coluna ausente: o código chegou antes da migração 20261208120000 (mesclagem de fichas).
const missingColumn = (e: { code?: string } | null) => !!e && ['42703', 'PGRST204'].includes(e.code || '');
/**
 * Ids cujo histórico aparece na ficha: ela própria e as fichas mescladas a ela (mesclagem sem
 * mover: consultas, documentos e anexos continuam na ficha de origem). A principal vem primeiro.
 */
export async function patientGroup(ctx: Pick<Context, 'db' | 'clinic'>, id: string): Promise<string[]> {
  const r = await ctx.db.from('patients').select('id').eq('clinic_id', ctx.clinic).eq('merged_into', id);
  if (missingColumn(r.error)) return [id];
  return [id, ...check(r).map((x: { id: string }) => x.id)];
}
export function present(row: Record<string, unknown>, clinic: string): Patient {
  return {
    ...Object.fromEntries(fields.map(f => [f, row[f] || ''])), id: row.id,
    version: row.version, created_at: Date.parse(String(row.created_at)), updated_at: Date.parse(String(row.updated_at)),
    archived_at: typeof row.archived_at === 'string' ? Date.parse(row.archived_at) : null,
    merged_into: typeof row.merged_into === 'string' ? row.merged_into : null,
    draft_key: `${clinic}:${String(row.id)}`,
  } as Patient;
}
export async function patient(ctx: Context, id: unknown, { active = false } = {}) {
  if (typeof id !== 'string' || id.length > 180) throw new HttpError(400, 'Identificador inválido.');
  const row = check(await ctx.db.from('patients').select('*').eq('clinic_id', ctx.clinic).eq('id', id).maybeSingle());
  if (!row) throw new HttpError(404, 'Paciente não encontrado.');
  if (active && row.merged_into) throw new HttpError(409, 'Esta ficha foi mesclada a outra. Use a ficha principal.');
  return row;
}
export const patients = handle(async (request, ctx) => {
  const url = new URL(request.url);
  if (request.method === 'GET') {
    const id = url.searchParams.get('id');
    if (id) {
      // Ficha absorvida (link antigo, rascunho, agenda passada): abre a principal.
      let row = await patient(ctx, id);
      if (row.merged_into) row = await patient(ctx, row.merged_into);
      const absorbed = await ctx.db.from('patients').select('id,name,merged_at').eq('clinic_id', ctx.clinic)
        .eq('merged_into', row.id).order('merged_at');
      return json({
        patient: present(row, ctx.clinic),
        absorbed: missingColumn(absorbed.error) ? [] : check(absorbed),
      });
    }
    const page = Math.max(0, Math.min(10000, parseInt(url.searchParams.get('page') || '0') || 0));
    let q = normalize((url.searchParams.get('q') || '').slice(0, 180));
    if (/^[+\d\s().-]+$/.test(q)) q = q.replace(/\D/g, '');
    // Arquivados só aparecem na lista própria do proprietário.
    const archived = url.searchParams.get('archived') === '1';
    if (archived && ctx.role !== 'owner') throw new HttpError(403, 'Sua conta não tem acesso a esta operação.');
    // Fichas absorvidas numa mesclagem não aparecem na lista nem na busca.
    const list = (hideMerged: boolean) => {
      let base = ctx.db.from('patients').select('*', { count: 'exact' }).eq('clinic_id', ctx.clinic);
      if (hideMerged) base = base.is('merged_into', null);
      return (archived ? base.not('archived_at', 'is', null) : base.is('archived_at', null))
        .ilike('search_text', `%${q.replace(/[\\%_]/g, '\\$&')}%`).order('name').order('id').range(page * 50, page * 50 + 49);
    };
    let result = await list(true);
    if (missingColumn(result.error)) result = await list(false);
    const rows = check(result);
    return json({ patients: rows.map(r => present(r, ctx.clinic)), total: result.count || 0 });
  }
  writeGuard(request, 'x-patient-action');
  const data = await body(request), action = url.searchParams.get('action');
  if (action === 'archive' || action === 'restore') {
    if (ctx.role !== 'owner') throw new HttpError(403, 'Somente o proprietário arquiva ou restaura pacientes.');
    if (typeof data.id !== 'string' || !Number.isInteger(data.version)) throw new HttpError(400, 'Identificador inválido.');
    const row = check(await ctx.db.from('patients')
      .update({ archived_at: action === 'archive' ? new Date().toISOString() : null, version: Number(data.version) + 1 })
      .eq('clinic_id', ctx.clinic).eq('id', data.id).eq('version', data.version).select().maybeSingle());
    if (!row) return json({ error: 'Cadastro alterado em outra janela. Reabra o cadastro.', conflict: true }, 409);
    return json({ patient: present(row, ctx.clinic) });
  }
  if (!['create', 'update'].includes(action || '')) throw new HttpError(400, 'Ação inválida.');
  if (typeof data.id !== 'string' || (data.id !== DEMO_ID && !/^[a-f0-9-]{36}$/.test(data.id))) throw new HttpError(400, 'Identificador inválido.');
  const { p, errors } = validate(data);
  if (Object.keys(errors).length) return json({ error: 'Confira os campos destacados.', fields: errors }, 422);
  const values = Object.fromEntries(fields.map(f => [f, p[f] || null]));
  const search_text = searchText(p);
  if (action === 'create') {
    const old = check(await ctx.db.from('patients').select('*').eq('clinic_id', ctx.clinic).eq('id', data.id).maybeSingle());
    if (old) return json({ patient: present(old, ctx.clinic) });
    const row = check(await ctx.db.from('patients').insert({ ...values, search_text, id: data.id, clinic_id: ctx.clinic }).select().single());
    return json({ patient: present(row, ctx.clinic) }, 201);
  }
  if (!Number.isInteger(data.version)) throw new HttpError(400, 'Versão ausente.');
  const row = check(await ctx.db.from('patients').update({ ...values, search_text, version: Number(data.version) + 1 })
    .eq('clinic_id', ctx.clinic).eq('id', data.id).eq('version', data.version).select().maybeSingle());
  if (!row) return json({ error: 'Cadastro alterado em outra janela. Reabra o cadastro.', conflict: true }, 409);
  return json({ patient: present(row, ctx.clinic) });
});
