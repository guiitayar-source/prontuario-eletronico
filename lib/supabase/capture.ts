import { fileType, MAX_FILE } from '../file-utils.ts';
import {
  assertClinicalRole,
  body,
  check,
  handle,
  HttpError,
  json,
  writeGuard,
} from './server.ts';
import { isClinicalRole } from '../roles.ts';
import { patient, patientGroup } from './patients.ts';
import { adminClient } from './admin.ts';

function normalize(result: { request?: { expires_at?: string | number } }) {
  if (result.request?.expires_at) result.request.expires_at = Date.parse(String(result.request.expires_at));
  return result;
}
export const capture = handle(async (request, ctx) => {
  const url = new URL(request.url), action = url.searchParams.get('action') || '';
  const bucket = ctx.db.storage.from('clinical-files');
  const command = async (a: string, d: Record<string, unknown>) => check(await ctx.db.rpc('capture_command', {
    c: ctx.clinic, action: a, d, device_token: request.headers.get('x-device-token'),
  }));
  // Anexo de uma ficha mesclada a esta: o comando vai com o paciente de origem do anexo.
  const ownerOf = async (d: Record<string, unknown>) => {
    if (typeof d.id !== 'string' || typeof d.patientId !== 'string') return d;
    const row = check(await ctx.db.from('attachments').select('patient_id').eq('clinic_id', ctx.clinic)
      .eq('id', d.id).maybeSingle()) as { patient_id: string } | null;
    if (row && row.patient_id !== d.patientId && (await patientGroup(ctx, d.patientId)).includes(row.patient_id))
      return { ...d, patientId: row.patient_id };
    return d;
  };
  if (request.method === 'GET') {
    if (action === 'list' || action === 'archived') {
      if (action === 'archived')
        assertClinicalRole(ctx.role, 'Acesso restrito ao médico.');
      const patientId = url.searchParams.get('patientId')!;
      await patient(ctx, patientId);
      const group = await patientGroup(ctx, patientId);
      let query = ctx.db.from('attachments').select('id,request_id,name,mime,size,category,created_at').eq('clinic_id', ctx.clinic)
        .in('patient_id', group).order('created_at').order('id');
      query = action === 'archived' ? query.not('archived_at','is',null) : query.is('archived_at',null);
      const rows = check(await query);
      const filledExamSet = new Set<string>();
      if (isClinicalRole(ctx.role) && rows.length > 0) {
        const { data: examData } = await ctx.db
          .from('exam_results')
          .select('attachment_id,provenance')
          .eq('clinic_id', ctx.clinic)
          .in('patient_id', group);
        if (examData) {
          for (const item of examData) {
            if (item.attachment_id) filledExamSet.add(item.attachment_id);
            const provId = (item.provenance as Record<string, unknown> | null)?.attachment_id;
            if (typeof provId === 'string' && provId) filledExamSet.add(provId);
          }
        }
      }
      return json({
        attachments: rows.map(r => ({
          ...r,
          created_at: Date.parse(r.created_at),
          has_exams: filledExamSet.has(r.id),
        })),
      });
    }
    if (action === 'file') {
      const record = await command('file', await ownerOf({ id: url.searchParams.get('id'), patientId: url.searchParams.get('patientId') }));
      const signed = check(await bucket.createSignedUrl(record.storage_path, 3600));
      return json({ url: signed.signedUrl, mime: record.mime, name: record.name });
    }
    if (action === 'pair' || action === 'mobile') return json(normalize(await command(action, { id: url.searchParams.get('id') })));
    throw new HttpError(404, 'Ação não encontrada.');
  }
  writeGuard(request, 'x-capture-action');
  let d = await body(request);
  if (['purge', 'delete', 'restore', 'classify'].includes(action)) d = await ownerOf(d);
  if (action === 'prepare') {
    if (typeof d.name !== 'string' || typeof d.mime !== 'string' || !Number.isSafeInteger(d.size) || Number(d.size) < 1 || Number(d.size) > MAX_FILE) throw new HttpError(422, 'Selecione um arquivo de até 12 MB.');
    // eslint-disable-next-line no-control-regex -- remove caracteres de controle do nome do arquivo
    d.name = d.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0,160) || 'anexo';
    return json(await command(action,d));
  }
  if (action === 'commit') {
    const lease = await command('prepare',d);
    if (lease.alreadyReceived) return json(lease);
    if (lease.path !== d.path) throw new HttpError(409, 'Envio expirado. Tente novamente.');
    const download = await bucket.download(lease.path);
    if (download.error || !download.data) throw new HttpError(409, 'Arquivo ainda não recebido. Tente novamente.');
    const blob = download.data;
    if (blob.size !== Number(lease.size) || blob.size > MAX_FILE || fileType(new Uint8Array(await blob.slice(0,12).arrayBuffer())) !== lease.mime) {
      check(await bucket.remove([lease.path]));
      await command('abort', d);
      throw new HttpError(415, 'Conteúdo inválido. Use JPG, PNG, WebP ou PDF.');
    }
    return json(check(await adminClient().rpc('commit_verified_upload', { c: ctx.clinic, d, actor: ctx.user, device_token: request.headers.get('x-device-token') })),201);
  }
  if (action === 'purge') {
    const record = (await command('purge', d)) as { storage_path?: string };
    if (record?.storage_path) {
      try {
        await adminClient().storage.from('clinical-files').remove([record.storage_path]);
      } catch (err) {
        console.error('Falha ao remover arquivo do storage:', err);
      }
    }
    return json({ ok: true });
  }
  if (action === 'delete' || action === 'restore') {
    await command(action,d);
    return json({ ok:true });
  }
  if (['connect','request','disconnect','complete','classify'].includes(action)) return json(normalize(await command(action,d)));
  throw new HttpError(404,'Ação não encontrada.');
});
