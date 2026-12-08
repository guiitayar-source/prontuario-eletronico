// Mesclagem de fichas (migração 20261208120000) num Postgres em memória (PGlite), com tabelas
// mínimas sintéticas: nada clínico é apagado, a absorvida aponta para a principal, o contexto clínico
// e os horários futuros passam para a principal, e desfazer devolve tudo.
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const c = 'aaaaaaaa-0000-4000-8000-000000000001',
  other = 'aaaaaaaa-0000-4000-8000-000000000002';
const doctor = 'bbbbbbbb-0000-4000-8000-000000000001',
  secretary = 'bbbbbbbb-0000-4000-8000-000000000003',
  outsider = 'bbbbbbbb-0000-4000-8000-000000000004';
const cond = 'cccccccc-0000-4000-8000-000000000001';

async function setup() {
  const db = new PGlite();
  await db.exec(`
 create role anon; create role authenticated; create role service_role;
 create schema auth;
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
 create table auth.users(id uuid primary key);
 create type public.clinic_role as enum ('owner','doctor','secretary');
 create type public.appointment_status as enum ('scheduled','in_progress','completed','cancelled','no_show');
 create table public.clinics(id uuid primary key);
 create table public.clinic_members(clinic_id uuid,user_id uuid,role public.clinic_role);
 create function public.has_clinic_role(c uuid, roles public.clinic_role[]) returns boolean language sql security definer stable as $$
  select exists(select 1 from public.clinic_members where clinic_id=c and user_id=auth.uid() and role=any(roles)) $$;
 create table public.patients (
  clinic_id uuid not null references public.clinics(id), id text not null, name text not null,
  social_name text, dob date, cpf text, rg text, gender text, occupation text, marital_status text, schooling text,
  nationality text, phone text, secondary_phone text, email text, preferred_contact text, zip_code text, street text,
  address_number text, complement text, neighborhood text, city text, state text, guardian_name text,
  guardian_relationship text, guardian_phone text, emergency_name text, emergency_relationship text,
  emergency_phone text, insurance text, insurance_number text, referral_source text, admin_notes text,
  search_text text not null default '', version integer not null default 1, archived_at timestamptz,
  primary key (clinic_id, id));
 create unique index patients_clinic_cpf_unique on public.patients (clinic_id, cpf) where cpf is not null and btrim(cpf) <> '';
 create table public.consultations(id uuid primary key default gen_random_uuid(), clinic_id uuid, patient_id text, text text);
 create table public.patient_conditions(id uuid primary key, clinic_id uuid, patient_id text, description text);
 create table public.patient_medications(id uuid primary key default gen_random_uuid(), clinic_id uuid, patient_id text, name text);
 create table public.patient_allergies(id uuid primary key default gen_random_uuid(), clinic_id uuid, patient_id text, substance text);
 create table public.appointments(id text primary key, clinic_id uuid, patient_id text, starts_at timestamptz, status public.appointment_status);
 create table public.audit_events(clinic_id uuid,actor_id uuid,action text,entity_type text,entity_id text,context jsonb);
 grant usage on schema public,auth to authenticated,service_role,anon;
 grant select, update on public.patients to authenticated;
 insert into public.clinics values('${c}'),('${other}');
 insert into auth.users values('${doctor}'),('${secretary}'),('${outsider}');
 insert into public.clinic_members values('${c}','${doctor}','doctor'),('${c}','${secretary}','secretary'),('${other}','${outsider}','owner');
 insert into public.patients(clinic_id,id,name,dob,cpf,phone) values
  ('${c}','keep','Ana Souza',null,null,'1188887777'),
  ('${c}','dup','Ana Ficticia Souza','1990-05-06','52998224725',null),
  ('${c}','third','Bruno Teste',null,null,null);
 insert into public.consultations(clinic_id,patient_id,text) values('${c}','dup','Evolução assinada da ficha duplicada');
 insert into public.patient_conditions values('${cond}','${c}','dup','F41.1 de teste');
 insert into public.patient_medications(clinic_id,patient_id,name) values('${c}','dup','Remédio sintético');
 insert into public.appointments values
  ('futuro','${c}','dup',now()+interval '3 days','scheduled'),
  ('passado','${c}','dup',now()-interval '3 days','completed');
 `);
  await db.exec(
    await readFile(
      new URL(
        '../supabase/migrations/20261208120000_patient_merge.sql',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  return db;
}
const as = (db, uid) =>
  db.exec(`reset role; set role authenticated; set test.uid='${uid}';`);
const patch = (over = {}) => ({
  name: 'Ana Ficticia Souza',
  dob: '1990-05-06',
  cpf: '52998224725',
  phone: '1188887777',
  ...over,
});
const merge = (
  db,
  {
    keep = 'keep',
    absorb = 'dup',
    kv = 1,
    av = 1,
    values = patch(),
    clinic = c,
  } = {},
) =>
  db
    .query('select public.patient_merge($1,$2,$3,$4,$5,$6::jsonb,$7) as r', [
      clinic,
      keep,
      absorb,
      kv,
      av,
      JSON.stringify(values),
      'ana ficticia souza',
    ])
    .then((r) => r.rows[0].r);
const row = async (db, id) =>
  (await db.query(`select * from public.patients where id=$1`, [id])).rows[0];

test('mescla: absorvida aponta para a principal, principal recebe os campos, nada clínico é apagado', async () => {
  const db = await setup();
  await as(db, doctor);
  const r = await merge(db);
  await db.exec('reset role');
  const keep = await row(db, 'keep'),
    dup = await row(db, 'dup');
  assert.equal(dup.merged_into, 'keep');
  assert.equal(
    dup.name,
    'Ana Ficticia Souza',
    'a absorvida guarda o cadastro original',
  );
  assert.equal(keep.name, 'Ana Ficticia Souza');
  assert.equal(keep.cpf, '52998224725', 'o CPF pode ir para a principal');
  assert.equal(keep.search_text, 'ana ficticia souza');
  assert.equal(keep.version, 2);
  const consult = await db.query(`select patient_id from public.consultations`);
  assert.deepEqual(
    consult.rows,
    [{ patient_id: 'dup' }],
    'consultas continuam na ficha de origem',
  );
  assert.equal(
    (await db.query(`select patient_id from public.patient_conditions`)).rows[0]
      .patient_id,
    'keep',
  );
  assert.equal(
    (await db.query(`select patient_id from public.patient_medications`))
      .rows[0].patient_id,
    'keep',
  );
  const appts = (
    await db.query(`select id,patient_id from public.appointments order by id`)
  ).rows;
  assert.deepEqual(appts, [
    { id: 'futuro', patient_id: 'keep' },
    { id: 'passado', patient_id: 'dup' },
  ]);
  const log = (await db.query(`select * from public.patient_merges`)).rows[0];
  assert.equal(log.id, r.merge_id);
  assert.deepEqual(Object.keys(log.applied).sort(), ['cpf', 'dob', 'name']);
  assert.deepEqual(log.primary_before, {
    cpf: null,
    dob: null,
    name: 'Ana Souza',
  });
  const audit = (
    await db.query(`select action,entity_id,context from public.audit_events`)
  ).rows;
  assert.equal(audit[0].action, 'patient.merge');
  assert.equal(audit[0].context.absorbed_id, 'dup');
});

test('desfazer devolve a ficha, o contexto clínico, a agenda e os campos', async () => {
  const db = await setup();
  await as(db, doctor);
  const { merge_id } = await merge(db);
  await db.query('select public.patient_unmerge($1,$2)', [c, merge_id]);
  await db.exec('reset role');
  const keep = await row(db, 'keep'),
    dup = await row(db, 'dup');
  assert.equal(dup.merged_into, null);
  assert.equal(keep.name, 'Ana Souza');
  assert.equal(keep.cpf, null);
  assert.equal(keep.phone, '1188887777');
  assert.equal(
    (await db.query(`select patient_id from public.patient_conditions`)).rows[0]
      .patient_id,
    'dup',
  );
  assert.equal(
    (
      await db.query(
        `select patient_id from public.appointments where id='futuro'`,
      )
    ).rows[0].patient_id,
    'dup',
  );
  assert.ok(
    (await db.query(`select undone_at from public.patient_merges`)).rows[0]
      .undone_at,
  );
  await as(db, doctor);
  await assert.rejects(
    db.query('select public.patient_unmerge($1,$2)', [c, merge_id]),
    /já foi desfeita/,
  );
});

test('desfazer não apaga o que mudou depois da mesclagem', async () => {
  const db = await setup();
  await as(db, doctor);
  const { merge_id } = await merge(db);
  await db.exec(
    `update public.patients set name='Ana Corrigida Souza', version=version+1 where id='keep'`,
  );
  await db.query('select public.patient_unmerge($1,$2)', [c, merge_id]);
  await db.exec('reset role');
  const keep = await row(db, 'keep');
  assert.equal(keep.name, 'Ana Corrigida Souza', 'nome editado depois fica');
  assert.equal(keep.cpf, null, 'CPF que veio da absorvida volta');
});

test('só médico ou titular da própria clínica mescla', async () => {
  const db = await setup();
  await as(db, secretary);
  await assert.rejects(merge(db), /insufficient_privilege|permission|privil/i);
  await as(db, outsider);
  await assert.rejects(merge(db), /insufficient_privilege|permission|privil/i);
  await assert.rejects(merge(db, { clinic: other }), /não encontrada/);
});

test('recusa versão antiga, ficha já mesclada, campo estranho e edição direta da absorvida', async () => {
  const db = await setup();
  await as(db, doctor);
  await assert.rejects(merge(db, { kv: 7 }), /outra janela/);
  await assert.rejects(
    merge(db, { values: { ...patch(), search_text: 'x' } }),
    /não permitido/,
  );
  await assert.rejects(merge(db, { absorb: 'keep' }), /diferentes/);
  await merge(db);
  await assert.rejects(
    merge(db, { keep: 'third', absorb: 'dup', av: 2 }),
    /já foi mesclada/,
  );
  await assert.rejects(
    db.exec(`update public.patients set phone='1' where id='dup'`),
    /edite a ficha principal/,
  );
  await assert.rejects(
    db.exec(`update public.patients set merged_into=null where id='dup'`),
    /Duplicados/,
  );
  await assert.rejects(
    merge(db, { keep: 'third', absorb: 'keep', av: 2 }),
    /reúne outras/,
  );
});
