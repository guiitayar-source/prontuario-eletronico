'use client';
// Comparação lado a lado de duas fichas: escolhe a principal e, campo a campo, o valor que fica.
import { useState } from 'react';
import { fieldGroups } from '@/lib/patient-fields';
import { useCompare, type Counts, type Side } from './use-patient-merge';

const countLabels: [keyof Counts, string][] = [
  ['consultations', 'consultas'],
  ['documents', 'documentos'],
  ['attachments', 'anexos'],
  ['exams', 'exames'],
  ['imports', 'registros importados'],
  ['appointments', 'horários na agenda'],
];
const show = (f: string, v: string) =>
  f === 'dob' && v ? v.split('-').reverse().join('/') : v;

function Summary({ side }: { side: Side }) {
  const parts = countLabels
    .filter(([k]) => side.counts[k])
    .map(([k, label]) => `${side.counts[k]} ${label}`);
  return (
    <small>
      Criada em {new Date(side.patient.created_at).toLocaleDateString('pt-BR')}
      {' · '}
      {parts.length ? parts.join(', ') : 'sem histórico'}
    </small>
  );
}

export function MergeCompare({
  a,
  b,
  onBack,
  onOpenId,
  onMerged,
}: {
  a: string;
  b: string;
  onBack: () => void;
  onOpenId: (id: string) => void;
  onMerged: () => void;
}) {
  const m = useCompare(a, b);
  const [confirm, setConfirm] = useState(false);
  if (m.done)
    return (
      <section className="merge-compare">
        <div className="capture-notice" role="status">
          Fichas mescladas. A ficha de {m.done.absorbed} saiu da lista e o
          histórico dela agora aparece na ficha principal. Para desfazer, use
          Mesclagens feitas, na aba Duplicados.
        </div>
        <footer className="merge-actions">
          <button
            className="secondary"
            onClick={() => {
              onMerged();
              onBack();
            }}
          >
            Voltar aos duplicados
          </button>
          <button className="primary" onClick={() => onOpenId(m.done!.primary)}>
            Abrir ficha principal
          </button>
        </footer>
      </section>
    );
  if (!m.sides || !m.keep || !m.other || !m.choice)
    return (
      <section className="merge-compare">
        {m.error ? (
          <div className="capture-error" role="alert">
            {m.error}
          </div>
        ) : (
          <p className="directory-count">Carregando as fichas…</p>
        )}
        <footer className="form-actions">
          <button className="secondary" onClick={onBack}>
            Voltar
          </button>
        </footer>
      </section>
    );
  const { keep, other, choice } = m;
  const sides = [
    ['a', m.sides.a],
    ['b', m.sides.b],
  ] as const;
  return (
    <section className="merge-compare">
      <div className="registry-title">
        <div>
          <h2>Comparar fichas</h2>
          <p>
            Escolha a ficha que fica e, nos campos diferentes, o valor que deve
            permanecer. Consultas, documentos assinados e anexos não mudam de
            lugar: o histórico das duas passa a aparecer na ficha principal.
          </p>
        </div>
      </div>
      <fieldset className="merge-keep" disabled={m.busy}>
        <legend>Ficha principal</legend>
        {sides.map(([key, side]) => (
          <label key={key} className={m.keepSide === key ? 'selected' : ''}>
            <input
              type="radio"
              name="merge-keep"
              checked={m.keepSide === key}
              onChange={() => m.chooseKeep(key)}
            />
            <span>
              <strong>{side.patient.name}</strong>
              <Summary side={side} />
            </span>
          </label>
        ))}
      </fieldset>
      <table className="merge-table">
        <thead>
          <tr>
            <th scope="col">Campo</th>
            <th scope="col">Ficha principal</th>
            <th scope="col">Ficha absorvida</th>
          </tr>
        </thead>
        {fieldGroups.map((group) => {
          const rows = group.fields.filter(
            ([f]) => keep.patient[f] || other.patient[f],
          );
          if (!rows.length) return null;
          return (
            <tbody key={group.title}>
              <tr className="merge-group">
                <th colSpan={3} scope="rowgroup">
                  {group.title}
                </th>
              </tr>
              {rows.map(([f, label]) => {
                const kv = String(keep.patient[f] || ''),
                  ov = String(other.patient[f] || '');
                const same = kv === ov;
                return (
                  <tr key={f} aria-invalid={!!m.fieldErrors[f] || undefined}>
                    <th scope="row">
                      {label}
                      {m.fieldErrors[f] && (
                        <small className="field-error">
                          {m.fieldErrors[f]}
                        </small>
                      )}
                    </th>
                    {same ? (
                      <td colSpan={2} className="merge-same">
                        {show(f, kv)}
                      </td>
                    ) : (
                      (['keep', 'other'] as const).map((side) => {
                        const v = side === 'keep' ? kv : ov;
                        return (
                          <td key={side}>
                            <label className="merge-option">
                              <input
                                type="radio"
                                name={`merge-${f}`}
                                aria-label={`${label}: ${v ? show(f, v) : 'vazio'} (${side === 'keep' ? 'ficha principal' : 'ficha absorvida'})`}
                                checked={choice[f] === side}
                                disabled={m.busy}
                                onChange={() =>
                                  m.setChoice({ ...choice, [f]: side })
                                }
                              />
                              <span className={v ? '' : 'merge-empty'}>
                                {v ? show(f, v) : 'vazio'}
                              </span>
                            </label>
                          </td>
                        );
                      })
                    )}
                  </tr>
                );
              })}
            </tbody>
          );
        })}
      </table>
      {m.error && (
        <div className="capture-error" role="alert">
          {m.error}
          {m.conflict &&
            ' Volte e abra a comparação de novo para carregar a versão atual.'}
        </div>
      )}
      {/* A confirmação fica no rodapé fixo, onde estava o botão: aparece mesmo com a tabela longa. */}
      {confirm ? (
        <footer
          className="form-actions merge-confirm"
          role="alertdialog"
          aria-label="Confirmar mesclagem"
        >
          <p>
            A ficha de <strong>{other.patient.name}</strong> será absorvida pela
            de <strong>{keep.patient.name}</strong>. Ela sai da lista e da
            busca, e todo o histórico das duas passa a aparecer na ficha
            principal. Nada é apagado, e a mesclagem pode ser desfeita.
          </p>
          <button
            type="button"
            className="secondary"
            disabled={m.busy}
            onClick={() => setConfirm(false)}
          >
            Voltar
          </button>
          <button
            type="button"
            className="primary"
            disabled={m.busy}
            onClick={() => void m.merge().then(() => setConfirm(false))}
          >
            {m.busy ? 'Mesclando…' : 'Confirmar mesclagem'}
          </button>
        </footer>
      ) : (
        <footer className="form-actions">
          <button className="secondary" disabled={m.busy} onClick={onBack}>
            Voltar
          </button>
          <button
            className="primary"
            disabled={m.busy || m.conflict}
            onClick={() => setConfirm(true)}
          >
            Mesclar fichas
          </button>
        </footer>
      )}
    </section>
  );
}
