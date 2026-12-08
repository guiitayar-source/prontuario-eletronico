'use client';
import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  FileText,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { deidentifyClinicalSummary } from '@/lib/ai/pseudonymize';
import { QUICK_ACTIONS } from '@/lib/clinical-assistant/tools';
import type { Patient } from '@/lib/patient-fields';
import { useClinicalAssistant } from './use-clinical-assistant';

export function ClinicalAssistantDrawer({
  patient,
  open,
  onClose,
  activeConsultationId,
  onSendToReportAi,
}: {
  patient: Patient;
  open: boolean;
  onClose: () => void;
  activeConsultationId?: string;
  onSendToReportAi: (deidentifiedSummary: string) => void;
}) {
  const {
    config,
    connection,
    checkConnection,
    messages,
    input,
    setInput,
    busy,
    activity,
    send,
    stop,
    clear,
  } = useClinicalAssistant({
    patient,
    enabled: true,
    open,
    activeConsultationId,
  });

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open && feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [open, messages, activity]);

  if (!open) return null;

  const displayName = patient.social_name || patient.name;

  async function copyMessage(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current));
      }, 2000);
    } catch {
      // Clipboard indisponível em contextos sem foco/permissão.
    }
  }

  const statusLabel =
    connection.status === 'unconfigured'
      ? 'Modelo local não configurado'
      : connection.status === 'checking'
        ? `Verificando ${config.model}…`
        : connection.status === 'online'
          ? connection.modelFound
            ? `${config.model} · 100% local`
            : `${config.model} não encontrado no servidor local`
          : connection.status === 'offline'
            ? `${config.model} indisponível`
            : `${config.model} · local`;

  const dotClass =
    connection.status === 'online' && connection.modelFound
      ? 'assistant-dot online'
      : connection.status === 'checking'
        ? 'assistant-dot checking'
        : 'assistant-dot offline';

  return (
    <aside
      className="assistant-drawer"
      aria-label="Assistente clínico"
    >
      <header className="assistant-header">
        <div className="assistant-title-wrap">
          <div className="assistant-title-row">
            <Sparkles size={16} aria-hidden />
            <h2>Assistente clínico</h2>
          </div>
          <div className="assistant-status-row">
            <span className={dotClass} aria-hidden />
            <span className="assistant-status-text">{statusLabel}</span>
            {config.configured && (
              <button
                type="button"
                className="assistant-icon-btn"
                title="Testar conexão com o servidor local"
                aria-label="Testar conexão com o servidor local"
                disabled={connection.status === 'checking' || busy}
                onClick={() => void checkConnection()}
              >
                <RefreshCw
                  size={13}
                  className={connection.status === 'checking' ? 'spin' : undefined}
                />
              </button>
            )}
          </div>
        </div>
        <div className="assistant-header-actions">
          {messages.length > 0 && (
            <button
              type="button"
              className="assistant-icon-btn"
              title="Limpar conversa"
              aria-label="Limpar conversa"
              onClick={clear}
            >
              <Trash2 size={15} />
            </button>
          )}
          <button
            type="button"
            className="assistant-icon-btn"
            title="Recolher assistente clínico"
            aria-label="Recolher assistente clínico"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
      </header>

      <div className="assistant-scope-bar">
        <ShieldCheck size={13} aria-hidden />
        <span>
          Somente leitura · restrito a <strong>{displayName}</strong>
        </span>
      </div>

      {connection.error && (
        <div className="assistant-notice" role="status">
          {connection.error}
        </div>
      )}

      <div className="assistant-quick-actions" aria-label="Ações rápidas">
        {QUICK_ACTIONS.map((action) => (
          <button
            key={action.id}
            type="button"
            className="secondary assistant-quick-btn"
            disabled={busy || !config.configured}
            onClick={() =>
              void send(action.prompt, {
                isDeidentifiedSummary: action.isDeidentifiedSummary,
                label: action.label,
              })
            }
          >
            {action.label}
          </button>
        ))}
      </div>

      <div className="assistant-feed" ref={feedRef}>
        {messages.length === 0 ? (
          <div className="assistant-empty">
            <p>
              Faça perguntas sobre o histórico clínico de{' '}
              <strong>{displayName}</strong> ou escolha uma ação rápida acima.
            </p>
            <ul>
              <li>Resumos longitudinais pré-consulta com datas exatas</li>
              <li>Linha do tempo de medicações e cruzamento com exames</li>
              <li>Resumo longitudinal desidentificado para redação de relatório com IA externa</li>
            </ul>
          </div>
        ) : (
          messages.map((msg) => (
            <article
              key={msg.id}
              className={
                msg.role === 'user'
                  ? 'assistant-msg assistant-msg-user'
                  : msg.isError
                    ? 'assistant-msg assistant-msg-error'
                    : 'assistant-msg assistant-msg-assistant'
              }
            >
              <div className="assistant-msg-body">{msg.content}</div>
              {msg.toolTrace && msg.toolTrace.length > 0 && (
                <details className="assistant-trace">
                  <summary>
                    Fontes consultadas ({msg.toolTrace.length})
                  </summary>
                  <ul>
                    {msg.toolTrace.map((item, idx) => (
                      <li key={`${item.name}-${idx}`}>
                        <span>{item.label}</span>
                        {item.summary && <small> · {item.summary}</small>}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {msg.reachedLimit && (
                <p className="assistant-limit-note">
                  Limite de consultas ao histórico atingido; resposta sintetizada com os dados coletados até aqui.
                </p>
              )}
              {msg.isDeidentified && (
                <p className="assistant-deid-note">
                  Dados identificadores removidos automaticamente — revise antes de enviar à IA externa.
                </p>
              )}
              {msg.role === 'assistant' && !msg.isError && (
                <div className="assistant-msg-actions">
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => void copyMessage(msg.id, msg.content)}
                  >
                    {copiedId === msg.id ? (
                      <>
                        <Check size={13} /> Copiado
                      </>
                    ) : (
                      <>
                        <Copy size={13} />{' '}
                        {msg.isDeidentified ? 'Copiar desidentificado' : 'Copiar'}
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() =>
                      onSendToReportAi(
                        deidentifyClinicalSummary(msg.content, patient),
                      )
                    }
                  >
                    <FileText size={13} /> Redigir relatório com IA
                  </button>
                </div>
              )}
            </article>
          ))
        )}

        {busy && (
          <div className="assistant-activity" role="status">
            <Loader2 size={14} className="spin" aria-hidden />
            <span>{activity || 'Consultando modelo local…'}</span>
          </div>
        )}
      </div>

      <form
        className="assistant-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <label className="sr-only" htmlFor="assistant-prompt-input">
          Pergunta ao assistente clínico
        </label>
        <textarea
          id="assistant-prompt-input"
          rows={2}
          value={input}
          disabled={busy || !config.configured}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send(input);
            }
          }}
          placeholder={
            config.configured
              ? 'Pergunte sobre evoluções, medicações, exames…'
              : 'Configure NEXT_PUBLIC_LOCAL_LLM_URL no ambiente local.'
          }
        />
        <div className="assistant-composer-footer">
          <small>Somente leitura · revise antes de usar.</small>
          {busy ? (
            <button
              type="button"
              className="secondary"
              onClick={stop}
            >
              <Square size={13} /> Parar
            </button>
          ) : (
            <button
              type="submit"
              className="primary"
              disabled={!input.trim() || !config.configured}
            >
              <Send size={13} /> Enviar
            </button>
          )}
        </div>
      </form>
    </aside>
  );
}
