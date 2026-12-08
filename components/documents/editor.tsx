'use client';
import { useId, useState } from 'react';
import {
  documentKinds,
  documentTemplate,
  type ClinicalDocument,
} from '@/lib/document-fields';
import { Download, Hash, ShieldCheck, Key, Lock, Printer } from 'lucide-react';
import type { DocumentsController } from './use-documents';
import { DocumentAiBox } from './ai-box';
import { DocumentTemplates } from './templates';
import { useFeature } from '../plan';
import {
  isSignatureProviderId,
  signatureProviderLabel,
} from '@/lib/signature/providers';
import { prescriptionCategories, prescriptionSigningBlock, type PrescriptionCategory } from '@/lib/sncr/policy';
import { RceFieldsEditor, RcePanel, useRceEnvironment } from './rce-panel';
import {
  emptyRceFields,
  isNumberedCategory,
  numberedCategoryOf,
  numberedLabels,
  numberedStateLabel,
  rceReadinessMessage,
  rceReadinessProblems,
} from '@/lib/sncr/rce';
import { rceFieldsFromText, rceMedicinesBlank } from '@/lib/sncr/rce-text';
export function DocumentEditor({
  docs,
  prescription = false,
  initialAiSummary = '',
}: {
  docs: DocumentsController;
  prescription?: boolean;
  initialAiSummary?: string;
}) {
  const ai = useFeature('ia');
  const rceEnvironment = useRceEnvironment();
  const rceTest = rceEnvironment !== null;
  const [choosingProvider, setChoosingProvider] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  // Modo escolhido por receita nesta montagem do editor; padrão: sem numeração.
  const [rceModeFor, setRceModeFor] = useState<{ id: string; mode: 'sem' | 'com' } | null>(null);
  const [deliveryFor, setDeliveryFor] = useState<{ id: string; mode: 'manual' | 'digital' } | null>(null);
  const [rceSignProblem, setRceSignProblem] = useState<{ id: string; message: string } | null>(null);
  const [confirmSignFor, setConfirmSignFor] = useState<string | null>(null);
  const rceModeName = useId();
  // Validação expirada com a página aberta: revalida direto no mesmo provedor.
  const expiredProvider = isSignatureProviderId(docs.signatureExpired)
    ? docs.signatureExpired
    : undefined;
  const d = docs.draft;
  if (!d) return null;
  const isSigned = d.status === 'SIGNED' || d.status === 'SUPERSEDED';
  const isSigning = d.status === 'SIGNING';
  const isRecipe = d.kind === 'Receita';
  const myTemplates = docs.templates.filter((t) => (t.kind || 'Receita') === d.kind).length;
  const rceLocked = !!d.rce_emission;
  const category = d.prescription_category || 'RCE';
  const signingBlock = isRecipe ? prescriptionSigningBlock(category) : null;
  const noun = prescription ? 'receita' : 'documento';
  const manualAllowed = !isRecipe || category === 'RCE' || category === 'RET' || category === 'SIMPLES';
  // Receita: separa o fluxo rápido (imprimir PDF para assinatura manual) do fluxo eletrônico
  // (ICP-Brasil / RCE). Se já houver certificado conectado ou emissão iniciada, abre no digital.
  const defaultDelivery: 'manual' | 'digital' =
    !isRecipe || rceLocked || isSigned || isSigning || !!docs.signatureSession || !manualAllowed
      ? 'digital'
      : 'manual';
  const deliveryMode: 'manual' | 'digital' =
    !isRecipe || rceLocked || isSigned || isSigning || !manualAllowed
      ? 'digital'
      : deliveryFor?.id === d.id
        ? deliveryFor.mode
        : defaultDelivery;
  const isManualRecipe = isRecipe && deliveryMode === 'manual';
  // RCE tem dois caminhos, escolhidos na tela: sem numeração (transição até 03/03/2027, assina
  // pelo botão do rodapé) ou com numeração SNCR (passo a passo do RcePanel, só com SNCR ligado).
  // Os campos do modelo oficial valem para os dois. Notificações A e B só existem numeradas.
  const isRce = isRecipe && category === 'RCE';
  const rceMode: 'sem' | 'com' = rceLocked
    ? 'com'
    : rceModeFor?.id === d.id && rceTest
      ? rceModeFor.mode
      : 'sem';
  const numbered = isRecipe && isNumberedCategory(category) ? category : null;
  const showNumbered = !isManualRecipe && !!numbered && !isSigned && (numbered === 'RCE' || rceTest);
  const showRcePanel = showNumbered && (!isRce || rceMode === 'com');
  const rceSignInFooter = !isRce || rceMode === 'sem';
  const numberedName = numberedLabels[numbered || 'RCE'];

  function update(fields: Partial<ClinicalDocument>) {
    if (isSigned || isSigning || rceLocked) return;
    setConfirmSignFor(null);
    docs.setDraft({ ...d!, ...fields });
  }
  /**
   * RCE eletrônica: antes de abrir a assinatura, confere de uma vez os campos do modelo oficial,
   * o cadastro do paciente e os dados profissionais (mesma conferência do servidor).
   */
  function rceFieldsProblem() {
    if (!isRecipe || category !== 'RCE') return '';
    const p = docs.patient;
    return rceReadinessMessage(
      rceReadinessProblems({
        fields: d!.rce_fields || emptyRceFields(),
        registration: d!.physician_registration,
        patientCpf: p?.cpf,
        patientStreet: p?.street,
        patientNumber: p?.address_number,
        patientCity: p?.city,
        patientState: p?.state,
        officeAddress: docs.profile.letterhead_address,
        officePhone: docs.profile.letterhead_phone,
      }),
    );
  }
  const rceProblem = rceSignProblem?.id === d.id ? rceSignProblem.message : '';

  return (
    <>
      <h2 id="dialog-title">
        {rceLocked
          ? `${numberedName.short}${d.rce_emission!.environment === 'prd' ? '' : ' de teste'} ${d.rce_emission!.state === 'SIGNED' ? 'assinada' : 'em preparação'}`
          : isSigned
          ? prescription
            ? 'Receita assinada digitalmente'
            : 'Documento assinado digitalmente'
          : d.version
            ? `Editar ${noun}`
            : prescription
              ? 'Nova receita'
              : 'Novo documento'}
      </h2>

      {isRecipe && !isSigned && !isSigning && !rceLocked && (
        <div className="recipe-delivery-switch" role="group" aria-label="Forma de emissão da receita">
          <button
            type="button"
            className={isManualRecipe ? 'recipe-delivery-option active' : 'recipe-delivery-option'}
            aria-pressed={isManualRecipe}
            disabled={!manualAllowed}
            onClick={() => setDeliveryFor({ id: d.id, mode: 'manual' })}
          >
            <Printer size={15} aria-hidden />
            <span>
              <strong>Imprimir PDF (assinatura manual)</strong>
              <small>Fluxo direto: texto livre e PDF com timbre, sem certificado digital.</small>
            </span>
          </button>
          <button
            type="button"
            className={!isManualRecipe ? 'recipe-delivery-option active' : 'recipe-delivery-option'}
            aria-pressed={!isManualRecipe}
            onClick={() => setDeliveryFor({ id: d.id, mode: 'digital' })}
          >
            <ShieldCheck size={15} aria-hidden />
            <span>
              <strong>Assinar digitalmente (ICP-Brasil / RCE)</strong>
              <small>Certificado em nuvem e modelo oficial da Anvisa.</small>
            </span>
          </button>
        </div>
      )}

      {isRecipe && !isManualRecipe && (
        <p role="status" className="muted">
          {rceLocked
            ? numberedStateLabel(d.rce_emission!.state, numberedCategoryOf(category), d.rce_emission!.environment)
            : isSigned
            ? 'Assinatura digital registrada. Este documento não possui confirmação de integração ao SNCR.'
            : isSigning
              ? 'Assinatura em andamento. Aguarde a conclusão antes de entregar a receita.'
              : d.status === 'SIGNATURE_FAILED'
                ? 'Falha na assinatura. O conteúdo foi preservado para revisão.'
              : 'Rascunho. Salvar no prontuário ou gerar um PDF para assinatura manual não emite uma receita eletrônica.'}
          {!rceLocked && rceEnvironment !== 'prd' && ' A emissão integrada em produção ainda está indisponível.'}
        </p>
      )}
      {isRecipe && !isManualRecipe && !isSigned && signingBlock && <p role="status">{signingBlock}</p>}

      {docs.signatureNotice && (
        <output
          style={{
            display: 'block',
            padding: '10px 14px',
            marginBottom: '12px',
            borderRadius: '6px',
            fontSize: '13px',
            backgroundColor:
              docs.signatureNotice.type === 'success' ? 'var(--accent-soft)' : 'var(--danger-soft)',
            color:
              docs.signatureNotice.type === 'success' ? 'var(--success)' : 'var(--danger)',
            border: `1px solid ${
              docs.signatureNotice.type === 'success' ? 'var(--accent-border)' : 'var(--danger-border)'
            }`,
          }}
        >
          {docs.signatureNotice.message}
        </output>
      )}

      {isSigned ? (
        <div
          style={{
            padding: '12px 16px',
            backgroundColor: 'var(--accent-soft)',
            border: '1px solid var(--accent-border)',
            borderRadius: '6px',
            marginBottom: '16px',
            color: 'var(--success)',
            fontSize: '13px',
          }}
        >
          <strong>✓ Assinado Digitalmente • ICP-Brasil (PAdES)</strong>
          <p style={{ margin: '4px 0 0 0' }}>
            A assinatura digital foi registrada e o conteúdo está bloqueado para edição. Para realizar alterações, duplique-o como um novo rascunho.
          </p>
        </div>
      ) : !isManualRecipe ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 14px',
            backgroundColor: docs.signatureSession ? 'var(--info-soft)' : 'var(--surface)',
            border: `1px solid ${docs.signatureSession ? 'var(--info-border)' : 'var(--border)'}`,
            borderRadius: '6px',
            marginBottom: '16px',
            fontSize: '13px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {docs.signatureSession ? (
              <ShieldCheck size={18} color="var(--info)" />
            ) : (
              <Key size={18} color="var(--text-muted)" />
            )}
            <span>
              {docs.signatureSession ? (
                <>
                  <strong>{signatureProviderLabel(docs.signatureSession.provider)} conectado:</strong> {docs.signatureSession.cpf} · {docs.signatureSession.certificateAlias || docs.signatureSession.certificateSubject.slice(0, 40)}
                </>
              ) : docs.signatureExpired ? (
                `A validação do ${signatureProviderLabel(docs.signatureExpired)} expirou. Revalide para assinar; o documento continua aqui.`
              ) : (
                'Certificado digital ICP-Brasil não conectado nesta sessão.'
              )}
            </span>
          </div>
          {docs.signatureSession ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <button
                type="button"
                className="text-button"
                onClick={() => void docs.disconnectSignature()}
                style={{ fontSize: '12px' }}
              >
                Desconectar
              </button>
            </div>
          ) : expiredProvider ? (
            <button
              type="button"
              className="primary"
              onClick={() => void docs.connectSignature(expiredProvider)}
              style={{ padding: '4px 10px', fontSize: '12px', height: '30px' }}
            >
              Revalidar {signatureProviderLabel(expiredProvider)}
            </button>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <button
                type="button"
                className="secondary"
                onClick={() => void docs.connectSignature('birdid')}
                style={{ padding: '4px 10px', fontSize: '12px', height: '30px' }}
                title="Conectar certificado em nuvem Bird ID (Soluti)"
              >
                Bird ID
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => void docs.connectSignature('vidaas')}
                style={{ padding: '4px 10px', fontSize: '12px', height: '30px' }}
                title="Conectar certificado em nuvem VIDaaS (Valid)"
              >
                VIDaaS
              </button>
            </div>
          )}
        </div>
      ) : null}

      {docs.error && (
        <div className="capture-error" role="alert">
          {docs.error} Seu texto foi mantido para revisão.
        </div>
      )}
      <fieldset disabled={docs.busy || isSigned || isSigning || rceLocked} style={{ border: 0, padding: 0 }}>
        {!prescription && (
          <>
            <label htmlFor="doctype">Tipo de documento</label>
            <select
              id="doctype"
              value={d.kind}
              disabled={isSigned}
              onChange={(e) => {
                const nextKind = e.target.value;
                if (!d.text.trim()) {
                  update({ kind: nextKind, text: documentTemplate(nextKind) });
                } else {
                  update({ kind: nextKind });
                }
              }}
            >
              {documentKinds.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </>
        )}
        {isRecipe && (
          <label>
            Tipo de receituário
            <select value={category} onChange={(e) => update({ prescription_category: e.target.value as PrescriptionCategory })}>
              {Object.entries(prescriptionCategories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
        )}
        <div className="doc-form-grid">
          <label>
            Paciente
            <input value={d.patient_name} readOnly />
          </label>
          <label>
            {d.kind === 'Receita' ? 'Data (opcional)' : 'Data'}
            <input
              type="date"
              value={d.document_date || ''}
              readOnly={isSigned}
              onChange={(e) => update({ document_date: e.target.value })}
            />
          </label>
          <label>
            Nome profissional
            <input
              maxLength={180}
              value={d.physician_name}
              readOnly={isSigned}
              onChange={(e) => update({ physician_name: e.target.value })}
            />
          </label>
          <label>
            CRM/UF e RQE
            <input
              maxLength={120}
              value={d.physician_registration}
              readOnly={isSigned}
              onChange={(e) => update({ physician_registration: e.target.value })}
            />
          </label>
        </div>
        {d.consultation_id && (
          <label>
            <input
              type="checkbox"
              checked
              disabled={isSigned}
              onChange={() => update({ consultation_id: null })}
            />{' '}
            Vinculado à consulta selecionada
          </label>
        )}
        <div className="document-tools">
          {!isSigned && (
            <button
              type="button"
              className="secondary"
              title="Preenche o texto com a estrutura padrão deste tipo de documento"
              onClick={() => {
                if (!d.text.trim() || window.confirm('Substituir o texto atual pela estrutura padrão?'))
                  update({ text: documentTemplate(d.kind) });
              }}
            >
              {d.text.trim() ? 'Restaurar texto padrão' : 'Inserir estrutura padrão'}
            </button>
          )}
          {!prescription && !isSigned && (
            <button
              type="button"
              className="secondary"
              aria-expanded={templatesOpen}
              onClick={() => setTemplatesOpen((open) => !open)}
            >
              Meus modelos
              {myTemplates ? ` (${myTemplates})` : ''}
            </button>
          )}
          {d.kind === 'Receita' && category === 'RCE' && (
            <a
              href="/templates/Receituario-padrao.docx"
              download="Receituario-padrao.docx"
              className="secondary"
              style={{
                textDecoration: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '0 12px',
                height: '36px',
                fontSize: '13px',
              }}
              title="Baixar modelo em Word (.docx) para preenchimento externo"
            >
              <Download size={14} />
              Baixar modelo Word (.docx)
            </a>
          )}
          {ai && !isSigned && !isRecipe && (
            <DocumentAiBox
              key={`${d.id}:${d.kind}`}
              document={d}
              initialSummary={initialAiSummary}
              onApply={(text) => update({ text })}
            />
          )}
        </div>
        {!prescription && !isSigned && templatesOpen && (
          <section className="document-templates-box" aria-label={`Meus modelos de ${d.kind.toLowerCase()}`}>
            <DocumentTemplates key={`${d.id}:${d.kind}`} docs={docs} placeholder={templatePlaceholder(d.kind)} />
          </section>
        )}
        <textarea
          className="document-editor"
          aria-label="Texto do documento"
          maxLength={100000}
          value={d.text}
          readOnly={isSigned}
          onChange={(e) => update({ text: e.target.value })}
        />
      </fieldset>
      {showNumbered && (
        <div className="rce-disclosure">
          {isRce && (
            <fieldset className="rce-mode" disabled={docs.busy || isSigning || rceLocked}>
              <legend>Como emitir esta RCE</legend>
              <label className="rce-mode-option" data-selected={rceMode === 'sem'}>
                <input
                  type="radio"
                  name={rceModeName}
                  checked={rceMode === 'sem'}
                  onChange={() => setRceModeFor({ id: d.id, mode: 'sem' })}
                />
                <strong>Sem numeração</strong>
                <span>Assinatura digital no modelo oficial da Anvisa. Permitida até 03/03/2027.</span>
              </label>
              <label className="rce-mode-option" data-selected={rceMode === 'com'} data-disabled={!rceTest}>
                <input
                  type="radio"
                  name={rceModeName}
                  checked={rceMode === 'com'}
                  disabled={!rceTest}
                  onChange={() => setRceModeFor({ id: d.id, mode: 'com' })}
                />
                <strong>
                  <Hash size={14} aria-hidden /> Com numeração SNCR
                  {rceEnvironment === 'hmg' && ' (teste)'}
                </strong>
                <span>
                  {rceEnvironment === 'prd'
                    ? 'Número real do seu lote no SNCR, reservado e conferido antes de assinar.'
                    : rceEnvironment === 'hmg'
                      ? 'Ambiente de treinamento da Anvisa: sem validade para dispensação.'
                      : 'Ainda não ligada neste sistema. Por enquanto, use “Sem numeração”.'}
                </span>
              </label>
            </fieldset>
          )}
          <section aria-label={`${numberedName.short} eletrônica`} className="rce-fields-section">
            <h3>Dados da {numberedName.short} eletrônica</h3>
            <p className="rce-flow-note">
              {isRce &&
                'A receita assinada sai no modelo oficial da Anvisa com estes campos, e não com o texto acima. Até 3 medicamentos por receita: cada um ocupa uma página do modelo, com o mesmo número e uma só assinatura. '}
              O CPF e o endereço do paciente vêm do cadastro; o endereço e o telefone do consultório,
              dos seus dados profissionais.
              {!isRce &&
                ' Uma notificação por substância; o número sai da numeração eletrônica que a Vigilância Sanitária autorizou para você.'}
            </p>
            <fieldset disabled={docs.busy || isSigning || rceLocked} style={{ border: 0, padding: 0, margin: 0 }}>
              <RceFieldsEditor docs={docs} />
            </fieldset>
          </section>
          {/* Oculto (não desmontado) ao voltar para "sem numeração": mantém revisão e prévia. */}
          <div hidden={!showRcePanel}>
            <RcePanel key={d.id} docs={docs} />
          </div>
        </div>
      )}
      {isRecipe && category === 'RET' && !isSigned && (
        <p className="document-template-note">
          RET: duas vias com nome, idade e sexo do paciente (data de nascimento e sexo vêm do
          cadastro). Assinatura digital ICP-Brasil; sem numeração SNCR até 03/03/2027.
        </p>
      )}
      <div className="editor-actions">
        {rceLocked ? (
          <>
            <p className="rce-footer-note">
              Esta receita segue pelo passo a passo com numeração SNCR acima; o texto ficou fixado.
            </p>
            <button type="button" className="secondary" onClick={() => docs.open(d, undefined, true)}>
              Duplicar como novo rascunho
            </button>
          </>
        ) : isSigned ? (
          <>
            <button
              type="button"
              className="primary"
              disabled={docs.busy}
              onClick={() => void docs.pdf()}
            >
              Visualizar / Baixar PDF Assinado
            </button>
            <button
              type="button"
              className="secondary"
              disabled={docs.busy}
              onClick={() => docs.open(d, undefined, true)}
            >
              Duplicar como novo rascunho
            </button>
          </>
        ) : isManualRecipe ? (
          <>
            <button
              type="button"
              className="secondary"
              disabled={docs.busy || isSigning || rceLocked}
              onClick={() => void docs.save()}
            >
              Salvar rascunho
            </button>
            <button
              type="button"
              className="primary"
              disabled={docs.busy || isSigning || rceLocked || !d.text.trim() || !manualAllowed}
              onClick={() => void docs.pdf()}
            >
              <Printer size={15} aria-hidden />
              PDF para impressão e assinatura manual
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="secondary"
              disabled={docs.busy || isSigning || rceLocked}
              onClick={() => void docs.save()}
            >
              Salvar rascunho
            </button>
            <button
              type="button"
              className="secondary"
              disabled={docs.busy || isSigning || rceLocked || !d.text.trim() || (isRecipe && category !== 'RCE' && category !== 'RET' && category !== 'SIMPLES')}
              onClick={() => void docs.pdf()}
            >
              {isRecipe ? 'PDF para impressão e assinatura manual' : 'Prévia / PDF'}
            </button>
            {!docs.signatureSession && choosingProvider ? (
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  flexWrap: 'wrap',
                }}
              >
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  Escolher certificado:
                </span>
                <button
                  type="button"
                  className="primary"
                  disabled={docs.busy}
                  onClick={() => {
                    setChoosingProvider(false);
                    void docs.connectSignature('birdid');
                  }}
                >
                  Bird ID (Soluti)
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={docs.busy}
                  onClick={() => {
                    setChoosingProvider(false);
                    void docs.connectSignature('vidaas');
                  }}
                >
                  VIDaaS (Valid)
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setChoosingProvider(false)}
                >
                  Cancelar
                </button>
              </div>
            ) : !rceSignInFooter ? (
              <p className="rce-footer-note">Com numeração, a assinatura é feita no passo a passo acima.</p>
            ) : isManualRecipe ? (
          <>
            <button
              type="button"
              className="secondary"
              disabled={docs.busy || isSigning || rceLocked}
              onClick={() => void docs.save()}
            >
              Salvar rascunho
            </button>
            <button
              type="button"
              className="primary"
              disabled={docs.busy || isSigning || rceLocked || !d.text.trim() || !manualAllowed}
              onClick={() => void docs.pdf()}
            >
              <Printer size={15} aria-hidden />
              PDF para impressão e assinatura manual
            </button>
          </>
        ) : (
              <button
                type="button"
                className="primary"
                disabled={docs.busy || isSigning || rceLocked || !!signingBlock || docs.signingDocId === d.id || !d.text.trim()}
                style={{
                  backgroundColor: docs.signatureSession ? 'var(--success)' : undefined,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
                onClick={() => {
                  if (docs.signatureSession && !isSigning) {
                    // RCE com os campos do modelo em branco: propõe a partir do texto e pede
                    // conferência antes de assinar (nada vai para o modelo oficial sem revisão).
                    if (isRce && rceMedicinesBlank(d.rce_fields)) {
                      const proposed = rceFieldsFromText(d.rce_fields, d.text);
                      if (proposed) {
                        update({ rce_fields: proposed });
                        setRceSignProblem({
                          id: d.id,
                          message:
                            'Preenchi “Dados da RCE eletrônica”, abaixo do texto, com os medicamentos da receita. Confira nome, concentração, forma farmacêutica, quantidade e posologia e clique em “Assinar sem numeração” de novo.',
                        });
                        return;
                      }
                    }
                    const problem = rceFieldsProblem();
                    setRceSignProblem(problem ? { id: d.id, message: problem } : null);
                    if (problem) return;
                  }
                  if (!docs.signatureSession) {
                    if (expiredProvider) void docs.connectSignature(expiredProvider);
                    else setChoosingProvider(true);
                    return;
                  }
                  // Confirmação na própria tela: o navegador pode bloquear caixas de diálogo do
                  // site sem avisar, e aí o clique em assinar parecia não fazer nada.
                  setConfirmSignFor(d.id);
                }}
              >
                <Lock size={14} />
                {docs.signingDocId === d.id
                  ? `Assinando com ${signatureProviderLabel(docs.signatureSession?.provider)}…`
                  : isRce && docs.signatureSession
                    ? `Assinar sem numeração (${signatureProviderLabel(docs.signatureSession.provider)})`
                  : docs.signatureSession
                    ? `Finalizar e assinar (${signatureProviderLabel(docs.signatureSession.provider)})`
                    : expiredProvider
                      ? `Revalidar ${signatureProviderLabel(expiredProvider)} para assinar`
                      : 'Conectar certificado para assinar'}
              </button>
            )}
          </>
        )}
      </div>
      {confirmSignFor === d.id && docs.signatureSession && !isSigned && !isSigning && (
        <div className="sign-confirm" role="group" aria-label="Confirmar assinatura">
          <p>
            Revise o conteúdo antes de assinar com seu certificado{' '}
            {signatureProviderLabel(docs.signatureSession.provider)} ICP-Brasil. Depois da assinatura,{' '}
            {prescription ? 'a receita' : 'o documento'} fica bloqueado para edição.
            {isRecipe ? ' Esta receita será assinada pelo fluxo de transição, sem integração com o SNCR.' : ''}
          </p>
          <div className="sign-confirm-actions">
            <button
              type="button"
              className="primary"
              disabled={docs.busy}
              onClick={() => {
                setConfirmSignFor(null);
                void docs.sign(d.id);
              }}
            >
              Assinar agora
            </button>
            <button type="button" className="secondary" onClick={() => setConfirmSignFor(null)}>
              Voltar
            </button>
          </div>
        </div>
      )}
      {rceProblem && !rceLocked && !isSigned && (
        <p role="alert" className="rce-footer-note">
          {rceProblem}
        </p>
      )}
      {docs.error && (
        // O mesmo erro do topo, aqui embaixo, perto do botão que o causou.
        <p className="rce-footer-note sign-footer-error">{docs.error}</p>
      )}
      <output
        style={{
          display: 'block',
          fontSize: '12px',
          color: 'var(--text-muted)',
          margin: '6px 0',
        }}
      >
        {docs.busy
          ? 'Processando…'
          : isSigned
            ? 'Documento assinado digitalmente (imutável)'
            : docs.dirty
              ? 'Alterações não salvas'
              : d.version
                ? prescription
                  ? 'Rascunho salvo em “Receitas deste paciente” e na aba Documentos'
                  : 'Rascunho salvo na aba Documentos deste paciente'
                : 'Novo rascunho (ainda não salvo)'}
      </output>
      {docs.preview && (
        <>
          <p>
            {isSigned
              ? 'Arquivo original com assinatura digital ICP-Brasil.'
              : isRecipe ? 'PDF sem assinatura digital. Para a via física, imprima, revise os campos obrigatórios e assine manualmente.' : 'Prévia da versão salva. Use o visualizador para imprimir.'}
          </p>
          <iframe
            title="Prévia do documento em PDF"
            src={docs.preview}
            style={{ width: '100%', height: 440, border: '1px solid var(--border)' }}
          />
          <a
            className="secondary"
            href={docs.preview}
            download={isSigned ? 'documento_assinado.pdf' : 'documento.pdf'}
          >
            Baixar PDF {isSigned ? 'Assinado' : ''}
          </a>
        </>
      )}
    </>
  );
}

function templatePlaceholder(kind: string) {
  return (
    (
      {
        'Pedido de exames': 'Ex.: Rotina lítio',
        Atestado: 'Ex.: Afastamento 3 dias',
        'Declaração de comparecimento': 'Ex.: Comparecimento com acompanhante',
        Relatório: 'Ex.: Relatório para perícia',
        Encaminhamento: 'Ex.: Psicoterapia',
        Receita: 'Ex.: Sertralina 50 mg',
      } as Record<string, string>
    )[kind] || 'Nome do modelo'
  );
}
