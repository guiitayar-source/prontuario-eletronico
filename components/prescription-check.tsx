'use client';
// Conferência pública da receita (rota /r/<id>.<código>, aberta pelo QR do PDF). Sem login:
// mostra os dados da receita assinada e o original para validar a assinatura no ITI.
// Regras do servidor em lib/supabase/public-prescription.ts.
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';

type Medicine = {
  name: string;
  concentration: string;
  pharmaceuticalForm: string;
  quantity: string;
  dosage: string;
};
type Prescription = {
  title: string;
  number: string | null;
  signedAt: string | null;
  prescriber: { name: string; registration: string };
  patient: string;
  medicines: Medicine[];
  text: string | null;
};

const dateTime = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        dateStyle: 'short',
        timeStyle: 'short',
      })
    : '—';

export default function PrescriptionCheck() {
  const params = useParams<{ ref: string }>();
  const ref = decodeURIComponent(String(params?.ref || ''));
  const [data, setData] = useState<Prescription | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    fetch('/api/prescription-check?ref=' + encodeURIComponent(ref), { cache: 'no-store' })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!alive) return;
        if (!r.ok) setError(body.error || 'Não foi possível consultar a receita.');
        else setData(body.prescription);
      })
      .catch(() => alive && setError('Sem conexão. Tente novamente.'));
    return () => {
      alive = false;
    };
  }, [ref]);
  const fileUrl = '/api/prescription-check?file=1&ref=' + encodeURIComponent(ref);
  return (
    <main className="prescription-check">
      <header>
        <span className="prescription-check-eyebrow">PsyWrite · conferência de receita</span>
        <h1>{data ? data.title : 'Conferência de receita'}</h1>
      </header>
      {!data && !error && <p role="status">Consultando…</p>}
      {error && (
        <p role="alert" className="prescription-check-alert">
          {error}
        </p>
      )}
      {data && (
        <>
          <p className="prescription-check-status" role="status">
            Receita assinada digitalmente em {dateTime(data.signedAt)}. Compare os dados abaixo com a
            receita apresentada.
          </p>
          <dl className="prescription-check-data">
            {data.number && (
              <>
                <dt>Número SNCR</dt>
                <dd>{data.number}</dd>
              </>
            )}
            <dt>Emitente</dt>
            <dd>
              {data.prescriber.name}
              {data.prescriber.registration && ` · ${data.prescriber.registration}`}
            </dd>
            <dt>Paciente</dt>
            <dd>{data.patient}</dd>
          </dl>
          {data.medicines.length > 0 ? (
            <ol className="prescription-check-items">
              {data.medicines.map((m, i) => (
                <li key={i}>
                  <strong>
                    {m.name} {m.concentration}
                  </strong>
                  <span>
                    {m.pharmaceuticalForm} · Quantidade: {m.quantity}
                  </span>
                  <span>{m.dosage}</span>
                </li>
              ))}
            </ol>
          ) : (
            data.text && <pre className="prescription-check-text">{data.text}</pre>
          )}
          <div className="prescription-check-actions">
            <a className="primary" href={fileUrl} target="_blank" rel="noreferrer">
              Abrir original assinado (PDF)
            </a>
            <a className="secondary" href="https://validar.iti.gov.br/" target="_blank" rel="noreferrer">
              Validar a assinatura no ITI
            </a>
            {data.number && (
              <a
                className="secondary"
                href={`https://sncr.anvisa.gov.br/receita/consultar?numero=${encodeURIComponent(data.number)}`}
                target="_blank"
                rel="noreferrer"
              >
                Consultar o número no SNCR
              </a>
            )}
          </div>
          <p className="prescription-check-note">
            Para validar no ITI, baixe o original assinado e envie o arquivo em validar.iti.gov.br.
            {data.number
              ? ' A dispensação é registrada no SNCR pela farmácia.'
              : ' Receita emitida sem numeração SNCR, como permite a regra de transição até 03/03/2027.'}
          </p>
        </>
      )}
    </main>
  );
}
