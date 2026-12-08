'use client';
// Lógica da mesclagem de fichas: sugestões, comparação, mesclar e desfazer (rota /api/patient-merge).
import { apiFetch as fetch } from '@/lib/supabase/http';
import { useCallback, useEffect, useState } from 'react';
import {
  fields,
  type Field,
  type Patient,
  type PatientInput,
} from '@/lib/patient-fields';
import type { DuplicateReason } from '@/lib/patient-duplicates';

export type Brief = {
  id: string;
  name: string;
  dob: string;
  cpf: string;
  phone: string;
  archived: boolean;
  created_at: number;
};
export type SuggestedPair = { a: Brief; b: Brief; reasons: DuplicateReason[] };
export type Counts = Record<
  | 'consultations'
  | 'documents'
  | 'attachments'
  | 'exams'
  | 'imports'
  | 'appointments',
  number | null
>;
export type Side = { patient: Patient; counts: Counts };
export type MergeRecord = {
  id: string;
  primary: { id: string; name: string };
  absorbed: { id: string; name: string };
  fields: string[];
  merged_at: number;
  undone_at: number | null;
};

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: 'no-store', ...init });
  const d = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok)
    throw Object.assign(new Error(d.error || 'Não foi possível concluir.'), {
      data: d,
      status: r.status,
    });
  return d;
}
const post = <T>(action: string, payload: unknown) =>
  call<T>(`/api/patient-merge?action=${action}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Patient-Merge-Action': '1',
    },
    body: JSON.stringify(payload),
  });

/** Valor inicial de cada campo: o da principal; se estiver vazio, o da outra ficha. */
export function initialChoice(
  keep: Patient,
  other: Patient,
): Record<Field, 'keep' | 'other'> {
  return Object.fromEntries(
    fields.map((f) => [
      f,
      !String(keep[f] || '').trim() && String(other[f] || '').trim()
        ? 'other'
        : 'keep',
    ]),
  ) as Record<Field, 'keep' | 'other'>;
}

export function useDuplicates() {
  const [pairs, setPairs] = useState<SuggestedPair[]>([]),
    [total, setTotal] = useState(0),
    [history, setHistory] = useState<MergeRecord[]>([]),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(''),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    let alive = true;
    setBusy(true);
    Promise.all([
      call<{ pairs: SuggestedPair[]; total: number }>(
        '/api/patient-merge?view=duplicates',
      ),
      call<{ merges: MergeRecord[] }>('/api/patient-merge?view=history'),
    ])
      .then(([d, h]) => {
        if (!alive) return;
        setPairs(d.pairs);
        setTotal(d.total);
        setHistory(h.merges);
        setError('');
      })
      .catch((e) => alive && setError((e as Error).message))
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
  }, [revision]);
  const reload = useCallback(() => setRevision((r) => r + 1), []);
  const undo = useCallback(
    async (mergeId: string) => {
      await post('undo', { mergeId });
      reload();
    },
    [reload],
  );
  return { pairs, total, history, busy, error, reload, undo };
}

export function useCompare(a: string, b: string) {
  const [sides, setSides] = useState<{ a: Side; b: Side } | null>(null),
    [keepSide, setKeepSide] = useState<'a' | 'b'>('a'),
    [choice, setChoice] = useState<Record<Field, 'keep' | 'other'> | null>(
      null,
    ),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(''),
    [fieldErrors, setFieldErrors] = useState<Record<string, string>>({}),
    [conflict, setConflict] = useState(false),
    [done, setDone] = useState<{ primary: string; absorbed: string } | null>(
      null,
    );
  useEffect(() => {
    let alive = true;
    setBusy(true);
    call<{ a: Side; b: Side }>(
      `/api/patient-merge?view=compare&a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`,
    )
      .then((d) => {
        if (!alive) return;
        // Sugere como principal a ficha com mais histórico (empate: a mais antiga).
        const weight = (s: Side) =>
          Object.values(s.counts).reduce<number>((n, v) => n + (v || 0), 0);
        const side =
          weight(d.b) > weight(d.a) ||
          (weight(d.b) === weight(d.a) &&
            d.b.patient.created_at < d.a.patient.created_at)
            ? 'b'
            : 'a';
        setSides(d);
        setKeepSide(side);
        setChoice(
          side === 'a'
            ? initialChoice(d.a.patient, d.b.patient)
            : initialChoice(d.b.patient, d.a.patient),
        );
      })
      .catch((e) => alive && setError((e as Error).message))
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
  }, [a, b]);
  const keep = sides ? sides[keepSide] : null,
    other = sides ? sides[keepSide === 'a' ? 'b' : 'a'] : null;
  const chooseKeep = (side: 'a' | 'b') => {
    if (!sides) return;
    setKeepSide(side);
    const k = sides[side].patient,
      o = sides[side === 'a' ? 'b' : 'a'].patient;
    setChoice(initialChoice(k, o));
    setFieldErrors({});
  };
  const values: PatientInput | null =
    keep && other && choice
      ? (Object.fromEntries(
          fields.map((f) => [
            f,
            String((choice[f] === 'keep' ? keep : other).patient[f] || ''),
          ]),
        ) as PatientInput)
      : null;
  async function merge() {
    if (!keep || !other || !values) return;
    setBusy(true);
    setError('');
    setFieldErrors({});
    try {
      await post('merge', {
        keep: keep.patient.id,
        absorb: other.patient.id,
        keepVersion: keep.patient.version,
        absorbVersion: other.patient.version,
        values,
      });
      setDone({ primary: keep.patient.id, absorbed: other.patient.name });
    } catch (e) {
      const d = (
        e as Error & {
          data?: { fields?: Record<string, string>; conflict?: boolean };
        }
      ).data;
      setFieldErrors(d?.fields || {});
      setConflict(!!d?.conflict);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return {
    sides,
    keepSide,
    chooseKeep,
    keep,
    other,
    choice,
    setChoice,
    values,
    busy,
    error,
    fieldErrors,
    conflict,
    merge,
    done,
  };
}
