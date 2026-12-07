-- Rascunhos excluídos da lista. Nada é apagado de clinical_documents (os gatilhos de assinatura e
-- de SNCR continuam protegendo a tabela); o rascunho só deixa de aparecer para a equipe. Só o
-- autor exclui, e só rascunho ou falha de assinatura sem RCE numerada em andamento.
create table public.document_discards (
 document_id uuid primary key references public.clinical_documents(id) on delete restrict,
 clinic_id uuid not null references public.clinics(id) on delete restrict,
 actor_id uuid not null references auth.users(id) on delete restrict,
 discarded_at timestamptz not null default now()
);
create index document_discards_clinic on public.document_discards(clinic_id);
alter table public.document_discards enable row level security;
revoke all on public.document_discards from public,anon,authenticated;
grant select on public.document_discards to authenticated;
create policy document_discards_medical_read on public.document_discards for select to authenticated
 using(public.has_clinic_role(clinic_id,array['owner','doctor']::public.clinic_role[]));

create function public.document_discard(c uuid,ids uuid[]) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare d public.clinical_documents; n integer:=0; i uuid;
begin
 if auth.uid() is null or not public.has_clinic_role(c,array['owner','doctor']::public.clinic_role[]) then raise insufficient_privilege; end if;
 if ids is null or cardinality(ids)=0 or cardinality(ids)>200 then raise exception 'Escolha de 1 a 200 rascunhos.'; end if;
 foreach i in array ids loop
  select * into d from public.clinical_documents where id=i and clinic_id=c;
  if not found then raise exception 'Rascunho não encontrado. Atualize a lista.'; end if;
  if d.author_id<>auth.uid() then raise exception 'Só quem escreveu o rascunho pode excluí-lo.'; end if;
  if d.status not in ('DRAFT','SIGNATURE_FAILED') then raise exception 'Só rascunhos podem ser excluídos; documentos assinados ou em assinatura ficam no prontuário.'; end if;
  if exists(select 1 from public.sncr_rce_emissions e where e.document_id=i and e.state<>'CANCELLED') then
   raise exception 'Esta receita tem uma RCE numerada em andamento e não pode ser excluída.';
  end if;
  insert into public.document_discards(document_id,clinic_id,actor_id) values(i,c,auth.uid()) on conflict(document_id) do nothing;
  if found then
   n:=n+1;
   insert into public.audit_events(clinic_id,actor_id,action,entity_type,entity_id,context)
   values(c,auth.uid(),'document.discard','clinical_documents',i::text,jsonb_build_object('status',d.status,'kind',d.kind,'version',d.version));
  end if;
 end loop;
 return n;
end $$;
revoke all on function public.document_discard(uuid,uuid[]) from public,anon;
grant execute on function public.document_discard(uuid,uuid[]) to authenticated;
notify pgrst,'reload schema';
