'use client';
// Aba Duplicados (Pacientes): fichas que parecem ser da mesma pessoa, escolha manual de duas fichas,
// comparação e mesclagens feitas (com desfazer). Só para médico e titular.
import { apiFetch as fetch } from '@/lib/supabase/http';
import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { reasonLabels } from '@/lib/patient-duplicates';
import type { Patient } from '@/lib/patient-fields';
import { MergeCompare } from './compare';
import { useDuplicates, type Brief } from './use-patient-merge';

const dob = (v: string) => (v ? v.split('-').reverse().join('/') : '');
const describe = (p: Brief) =>
  [
    dob(p.dob) && `nasc. ${dob(p.dob)}`,
    p.cpf && `CPF ${p.cpf}`,
    p.archived && 'arquivada',
  ]
    .filter(Boolean)
    .join(' · ');

function PatientPicker({
  label,
  value,
  onPick,
}: {
  label: string;
  value: Patient | null;
  onPick: (p: Patient | null) => void;
}) {
  const [q, setQ] = useState(''),
    [list, setList] = useState<Patient[]>([]);
  useEffect(() => {
    if (value || q.trim().length < 2) return setList([]);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/patients?q=${encodeURIComponent(q)}`, {
        cache: 'no-store',
        signal: controller.signal,
      })
        .then((r) => r.json())
        .then((d: { patients?: Patient[] }) =>
          setList((d.patients || []).slice(0, 6)),
        )
        .catch(() => undefined);
    }, 200);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [q, value]);
  if (value)
    return (
      <div className="merge-picked">
        <span>
          {label}: <strong>{value.name}</strong>
        </span>
        <button className="secondary" onClick={() => onPick(null)}>
          Trocar
        </button>
      </div>
    );
  return (
    <div className="merge-picker">
      <label className="registry-search">
        <Search size={16} />
        <input
          aria-label={label}
          placeholder={`${label}: nome, CPF ou telefone`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </label>
      {list.length > 0 && (
        <ul>
          {list.map((p) => (
            <li key={p.id}>
              <button
                onClick={() => {
                  onPick(p);
                  setQ('');
                }}
              >
                {p.name}
                {p.dob && <small> · nasc. {dob(p.dob)}</small>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function DuplicatesPanel({
  onOpenId,
}: {
  onOpenId: (id: string) => void;
}) {
  const d = useDuplicates();
  const [compare, setCompare] = useState<{ a: string; b: string } | null>(null),
    [first, setFirst] = useState<Patient | null>(null),
    [second, setSecond] = useState<Patient | null>(null),
    [undoing, setUndoing] = useState<string | null>(null),
    [undoBusy, setUndoBusy] = useState(false),
    [undoError, setUndoError] = useState('');
  if (compare)
    return (
      <MergeCompare
        a={compare.a}
        b={compare.b}
        onBack={() => setCompare(null)}
        onOpenId={onOpenId}
        onMerged={() => {
          setFirst(null);
          setSecond(null);
          d.reload();
        }}
      />
    );
  async function undo(id: string) {
    setUndoBusy(true);
    setUndoError('');
    try {
      await d.undo(id);
      setUndoing(null);
    } catch (e) {
      setUndoError((e as Error).message);
    } finally {
      setUndoBusy(false);
    }
  }
  const active = d.history.filter((m) => !m.undone_at);
  return (
    <div className="merge-page">
      <section className="patient-search">
        <h2>Possíveis duplicados</h2>
        <p className="directory-count">
          Sugestões por nome igual ou contido no outro, CPF, data de nascimento,
          telefone ou e-mail. Confira na comparação antes de mesclar.
        </p>
        {d.error ? (
          <div className="capture-error" role="alert">
            {d.error}
            <button onClick={d.reload}>Tentar novamente</button>
          </div>
        ) : d.busy ? (
          <p className="directory-count">Procurando…</p>
        ) : d.pairs.length === 0 ? (
          <p className="directory-count">
            Nenhuma ficha parecida entre {d.total} cadastros.
          </p>
        ) : (
          d.pairs.map((p) => (
            <div className="directory-row merge-pair" key={p.a.id + p.b.id}>
              <div className="directory-person">
                <strong>{p.a.name}</strong>
                <small>{describe(p.a) || 'sem nascimento ou CPF'}</small>
              </div>
              <div className="directory-person">
                <strong>{p.b.name}</strong>
                <small>{describe(p.b) || 'sem nascimento ou CPF'}</small>
              </div>
              <small className="merge-reasons">
                {p.reasons.map((r) => reasonLabels[r]).join(', ')}
              </small>
              <button
                className="secondary"
                onClick={() => setCompare({ a: p.a.id, b: p.b.id })}
              >
                Comparar
              </button>
            </div>
          ))
        )}
      </section>
      <section className="patient-search">
        <h2>Escolher duas fichas</h2>
        <p className="directory-count">
          Para um caso que não apareceu nas sugestões.
        </p>
        <div className="merge-pickers">
          <PatientPicker
            label="Primeira ficha"
            value={first}
            onPick={setFirst}
          />
          <PatientPicker
            label="Segunda ficha"
            value={second}
            onPick={setSecond}
          />
        </div>
        <footer className="merge-actions">
          <button
            className="primary"
            disabled={!first || !second || first.id === second.id}
            onClick={() =>
              first && second && setCompare({ a: first.id, b: second.id })
            }
          >
            Comparar
          </button>
        </footer>
      </section>
      {d.history.length > 0 && (
        <section className="patient-search">
          <h2>Mesclagens feitas</h2>
          {undoError && (
            <div className="capture-error" role="alert">
              {undoError}
            </div>
          )}
          {d.history.map((m) => (
            <div className="directory-row merge-pair" key={m.id}>
              <div className="directory-person">
                <strong>{m.absorbed.name}</strong> →{' '}
                <strong>{m.primary.name}</strong>
                <small>
                  {new Date(m.merged_at).toLocaleString('pt-BR')}
                  {m.undone_at &&
                    ` · desfeita em ${new Date(m.undone_at).toLocaleString('pt-BR')}`}
                </small>
              </div>
              {!m.undone_at && (
                <>
                  <button
                    className="secondary"
                    onClick={() => onOpenId(m.primary.id)}
                  >
                    Abrir ficha
                  </button>
                  <button
                    className="secondary"
                    disabled={undoBusy}
                    onClick={() => setUndoing(m.id)}
                  >
                    Desfazer
                  </button>
                </>
              )}
              {undoing === m.id && (
                <div
                  className="discard-confirm"
                  role="alertdialog"
                  aria-label="Confirmar desfazer"
                >
                  <p>
                    A ficha de {m.absorbed.name} volta a ser separada, com o
                    histórico dela. O que foi registrado na ficha principal
                    depois da mesclagem continua nela.
                  </p>
                  <button
                    className="secondary"
                    disabled={undoBusy}
                    onClick={() => setUndoing(null)}
                  >
                    Voltar
                  </button>
                  <button
                    className="primary"
                    disabled={undoBusy}
                    onClick={() => void undo(m.id)}
                  >
                    {undoBusy ? 'Desfazendo…' : 'Desfazer mesclagem'}
                  </button>
                </div>
              )}
            </div>
          ))}
          {active.length === 0 && (
            <p className="directory-count">Nenhuma mesclagem ativa.</p>
          )}
        </section>
      )}
    </div>
  );
}
