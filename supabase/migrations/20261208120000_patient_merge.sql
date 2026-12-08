-- Mesclagem de fichas duplicadas (cadastro feito duas vezes, importação com nome incompleto etc.).
-- Nada clínico é apagado nem muda de dono: consultas, documentos, anexos, exames e histórico
-- importado continuam na ficha de origem (a assinatura da evolução inclui o identificador do
-- paciente) e o servidor os lê pelo grupo "principal + fichas absorvidas". A ficha absorvida
-- some da busca e passa a apontar para a principal. Só as listas vivas do contexto clínico
-- (diagnósticos, medicamentos, alergias) e os horários futuros da agenda passam para a principal,
-- e os ids movidos ficam registrados para o desfazer. Só médico ou titular mescla e desfaz.

alter table public.patients
 add column merged_into text,
 add column merged_at timestamptz,
 add constraint patients_merged_into_fk foreign key (clinic_id, merged_into) references public.patients(clinic_id, id),
 add constraint patients_merged_into_self check (merged_into is null or merged_into <> id);
create index patients_merged_into_idx on public.patients (clinic_id, merged_into) where merged_into is not null;

-- O CPF pode ficar na principal e na absorvida ao mesmo tempo: a unicidade vale só para fichas ativas.
drop index public.patients_clinic_cpf_unique;
create unique index patients_clinic_cpf_unique
  on public.patients (clinic_id, cpf)
  where cpf is not null and btrim(cpf) <> '' and merged_into is null;

-- merged_into só muda pelas funções abaixo, e a ficha absorvida não é editada.
create function public.guard_patient_merge()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if coalesce(current_setting('psywrite.patient_merge', true), '') = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    if new.merged_into is not null or new.merged_at is not null then
      raise exception 'A mesclagem de fichas é feita em Pacientes › Duplicados.' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.merged_into is distinct from old.merged_into or new.merged_at is distinct from old.merged_at then
    raise exception 'A mesclagem de fichas é feita em Pacientes › Duplicados.' using errcode = '42501';
  end if;
  if old.merged_into is not null then
    raise exception 'Esta ficha foi mesclada a outra; edite a ficha principal.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger patients_guard_merge before insert or update on public.patients
for each row execute function public.guard_patient_merge();

create table public.patient_merges (
 id uuid primary key default gen_random_uuid(),
 clinic_id uuid not null references public.clinics(id) on delete restrict,
 primary_id text not null,
 absorbed_id text not null,
 actor_id uuid not null references auth.users(id) on delete restrict,
 merged_at timestamptz not null default now(),
 -- Valores da principal antes e os que vieram da absorvida (só os campos que mudaram).
 primary_before jsonb not null,
 applied jsonb not null default '{}'::jsonb,
 -- Ids de linhas que passaram para a principal: {"conditions":[…],"medications":[…],"allergies":[…],"appointments":[…]}
 moved jsonb not null default '{}'::jsonb,
 undone_at timestamptz,
 undone_by uuid references auth.users(id) on delete restrict,
 foreign key (clinic_id, primary_id) references public.patients(clinic_id, id),
 foreign key (clinic_id, absorbed_id) references public.patients(clinic_id, id)
);
create unique index patient_merges_active on public.patient_merges (clinic_id, absorbed_id) where undone_at is null;
create index patient_merges_clinic on public.patient_merges (clinic_id, merged_at desc);
alter table public.patient_merges enable row level security;
revoke all on public.patient_merges from public, anon, authenticated;
grant select on public.patient_merges to authenticated;
create policy patient_merges_medical_read on public.patient_merges for select to authenticated
 using (public.has_clinic_role(clinic_id, array['owner','doctor']::public.clinic_role[]));

-- keep: ficha que fica; absorb: ficha absorvida; patch: valores finais dos campos cadastrais da
-- principal (já validados no servidor); search: texto de busca recalculado no servidor.
create function public.patient_merge(c uuid, keep text, absorb text, keep_version integer,
  absorb_version integer, patch jsonb, search text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  k public.patients; a public.patients; merge_id uuid;
  allowed text[] := array['name','social_name','dob','cpf','rg','gender','occupation','marital_status',
    'schooling','nationality','phone','secondary_phone','email','preferred_contact','zip_code','street',
    'address_number','complement','neighborhood','city','state','guardian_name','guardian_relationship',
    'guardian_phone','emergency_name','emergency_relationship','emergency_phone','insurance',
    'insurance_number','referral_source','admin_notes'];
  bad text; before jsonb; applied jsonb; merged jsonb;
  mc jsonb; mm jsonb; ma jsonb; mp jsonb;
begin
  if auth.uid() is null or not public.has_clinic_role(c, array['owner','doctor']::public.clinic_role[]) then
    raise insufficient_privilege;
  end if;
  if keep is null or absorb is null or keep = absorb then raise exception 'Escolha duas fichas diferentes.'; end if;
  if patch is null or jsonb_typeof(patch) <> 'object' then raise exception 'Dados da ficha principal inválidos.'; end if;
  select key into bad from jsonb_object_keys(patch) key where key <> all(allowed) limit 1;
  if bad is not null then raise exception 'Campo não permitido na mesclagem: %', bad; end if;
  if nullif(btrim(patch->>'name'), '') is null then raise exception 'A ficha principal precisa de nome.'; end if;

  -- Trava as duas na mesma ordem para evitar impasse entre duas janelas.
  perform 1 from public.patients where clinic_id = c and id in (keep, absorb) order by id for update;
  select * into k from public.patients where clinic_id = c and id = keep;
  if not found then raise exception 'Ficha principal não encontrada.'; end if;
  select * into a from public.patients where clinic_id = c and id = absorb;
  if not found then raise exception 'Ficha a absorver não encontrada.'; end if;
  if k.version <> keep_version or a.version <> absorb_version then
    raise exception 'Um dos cadastros foi alterado em outra janela. Reabra a comparação.' using errcode = '40001';
  end if;
  if k.merged_into is not null or a.merged_into is not null then
    raise exception 'Uma das fichas já foi mesclada. Atualize a lista.';
  end if;
  if k.archived_at is not null then raise exception 'Restaure a ficha principal antes de mesclar.'; end if;
  if exists (select 1 from public.patients where clinic_id = c and merged_into = absorb) then
    raise exception 'A ficha a absorver já reúne outras fichas; escolha-a como principal.';
  end if;

  before := to_jsonb(k);
  select coalesce(jsonb_object_agg(key, patch->key), '{}'::jsonb) into applied
    from jsonb_object_keys(patch) key
    where (patch->>key) is distinct from (before->>key);
  select coalesce(jsonb_object_agg(key, before->key), '{}'::jsonb) into before
    from jsonb_object_keys(applied) key;
  merged := to_jsonb(k) || patch;

  perform set_config('psywrite.patient_merge', 'on', true);
  -- Primeiro a absorvida sai da unicidade do CPF; depois a principal recebe os campos escolhidos.
  update public.patients set merged_into = keep, merged_at = now(), version = version + 1
    where clinic_id = c and id = absorb;
  update public.patients p set
    name = r.name, social_name = r.social_name, dob = r.dob, cpf = r.cpf, rg = r.rg, gender = r.gender,
    occupation = r.occupation, marital_status = r.marital_status, schooling = r.schooling,
    nationality = r.nationality, phone = r.phone, secondary_phone = r.secondary_phone, email = r.email,
    preferred_contact = r.preferred_contact, zip_code = r.zip_code, street = r.street,
    address_number = r.address_number, complement = r.complement, neighborhood = r.neighborhood,
    city = r.city, state = r.state, guardian_name = r.guardian_name,
    guardian_relationship = r.guardian_relationship, guardian_phone = r.guardian_phone,
    emergency_name = r.emergency_name, emergency_relationship = r.emergency_relationship,
    emergency_phone = r.emergency_phone, insurance = r.insurance, insurance_number = r.insurance_number,
    referral_source = r.referral_source, admin_notes = r.admin_notes,
    search_text = coalesce(search, p.search_text), version = p.version + 1
    from jsonb_populate_record(null::public.patients, merged) r
    where p.clinic_id = c and p.id = keep;

  with m as (update public.patient_conditions set patient_id = keep
    where clinic_id = c and patient_id = absorb returning id)
    select coalesce(jsonb_agg(id), '[]'::jsonb) into mc from m;
  with m as (update public.patient_medications set patient_id = keep
    where clinic_id = c and patient_id = absorb returning id)
    select coalesce(jsonb_agg(id), '[]'::jsonb) into mm from m;
  with m as (update public.patient_allergies set patient_id = keep
    where clinic_id = c and patient_id = absorb returning id)
    select coalesce(jsonb_agg(id), '[]'::jsonb) into ma from m;
  with m as (update public.appointments set patient_id = keep
    where clinic_id = c and patient_id = absorb and status = 'scheduled' and starts_at >= now() returning id)
    select coalesce(jsonb_agg(id), '[]'::jsonb) into mp from m;

  insert into public.patient_merges (clinic_id, primary_id, absorbed_id, actor_id, primary_before, applied, moved)
  values (c, keep, absorb, auth.uid(), before, applied,
    jsonb_build_object('conditions', mc, 'medications', mm, 'allergies', ma, 'appointments', mp))
  returning id into merge_id;

  insert into public.audit_events (clinic_id, actor_id, action, entity_type, entity_id, context)
  values (c, auth.uid(), 'patient.merge', 'patients', keep,
    jsonb_build_object('merge_id', merge_id, 'absorbed_id', absorb,
      'fields', (select coalesce(jsonb_agg(key), '[]'::jsonb) from jsonb_object_keys(applied) key)));
  return jsonb_build_object('merge_id', merge_id, 'primary_id', keep, 'absorbed_id', absorb);
end $$;
revoke all on function public.patient_merge(uuid, text, text, integer, integer, jsonb, text) from public, anon;
grant execute on function public.patient_merge(uuid, text, text, integer, integer, jsonb, text) to authenticated;

-- Desfaz: a absorvida volta a ser ficha ativa, o que passou para a principal volta (se ainda estiver
-- lá) e os campos que vieram da absorvida voltam ao valor anterior quando ninguém os alterou depois.
-- O que foi registrado na principal depois da mesclagem fica na principal.
create function public.patient_unmerge(c uuid, merge uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m public.patient_merges; k public.patients; restore jsonb; merged jsonb;
begin
  if auth.uid() is null or not public.has_clinic_role(c, array['owner','doctor']::public.clinic_role[]) then
    raise insufficient_privilege;
  end if;
  select * into m from public.patient_merges where id = merge and clinic_id = c for update;
  if not found then raise exception 'Mesclagem não encontrada.'; end if;
  if m.undone_at is not null then raise exception 'Esta mesclagem já foi desfeita.'; end if;
  perform 1 from public.patients where clinic_id = c and id in (m.primary_id, m.absorbed_id) order by id for update;
  select * into k from public.patients where clinic_id = c and id = m.primary_id;

  select coalesce(jsonb_object_agg(key, m.primary_before->key), '{}'::jsonb) into restore
    from jsonb_object_keys(m.applied) key
    where (to_jsonb(k)->>key) is not distinct from (m.applied->>key);
  merged := to_jsonb(k) || restore;

  perform set_config('psywrite.patient_merge', 'on', true);
  update public.patients p set
    name = r.name, social_name = r.social_name, dob = r.dob, cpf = r.cpf, rg = r.rg, gender = r.gender,
    occupation = r.occupation, marital_status = r.marital_status, schooling = r.schooling,
    nationality = r.nationality, phone = r.phone, secondary_phone = r.secondary_phone, email = r.email,
    preferred_contact = r.preferred_contact, zip_code = r.zip_code, street = r.street,
    address_number = r.address_number, complement = r.complement, neighborhood = r.neighborhood,
    city = r.city, state = r.state, guardian_name = r.guardian_name,
    guardian_relationship = r.guardian_relationship, guardian_phone = r.guardian_phone,
    emergency_name = r.emergency_name, emergency_relationship = r.emergency_relationship,
    emergency_phone = r.emergency_phone, insurance = r.insurance, insurance_number = r.insurance_number,
    referral_source = r.referral_source, admin_notes = r.admin_notes,
    -- O texto de busca é recalculado pelo servidor logo depois (lib/supabase/patient-merge.ts).
    version = p.version + 1
    from jsonb_populate_record(null::public.patients, merged) r
    where p.clinic_id = c and p.id = m.primary_id;
  begin
    update public.patients set merged_into = null, merged_at = null, version = version + 1
      where clinic_id = c and id = m.absorbed_id;
  exception when unique_violation then
    raise exception 'As duas fichas ficariam com o mesmo CPF. Apague o CPF de uma delas e tente de novo.';
  end;

  update public.patient_conditions set patient_id = m.absorbed_id
    where clinic_id = c and patient_id = m.primary_id
      and id in (select (jsonb_array_elements_text(coalesce(m.moved->'conditions', '[]')))::uuid);
  update public.patient_medications set patient_id = m.absorbed_id
    where clinic_id = c and patient_id = m.primary_id
      and id in (select (jsonb_array_elements_text(coalesce(m.moved->'medications', '[]')))::uuid);
  update public.patient_allergies set patient_id = m.absorbed_id
    where clinic_id = c and patient_id = m.primary_id
      and id in (select (jsonb_array_elements_text(coalesce(m.moved->'allergies', '[]')))::uuid);
  update public.appointments set patient_id = m.absorbed_id
    where clinic_id = c and patient_id = m.primary_id
      and id in (select jsonb_array_elements_text(coalesce(m.moved->'appointments', '[]')));

  update public.patient_merges set undone_at = now(), undone_by = auth.uid() where id = m.id;
  insert into public.audit_events (clinic_id, actor_id, action, entity_type, entity_id, context)
  values (c, auth.uid(), 'patient.unmerge', 'patients', m.primary_id,
    jsonb_build_object('merge_id', m.id, 'absorbed_id', m.absorbed_id));
  return jsonb_build_object('merge_id', m.id, 'primary_id', m.primary_id, 'absorbed_id', m.absorbed_id);
end $$;
revoke all on function public.patient_unmerge(uuid, uuid) from public, anon;
grant execute on function public.patient_unmerge(uuid, uuid) to authenticated;
notify pgrst, 'reload schema';
