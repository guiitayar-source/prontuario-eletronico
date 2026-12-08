'use client';
import { useAccess } from '../auth';
import { isClinicalRole } from '@/lib/roles';
import { apiFetch as fetch } from '@/lib/supabase/http';
import { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Check,
} from 'lucide-react';
import {
  fieldGroups,
  emptyPatient,
  formatBrazilPhone,
  formatCep,
  type Patient,
  type PatientInput,
} from '@/lib/patient-fields';
import { NavigationRail } from '../navigation-rail';
import { PatientSearch } from './search';
import { ImportPanel } from '../imports';
import { FhirExportPanel } from '../fhir-export';
import { DuplicatesPanel } from './duplicates';
export { PatientSearch };
export async function fetchPatient(id: string) {
  const r = await fetch(`/api/patients?id=${encodeURIComponent(id)}`, {
    cache: 'no-store',
  });
  const d = (await r.json()) as {
    patient: Patient;
    absorbed?: Patient['absorbed'];
    error?: string;
  };
  if (!r.ok) throw new Error(d.error || 'Não foi possível abrir o paciente.');
  // Ficha absorvida numa mesclagem: o servidor devolve a principal e as fichas mescladas a ela.
  return d.absorbed?.length ? { ...d.patient, absorbed: d.absorbed } : d.patient;
}
export function PatientForm({
  patient,
  onSaved,
  onCancel,
  onDirty,
}: {
  patient?: Patient;
  onSaved: (p: Patient) => void;
  onCancel: () => void;
  onDirty?: (dirty: boolean) => void;
}) {
  const [form, setForm] = useState<PatientInput>(
      patient
        ? {
            ...patient,
            phone: formatBrazilPhone(patient.phone || ''),
            secondary_phone: formatBrazilPhone(patient.secondary_phone || ''),
            guardian_phone: formatBrazilPhone(patient.guardian_phone || ''),
            emergency_phone: formatBrazilPhone(patient.emergency_phone || ''),
            zip_code: formatCep(patient.zip_code || ''),
          }
        : emptyPatient(),
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [errors, setErrors] = useState<Record<string, string>>({}),
    [conflict, setConflict] = useState(false),
    [discard, setDiscard] = useState(false),
    [cepStatus, setCepStatus] = useState('');
  const id = useRef(patient?.id || crypto.randomUUID());
  const lastCepRef = useRef((patient?.zip_code || '').replace(/\D/g, ''));
  const cepAbortRef = useRef<AbortController | null>(null);
  const initialForm = useRef<PatientInput>(form);
  const dirty = JSON.stringify(form) !== JSON.stringify(initialForm.current);

  useEffect(() => () => cepAbortRef.current?.abort(), []);

  async function lookupCep(digits: string) {
    if (digits.length !== 8 || digits === lastCepRef.current) return;
    lastCepRef.current = digits;
    cepAbortRef.current?.abort();
    const controller = new AbortController();
    cepAbortRef.current = controller;
    setCepStatus('Buscando endereço…');
    try {
      const r = await fetch(`/api/cep?cep=${digits}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      const d = (await r.json()) as {
        street?: string;
        neighborhood?: string;
        city?: string;
        state?: string;
        error?: string;
      };
      if (!r.ok) {
        setCepStatus(d.error || 'CEP não encontrado.');
        return;
      }
      setForm((prev) => ({
        ...prev,
        street: d.street || prev.street,
        neighborhood: d.neighborhood || prev.neighborhood,
        city: d.city || prev.city,
        state: d.state || prev.state,
      }));
      setCepStatus('');
      document.getElementById('patient-address_number')?.focus();
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setCepStatus('Não foi possível consultar o CEP agora.');
      }
    }
  }
  useEffect(() => {
    function warn(e: BeforeUnloadEvent) {
      if (dirty) {
        e.preventDefault();
      }
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  useEffect(() => {
    onDirty?.(dirty);
    return () => onDirty?.(false);
  }, [dirty, onDirty]);
  async function submit(e: React.SubmitEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setErrors({});
    try {
      const r = await fetch(
        `/api/patients?action=${patient ? 'update' : 'create'}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Patient-Action': '1',
          },
          body: JSON.stringify({
            ...form,
            id: id.current,
            version: patient?.version,
          }),
        },
      );
      const d = (await r.json()) as {
        patient: Patient;
        error?: string;
        fields?: Record<string, string>;
        conflict?: boolean;
      };
      if (!r.ok) {
        setErrors(d.fields || {});
        setConflict(!!d.conflict);
        throw new Error(d.error || 'Falha ao salvar.');
      }
      onSaved(d.patient);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="patient-form" onSubmit={submit}>
      <div className="registry-title">
        <div>
          <div className="eyebrow">DADOS CADASTRAIS</div>
          <h2>{patient ? 'Editar cadastro' : 'Novo paciente'}</h2>
          <p>
            Somente o nome é obrigatório. Complete os demais dados quando
            estiverem disponíveis.
          </p>
        </div>
      </div>
      {error && (
        <div className="capture-error" role="alert">
          {error}
        </div>
      )}
      {conflict && (
        <p className="capture-error">
          Suas alterações permanecem nesta tela para consulta. Cancele e reabra
          o cadastro para carregar a versão atual.
        </p>
      )}
      {fieldGroups.map((group, i) => (
        <details
          className="form-group"
          key={group.title}
          open={i < 2 || group.fields.some(([f]) => errors[f]) || undefined}
        >
          <summary>{group.title}</summary>
          <div className="form-grid">
            {group.fields.map(([f, label, type]) => (
              <label
                className={type === 'textarea' ? 'wide-field' : ''}
                key={f}
                htmlFor={`patient-${f}`}
              >
                <span>
                  {label}
                  {f === 'name' ? ' *' : ''}
                </span>
                {type === 'textarea' ? (
                  <textarea
                    id={`patient-${f}`}
                    value={form[f]}
                    maxLength={2000}
                    disabled={busy}
                    onChange={(e) => setForm({ ...form, [f]: e.target.value })}
                  />
                ) : (
                  <input
                    id={`patient-${f}`}
                    type={type}
                    inputMode={
                      type === 'tel'
                        ? 'tel'
                        : f === 'zip_code'
                          ? 'numeric'
                          : undefined
                    }
                    placeholder={
                      type === 'tel'
                        ? '(11) 99999-9999'
                        : f === 'zip_code'
                          ? '00000-000'
                          : undefined
                    }
                    autoComplete="off"
                    value={form[f]}
                    required={f === 'name'}
                    maxLength={
                      f === 'state' ? 2 : f === 'zip_code' ? 9 : 180
                    }
                    disabled={busy}
                    aria-invalid={!!errors[f]}
                    aria-describedby={errors[f] ? `error-${f}` : undefined}
                    onChange={(e) => {
                      let next = e.target.value;
                      if (type === 'tel') {
                        next = formatBrazilPhone(next);
                      } else if (f === 'zip_code') {
                        next = formatCep(next);
                        const digits = next.replace(/\D/g, '');
                        if (digits.length < 8) {
                          setCepStatus('');
                          lastCepRef.current = '';
                        } else {
                          void lookupCep(digits);
                        }
                      } else if (f === 'state') {
                        next = next.toUpperCase();
                      }
                      setForm((prev) => ({ ...prev, [f]: next }));
                    }}
                  />
                )}{' '}
                {f === 'zip_code' && cepStatus && !errors[f] && (
                  <small
                    role="status"
                    style={{ fontSize: '12px', color: 'var(--text-muted)' }}
                  >
                    {cepStatus}
                  </small>
                )}
                {errors[f] && (
                  <small id={`error-${f}`} className="field-error">
                    {errors[f]}
                  </small>
                )}
              </label>
            ))}
          </div>
        </details>
      ))}
      <footer className="form-actions">
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => (dirty ? setDiscard(true) : onCancel())}
        >
          Cancelar
        </button>
        <button className="primary" disabled={busy || conflict}>
          <Check size={17} />
          {busy ? 'Salvando…' : 'Salvar cadastro'}
        </button>
      </footer>
      {discard && (
        <div className="discard-confirm" role="alert">
          <p>Descartar as alterações ainda não salvas?</p>
          <button
            type="button"
            className="secondary"
            onClick={() => setDiscard(false)}
          >
            Continuar editando
          </button>
          <button type="button" className="primary danger" onClick={onCancel}>
            Descartar alterações
          </button>
        </div>
      )}
    </form>
  );
}
export function PatientDetails({
  patient,
  onUpdated,
  onDirty,
}: {
  patient: Patient;
  onUpdated: (p: Patient) => void;
  onDirty?: (dirty: boolean) => void;
}) {
  const owner = useAccess().role === 'owner';
  const [edit, setEdit] = useState(false),
    [archiving, setArchiving] = useState(false),
    [archiveError, setArchiveError] = useState('');
  async function toggleArchive() {
    const archive = !patient.archived_at;
    if (
      archive &&
      !window.confirm(
        'Arquivar este paciente? Ele deixa de aparecer na lista, na busca e na agenda. Nada é excluído e você pode restaurá-lo em Pacientes → Arquivados.',
      )
    )
      return;
    setArchiving(true);
    setArchiveError('');
    try {
      const r = await fetch(
        `/api/patients?action=${archive ? 'archive' : 'restore'}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Patient-Action': '1',
          },
          body: JSON.stringify({ id: patient.id, version: patient.version }),
        },
      );
      const d = (await r.json()) as { patient: Patient; error?: string };
      if (!r.ok) throw new Error(d.error || 'Falha ao arquivar.');
      onUpdated(d.patient);
    } catch (e) {
      setArchiveError((e as Error).message);
    } finally {
      setArchiving(false);
    }
  }
  if (edit)
    return (
      <PatientForm
        patient={patient}
        onDirty={onDirty}
        onCancel={() => setEdit(false)}
        onSaved={(p) => {
          onUpdated(p);
          setEdit(false);
        }}
      />
    );
  return (
    <section className="patient-details">
      <div className="registry-title">
        <div>
          <h2>Dados cadastrais</h2>
          <p>
            Atualizado em {new Date(patient.updated_at).toLocaleString('pt-BR')}
          </p>
        </div>
        <div className="registry-actions">
          {owner && (
            <button
              className="secondary"
              disabled={archiving}
              onClick={() => void toggleArchive()}
            >
              {patient.archived_at ? 'Restaurar paciente' : 'Arquivar paciente'}
            </button>
          )}
          <button className="primary" onClick={() => setEdit(true)}>
            Editar cadastro
          </button>
        </div>
      </div>
      {patient.archived_at && (
        <div className="capture-notice">
          Paciente arquivado em{' '}
          {new Date(patient.archived_at).toLocaleDateString('pt-BR')}: fora da
          lista, da busca e da agenda. O prontuário continua guardado.
        </div>
      )}
      {!!patient.absorbed?.length && (
        <div className="capture-notice">
          Esta ficha reúne também{' '}
          {patient.absorbed
            .map(
              (a) =>
                `${a.name} (mesclada em ${new Date(a.merged_at).toLocaleDateString('pt-BR')})`,
            )
            .join(', ')}
          . O histórico dessas fichas aparece aqui; para desfazer, use
          Pacientes › Duplicados.
        </div>
      )}
      {archiveError && (
        <div className="capture-error" role="alert">
          {archiveError}
        </div>
      )}
      {fieldGroups.map((group) => (
        <section className="detail-group" key={group.title}>
          <h3>{group.title}</h3>
          <dl>
            {group.fields.map(([f, label]) => (
              <div key={f} className={f === 'admin_notes' ? 'wide-field' : ''}>
                <dt>{label}</dt>
                <dd>
                  {f === 'dob' && patient[f]
                    ? patient[f].split('-').reverse().join('/')
                    : patient[f] || 'Não informado'}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </section>
  );
}
export default function Registry({
  onOpen,
  onOpenId,
  onAgenda,
  onConsultation,
  onTeam,
  onSettings,
}: {
  onOpen: (p: Patient) => void;
  onOpenId: (id: string) => void;
  onAgenda: () => void;
  onConsultation: () => void;
  onTeam: () => void;
  onSettings?: () => void;
}) {
  const [create, setCreate] = useState(false),
    [tab, setTab] = useState<'list' | 'archived' | 'transfer' | 'duplicates'>('list'),
    [transferBusy, setTransferBusy] = useState(false);
  const role = useAccess().role;
  const medical = isClinicalRole(role);
  return (
    <div className="app-shell">
      <NavigationRail
        active="patients"
        disabled={transferBusy}
        onAgenda={onAgenda}
        onConsultation={onConsultation}
        onTeam={onTeam}
        onSettings={onSettings}
      />
      <div className="main-shell">
        <main>
          {create ? (
            <PatientForm onCancel={() => setCreate(false)} onSaved={onOpen} />
          ) : (
            <>
              <div className="registry-title">
                <div>
                  <div className="eyebrow">CONSULTÓRIO</div>
                  <h1>Pacientes</h1>
                  <p>
                    {tab === 'archived'
                      ? 'Pacientes arquivados não aparecem na lista, na busca nem na agenda. Abra o cadastro para restaurar.'
                      : tab === 'list'
                      ? 'Busque um paciente no topo da página ou comece um novo cadastro.'
                      : tab === 'duplicates'
                      ? 'Junte fichas da mesma pessoa (cadastro feito duas vezes, nome incompleto na importação). Nada é apagado e dá para desfazer.'
                      : 'Traga prontuários de outro sistema ou exporte o prontuário de um paciente.'}
                  </p>
                </div>
                {tab === 'list' && (
                  <button className="primary" onClick={() => setCreate(true)}>
                    <Plus size={18} /> Novo paciente
                  </button>
                )}
              </div>
              {medical && (
                <div className="patient-tabs">
                  <button
                    className={tab === 'list' ? 'selected' : ''}
                    disabled={transferBusy}
                    onClick={() => setTab('list')}
                  >
                    Cadastros
                  </button>
                  {role === 'owner' && (
                    <button
                      className={tab === 'archived' ? 'selected' : ''}
                      disabled={transferBusy}
                      onClick={() => setTab('archived')}
                    >
                      Arquivados
                    </button>
                  )}
                  <button
                    className={tab === 'duplicates' ? 'selected' : ''}
                    disabled={transferBusy}
                    onClick={() => setTab('duplicates')}
                  >
                    Duplicados
                  </button>
                  <button
                    className={tab === 'transfer' ? 'selected' : ''}
                    onClick={() => setTab('transfer')}
                  >
                    Importar e exportar
                  </button>
                </div>
              )}
              {tab === 'duplicates' && medical ? (
                <DuplicatesPanel onOpenId={onOpenId} />
              ) : tab === 'transfer' && medical ? (
                <div className="imports-page">
                  <FhirExportPanel />
                  <ImportPanel
                    onOpenPatient={onOpenId}
                    onBusy={setTransferBusy}
                  />
                </div>
              ) : (
                <PatientSearch
                  key={tab}
                  searchable={tab === 'archived'}
                  archived={tab === 'archived'}
                  onOpen={onOpen}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
