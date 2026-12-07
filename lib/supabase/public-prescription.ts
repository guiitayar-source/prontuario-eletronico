// Conferência pública da receita assinada, aberta pelo QR ou pelo endereço impresso no PDF
// (lib/prescription-verification.ts). Sem login: o endereço leva o ID do documento e um código
// HMAC, e só receitas assinadas aparecem. Mostra o mínimo para a farmácia conferir o papel
// (emitente, paciente, medicamentos, número, data) e entrega o original assinado, conferido
// pelo hash, para validar no ITI. Cada acesso fica na auditoria da clínica.
import { createHash } from 'node:crypto';
import { adminClient } from './admin.ts';
import { HttpError, json } from './server.ts';
import { verifiedDocumentId } from '../prescription-verification.ts';
import { allSnapshotMedicines, rceMedicines, validateRceFields, type RceSnapshot } from '../sncr/rce.ts';

type Doc = {
  id: string;
  clinic_id: string;
  author_id: string;
  kind: string;
  prescription_category: string | null;
  status: string;
  version: number;
  patient_name: string;
  physician_name: string;
  physician_registration: string;
  text: string;
  rce_fields: unknown;
  signed_pdf_path: string | null;
};
type Emission = {
  environment: 'hmg' | 'prd';
  number: string;
  snapshot: RceSnapshot;
  signed_pdf_path: string | null;
  signed_pdf_hash: string | null;
  signed_at: string | null;
};
type Signature = { signed_pdf_hash: string | null; signed_pdf_storage_path: string | null; signed_at: string | null };
export type PublicPrescriptionStore = {
  document(id: string): Promise<Doc | null>;
  emission(id: string): Promise<Emission | null>;
  signature(id: string, version: number): Promise<Signature | null>;
  download(path: string): Promise<Uint8Array | null>;
  audit(doc: Doc, action: string): Promise<void>;
};
export type PublicMedicine = {
  name: string;
  concentration: string;
  pharmaceuticalForm: string;
  quantity: string;
  dosage: string;
};

const categoryLabels: Record<string, string> = {
  RCE: 'Receita de Controle Especial',
  RET: 'Receita sujeita à retenção',
  SIMPLES: 'Receita simples',
  NRA: 'Notificação de Receita A',
  NRB: 'Notificação de Receita B',
};
const notFound = () =>
  new HttpError(404, 'Receita não encontrada. Confira o QR code ou o endereço impresso na receita.');

async function resolve(ref: string, store: PublicPrescriptionStore) {
  const id = verifiedDocumentId(ref);
  if (!id) throw notFound();
  const doc = await store.document(id);
  if (!doc || doc.kind !== 'Receita') throw notFound();
  const emission = await store.emission(id);
  // Emissão de treinamento (hmg) não vale para dispensação: não aparece aqui.
  if (emission && emission.environment === 'prd' && emission.signed_pdf_path && emission.signed_pdf_hash)
    return {
      doc,
      file: { path: emission.signed_pdf_path, hash: emission.signed_pdf_hash },
      summary: {
        title: categoryLabels[emission.snapshot.category || 'RCE'],
        number: emission.number,
        signedAt: emission.signed_at,
        prescriber: {
          name: emission.snapshot.prescriber.name,
          registration: `CRM ${emission.snapshot.prescriber.crm}/${emission.snapshot.prescriber.uf}`,
        },
        patient: emission.snapshot.patient.name,
        medicines: allSnapshotMedicines(emission.snapshot) as PublicMedicine[],
        text: null as string | null,
      },
    };
  if (doc.status !== 'SIGNED' || !doc.signed_pdf_path) throw notFound();
  const signature = await store.signature(doc.id, doc.version);
  // Sem metadados da assinatura não há hash para conferir o arquivo: melhor não entregar.
  if (!signature?.signed_pdf_hash || signature.signed_pdf_storage_path !== doc.signed_pdf_path)
    throw notFound();
  let medicines: PublicMedicine[] = [];
  try {
    if (doc.rce_fields && (doc.prescription_category || 'RCE') === 'RCE')
      medicines = rceMedicines(validateRceFields(doc.rce_fields)).map((m) => ({
        name: m.medicine,
        concentration: m.concentration,
        pharmaceuticalForm: m.pharmaceuticalForm,
        quantity: m.quantity,
        dosage: m.dosage,
      }));
  } catch {
    medicines = [];
  }
  return {
    doc,
    file: { path: doc.signed_pdf_path, hash: signature.signed_pdf_hash },
    summary: {
      title: categoryLabels[doc.prescription_category || 'RCE'] || 'Receita',
      number: null as string | null,
      signedAt: signature.signed_at,
      prescriber: { name: doc.physician_name, registration: doc.physician_registration },
      patient: doc.patient_name,
      medicines,
      text: medicines.length ? null : doc.text,
    },
  };
}

export async function publicPrescriptionResponse(request: Request, store: PublicPrescriptionStore) {
  const u = new URL(request.url);
  const found = await resolve(u.searchParams.get('ref') || '', store);
  if (u.searchParams.get('file') !== '1') {
    await store.audit(found.doc, 'prescription.public_view');
    return json({ prescription: { ...found.summary, file: true } });
  }
  const bytes = await store.download(found.file.path);
  if (!bytes || createHash('sha256').update(bytes).digest('hex') !== found.file.hash.toLowerCase())
    throw new HttpError(503, 'Não foi possível recuperar o original assinado. Tente novamente.');
  await store.audit(found.doc, 'prescription.public_download');
  return new Response(bytes as Uint8Array<ArrayBuffer>, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="receita-assinada.pdf"',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

function supabaseStore(): PublicPrescriptionStore {
  const db = adminClient();
  const fail = () => new HttpError(503, 'Não foi possível acessar o banco. Tente novamente.');
  return {
    async document(id) {
      const r = await db
        .from('clinical_documents')
        .select(
          'id,clinic_id,author_id,kind,prescription_category,status,version,patient_name,physician_name,physician_registration,text,rce_fields,signed_pdf_path',
        )
        .eq('id', id)
        .maybeSingle();
      if (r.error) throw fail();
      return r.data as Doc | null;
    },
    async emission(id) {
      const r = await db
        .from('sncr_rce_emissions')
        .select('environment,number,snapshot,signed_pdf_path,signed_pdf_hash,signed_at')
        .eq('document_id', id)
        .eq('state', 'SIGNED')
        .maybeSingle();
      // Banco sem a tabela da RCE numerada: segue só com a assinatura comum.
      if (r.error && ['42P01', 'PGRST205'].includes(r.error.code)) return null;
      if (r.error) throw fail();
      return r.data as Emission | null;
    },
    async signature(id, version) {
      const r = await db
        .from('digital_signatures')
        .select('signed_pdf_hash,signed_pdf_storage_path,signed_at')
        .eq('document_id', id)
        .eq('document_version', version)
        .eq('status', 'SIGNED')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (r.error) throw fail();
      return r.data as Signature | null;
    },
    async download(path) {
      const r = await db.storage.from('clinical-files').download(path);
      return r.error || !r.data ? null : new Uint8Array(await r.data.arrayBuffer());
    },
    async audit(doc, action) {
      // Falha de auditoria não bloqueia a farmácia, mas fica no log do servidor.
      const r = await db.from('audit_events').insert({
        clinic_id: doc.clinic_id,
        actor_id: doc.author_id,
        action,
        entity_type: 'clinical_documents',
        entity_id: doc.id,
        context: { public: true, via: 'qr' },
      });
      if (r.error) console.error('Auditoria da conferência pública falhou:', r.error.code);
    },
  };
}

/** GET /api/prescription-check?ref=<id>.<código>[&file=1] — sem login. */
export async function publicPrescription(request: Request) {
  try {
    return await publicPrescriptionResponse(request, supabaseStore());
  } catch (error) {
    return error instanceof HttpError
      ? json({ error: error.message }, error.status)
      : json({ error: 'Não foi possível concluir a consulta.' }, 500);
  }
}
