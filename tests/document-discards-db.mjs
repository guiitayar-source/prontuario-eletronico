// Excluir rascunhos (migração 20261207200000) num Postgres em memória (PGlite), com tabelas mínimas
// sintéticas: só o autor exclui, só rascunho ou falha de assinatura, e nada sai de clinical_documents.
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const c = 'aaaaaaaa-0000-4000-8000-000000000001',
  other = 'aaaaaaaa-0000-4000-8000-000000000002';
const doctor = 'bbbbbbbb-0000-4000-8000-000000000001',
  colleague = 'bbbbbbbb-0000-4000-8000-000000000002',
  secretary = 'bbbbbbbb-0000-4000-8000-000000000003';
const doc = (n) => `cccccccc-0000-4000-8000-00000000000${n}`;

async function setup() {
  const db = new PGlite();
  await db.exec(`
 create role anon; create role authenticated; create role service_role;
 create schema auth;
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
 create table auth.users(id uuid primary key);
 create type public.clinic_role as enum ('owner','doctor','secretary');
 create table public.clinics(id uuid primary key);
 create table public.clinic_members(clinic_id uuid,user_id uuid,role public.clinic_role);
 create table public.clinical_documents(id uuid primary key,clinic_id uuid,author_id uuid,kind text,status text,version int default 1);
 create table public.sncr_rce_emissions(id uuid primary key default gen_random_uuid(),document_id uuid,state text);
 create table public.audit_events(clinic_id uuid,actor_id uuid,action text,entity_type text,entity_id text,context jsonb);
 create function public.has_clinic_role(c uuid, roles public.clinic_role[]) returns boolean language sql security definer stable as $$
  select exists(select 1 from public.clinic_members where clinic_id=c and user_id=auth.uid() and role=any(roles)) $$;
 grant usage on schema public,auth to authenticated,service_role,anon;
 insert into public.clinics values('${c}'),('${other}');
 insert into auth.users values('${doctor}'),('${colleague}'),('${secretary}');
 insert into public.clinic_members values('${c}','${doctor}','doctor'),('${c}','${colleague}','doctor'),('${c}','${secretary}','secretary');
 insert into public.clinical_documents(id,clinic_id,author_id,kind,status) values
  ('${doc(1)}','${c}','${doctor}','Receita','DRAFT'),
  ('${doc(2)}','${c}','${doctor}','Receita','SIGNATURE_FAILED'),
  ('${doc(3)}','${c}','${doctor}','Receita','SIGNED'),
  ('${doc(4)}','${c}','${colleague}','Receita','DRAFT'),
  ('${doc(5)}','${c}','${doctor}','Receita','DRAFT'),
  ('${doc(6)}','${c}','${doctor}','Receita','DRAFT');
 insert into public.sncr_rce_emissions(document_id,state) values('${doc(5)}','AWAITING_REVIEW'),('${doc(6)}','CANCELLED');
 `);
  await db.exec(
    await readFile(new URL('../supabase/migrations/20261207200000_document_discards.sql', import.meta.url), 'utf8'),
  );
  return db;
}
const as = (db, uid) => db.exec(`reset role; set role authenticated; set test.uid='${uid}';`);
const discard = (db, ids, clinic = c) =>
  db.query('select public.document_discard($1,$2::uuid[]) as n', [clinic, ids]).then((r) => r.rows[0].n);

test('o autor exclui rascunhos e falhas de assinatura; repetir não duplica', async () => {
  const db = await setup();
  await as(db, doctor);
  assert.equal(await discard(db, [doc(1), doc(2), doc(6)]), 3);
  assert.equal(await discard(db, [doc(1)]), 0);
  const seen = await db.query('select document_id from public.document_discards order by document_id');
  assert.deepEqual(seen.rows.map((r) => r.document_id), [doc(1), doc(2), doc(6)]);
  await db.exec('reset role');
  const kept = await db.query('select count(*)::int as n from public.clinical_documents');
  assert.equal(kept.rows[0].n, 6, 'nada sai de clinical_documents');
  const audit = await db.query("select count(*)::int as n from public.audit_events where action='document.discard'");
  assert.equal(audit.rows[0].n, 3);
});

test('assinado, de outro autor, com RCE numerada ou de quem não é médico: recusado', async () => {
  const db = await setup();
  await as(db, doctor);
  await assert.rejects(discard(db, [doc(3)]), /Só rascunhos/);
  await assert.rejects(discard(db, [doc(4)]), /Só quem escreveu/);
  await assert.rejects(discard(db, [doc(5)]), /RCE numerada/);
  await assert.rejects(discard(db, [doc(1)], other), /insufficient|privilege/i);
  await assert.rejects(discard(db, []), /1 a 200/);
  await as(db, secretary);
  await assert.rejects(discard(db, [doc(1)]), /insufficient|privilege/i);
  await db.exec('reset role');
  const n = await db.query('select count(*)::int as n from public.document_discards');
  assert.equal(n.rows[0].n, 0, 'lote recusado não exclui nada pela metade');
});

test('a secretária não lê a lista de excluídos', async () => {
  const db = await setup();
  await as(db, doctor);
  await discard(db, [doc(1)]);
  await as(db, secretary);
  assert.equal((await db.query('select * from public.document_discards')).rows.length, 0);
  await as(db, colleague);
  assert.equal((await db.query('select * from public.document_discards')).rows.length, 1);
});
