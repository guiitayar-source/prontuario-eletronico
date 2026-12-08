'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getLocalLlmConfig,
  probeLocalLlm,
  runLocalToolLoop,
  type ChatMessage,
  type ToolExecutionRecord,
} from '@/lib/ai/local-llm';
import {
  buildClinicalSystemPrompt,
  CLINICAL_ASSISTANT_TOOLS,
} from '@/lib/clinical-assistant/tools';
import { deidentifyClinicalSummary } from '@/lib/ai/pseudonymize';
import type { Patient } from '@/lib/patient-fields';
import { apiFetch } from '@/lib/supabase/http';

export type AssistantMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  toolTrace?: ToolExecutionRecord[];
  reachedLimit?: boolean;
  isDeidentified?: boolean;
  isError?: boolean;
};

export type LocalConnectionState = {
  status: 'idle' | 'checking' | 'online' | 'offline' | 'unconfigured';
  modelFound: boolean;
  error?: string;
};

export function useClinicalAssistant({
  patient,
  enabled,
  open,
  activeConsultationId,
}: {
  patient: Patient;
  enabled: boolean;
  open: boolean;
  activeConsultationId?: string;
}) {
  const config = useMemo(() => getLocalLlmConfig(), []);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState('');
  const [connection, setConnection] = useState<LocalConnectionState>(() => ({
    status: config.configured ? 'idle' : 'unconfigured',
    modelFound: false,
    error: config.error,
  }));

  const abortRef = useRef<AbortController | null>(null);
  const messagesRef = useRef<AssistantMessage[]>([]);
  messagesRef.current = messages;

  const checkConnection = useCallback(async () => {
    if (!config.configured) {
      setConnection({
        status: 'unconfigured',
        modelFound: false,
        error: config.error,
      });
      return;
    }
    setConnection((prev) => ({
      ...prev,
      status: 'checking',
      error: undefined,
    }));
    const result = await probeLocalLlm(config.url, config.model);
    setConnection({
      status: result.online ? 'online' : 'offline',
      modelFound: result.modelFound,
      error: result.error,
    });
  }, [config]);

  useEffect(() => {
    if (enabled && open && config.configured) {
      void checkConnection();
    }
  }, [enabled, open, config.configured, checkConnection]);

  // Isolamento estrito ao trocar de paciente: cancela qualquer chamada e limpa o chat em memória.
  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setMessages([]);
    setInput('');
    setActivity('');
    setBusy(false);
  }, [patient.id]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const clear = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setMessages([]);
    setActivity('');
    setBusy(false);
  }, []);

  const send = useCallback(
    async (
      rawPrompt: string,
      options: { isDeidentifiedSummary?: boolean; label?: string } = {},
    ) => {
      const prompt = rawPrompt.trim();
      if (!prompt || busy || !enabled) return;

      if (!config.configured) {
        setMessages((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            role: 'assistant',
            content:
              config.error ||
              'Configure NEXT_PUBLIC_LOCAL_LLM_URL para conectar ao modelo local.',
            createdAt: new Date().toISOString(),
            isError: true,
          },
        ]);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const userEntry: AssistantMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        content: options.label || prompt,
        createdAt: new Date().toISOString(),
      };

      const historyForModel: ChatMessage[] = messagesRef.current
        .filter((m) => !m.isError)
        .slice(-10)
        .map((m) => ({ role: m.role, content: m.content }));
      historyForModel.push({ role: 'user', content: prompt });

      setMessages((prev) => [...prev, userEntry]);
      if (!options.label) setInput('');
      setBusy(true);
      setActivity('Analisando pergunta no modelo local…');

      const displayName = patient.social_name || patient.name;
      const todayIso = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
      }).format(new Date());

      try {
        const result = await runLocalToolLoop({
          baseUrl: config.url,
          model: config.model,
          systemPrompt: buildClinicalSystemPrompt({
            patientDisplayName: displayName,
            todayIso,
            activeConsultationId,
          }),
          messages: historyForModel,
          tools: CLINICAL_ASSISTANT_TOOLS,
          signal: controller.signal,
          onToolActivity: ({ label }) => {
            setActivity(`${label}…`);
          },
          executeTool: async (name, args, signal) => {
            const query = new URLSearchParams({
              patientId: patient.id,
              tool: name,
            });
            if (args && Object.keys(args).length > 0) {
              query.set('args', JSON.stringify(args));
            }
            const response = await apiFetch(
              `/api/clinical-assistant?${query.toString()}`,
              { signal },
            );
            const payload = (await response.json().catch(() => ({}))) as {
              data?: unknown;
              error?: string;
            };
            if (!response.ok) {
              throw new Error(
                payload.error || 'Não foi possível ler os dados do paciente.',
              );
            }
            setActivity('Sintetizando resposta clínica…');
            return payload.data ?? {};
          },
        });

        setConnection((prev) => ({
          ...prev,
          status: 'online',
          modelFound: true,
          error: undefined,
        }));

        const rawContent =
          result.answer ||
          'O modelo local não retornou texto. Tente reformular a solicitação.';
        const shouldDeidentify =
          Boolean(options.isDeidentifiedSummary) ||
          /\bdesidentificad[oa]|\banonimizad[oa]/i.test(prompt);
        const content = shouldDeidentify
          ? deidentifyClinicalSummary(rawContent, patient)
          : rawContent;

        setMessages((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            role: 'assistant',
            content,
            createdAt: new Date().toISOString(),
            toolTrace: result.trace,
            reachedLimit: result.reachedLimit,
            isDeidentified: shouldDeidentify,
          },
        ]);
      } catch (error) {
        if (controller.signal.aborted) {
          setMessages((prev) => [
            ...prev,
            {
              id: crypto.randomUUID(),
              role: 'assistant',
              content: 'Consulta interrompida pelo usuário.',
              createdAt: new Date().toISOString(),
              isError: true,
            },
          ]);
        } else {
          const msg =
            error instanceof Error
              ? error.message
              : 'Não foi possível concluir a consulta no modelo local.';
          setMessages((prev) => [
            ...prev,
            {
              id: crypto.randomUUID(),
              role: 'assistant',
              content: msg,
              createdAt: new Date().toISOString(),
              isError: true,
            },
          ]);
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setBusy(false);
        setActivity('');
      }
    },
    [activeConsultationId, busy, config, enabled, patient],
  );

  return {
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
  };
}
