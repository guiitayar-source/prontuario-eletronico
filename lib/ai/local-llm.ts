import {
  TOOL_LABELS,
  isAllowedToolName,
  stripMarkdownForPlainText,
  type OpenAiToolDefinition,
} from '../clinical-assistant/tools.ts';

export const DEFAULT_LOCAL_LLM_MODEL = 'medgemma2:latest';
export const MAX_TOOL_ROUNDS = 8;
export const LOCAL_LLM_REQUEST_TIMEOUT_MS = 120_000;
const LOCAL_LLM_PROBE_TIMEOUT_MS = 5_000;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
};

export type ToolCall = {
  id?: string;
  type?: 'function';
  function: {
    name: string;
    arguments: string | Record<string, unknown>;
  };
};

export type ToolExecutionRecord = {
  name: string;
  label: string;
  ok: boolean;
  summary?: string;
};

export type LocalLlmConfig = {
  configured: boolean;
  url: string;
  model: string;
  error?: string;
};

export type LocalLlmProbeResult = {
  online: boolean;
  models: string[];
  modelFound: boolean;
  error?: string;
};

export type LocalToolLoopResult = {
  answer: string;
  trace: ToolExecutionRecord[];
  rounds: number;
  reachedLimit?: boolean;
};

/**
 * Valida que a URL configurada aponta estritamente para loopback local.
 * Garante que dados clínicos nunca saiam para APIs externas.
 */
export function validateLocalLlmUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    throw new Error(
      'Endereço do modelo local não configurado (NEXT_PUBLIC_LOCAL_LLM_URL).',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      'Endereço do modelo local inválido em NEXT_PUBLIC_LOCAL_LLM_URL.',
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      'Por segurança, o Assistente Clínico aceita apenas HTTP/HTTPS em endereço local.',
    );
  }

  if (parsed.username || parsed.password) {
    throw new Error(
      'Por segurança, a URL do modelo local não pode conter usuário ou senha.',
    );
  }

  const host = parsed.hostname.toLowerCase();
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(
      'Por segurança e privacidade, o Assistente Clínico aceita apenas endereços locais (localhost, 127.0.0.1 ou [::1]).',
    );
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
}

export function getLocalLlmConfig(): LocalLlmConfig {
  const rawUrl = process.env.NEXT_PUBLIC_LOCAL_LLM_URL || '';
  const model =
    (process.env.NEXT_PUBLIC_LOCAL_LLM_MODEL || '').trim() ||
    DEFAULT_LOCAL_LLM_MODEL;

  if (!rawUrl.trim()) {
    return {
      configured: false,
      url: '',
      model,
      error:
        'Defina NEXT_PUBLIC_LOCAL_LLM_URL (ex: http://127.0.0.1:11434/v1) para ativar o modelo local.',
    };
  }

  try {
    const validated = validateLocalLlmUrl(rawUrl);
    return { configured: true, url: validated, model };
  } catch (error) {
    return {
      configured: false,
      url: '',
      model,
      error:
        error instanceof Error
          ? error.message
          : 'Configuração de LLM local inválida.',
    };
  }
}

function modelMatches(configuredModel: string, candidateId: string): boolean {
  const target = configuredModel.trim().toLowerCase();
  const candidate = candidateId.trim().toLowerCase();
  if (!target || !candidate) return false;
  return (
    candidate === target ||
    candidate.startsWith(`${target}:`) ||
    target.startsWith(`${candidate}:`)
  );
}

function combineSignals(
  timeoutMs: number,
  external?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException('Timeout', 'TimeoutError')),
    timeoutMs,
  );
  const onAbort = () => controller.abort(external?.reason);
  if (external) {
    if (external.aborted) controller.abort(external.reason);
    else external.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      external?.removeEventListener('abort', onAbort);
    },
  };
}

/**
 * Verifica disponibilidade do servidor local em /models sem trocar o modelo fixo.
 */
export async function probeLocalLlm(
  baseUrl: string,
  configuredModel: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<LocalLlmProbeResult> {
  const validated = validateLocalLlmUrl(baseUrl);
  const fetchImpl = options.fetchImpl ?? fetch;
  const { signal, cleanup } = combineSignals(
    LOCAL_LLM_PROBE_TIMEOUT_MS,
    options.signal,
  );
  try {
    const response = await fetchImpl(`${validated}/models`, {
      method: 'GET',
      cache: 'no-store',
      signal,
    });
    if (!response.ok) {
      return {
        online: false,
        models: [],
        modelFound: false,
        error: `Servidor local respondeu HTTP ${response.status}.`,
      };
    }
    const payload = (await response.json().catch(() => ({}))) as {
      data?: Array<{ id?: string }>;
      models?: Array<{ id?: string; name?: string }>;
    };
    const rawList = Array.isArray(payload.data)
      ? payload.data.map((item) => item?.id).filter((id): id is string => Boolean(id))
      : Array.isArray(payload.models)
        ? payload.models
            .map((item) => item?.id || item?.name)
            .filter((id): id is string => Boolean(id))
        : [];
    const modelFound =
      rawList.length === 0 ||
      rawList.some((id) => modelMatches(configuredModel, id));
    return {
      online: true,
      models: rawList,
      modelFound,
      error: modelFound
        ? undefined
        : `Modelo "${configuredModel}" não encontrado no servidor local.`,
    };
  } catch (error) {
    if (options.signal?.aborted) throw error;
    return {
      online: false,
      models: [],
      modelFound: false,
      error:
        'Não foi possível conectar ao modelo local. Verifique se o Ollama/llama.cpp está ativo e se OLLAMA_ORIGINS autoriza esta origem.',
    };
  } finally {
    cleanup();
  }
}

function parseToolArguments(
  raw: string | Record<string, unknown> | undefined,
): { ok: true; args: Record<string, unknown> } | { ok: false; error: string } {
  if (raw == null || raw === '') return { ok: true, args: {} };
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return { ok: true, args: raw };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Argumentos da ferramenta inválidos.' };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Argumentos devem formar um objeto JSON.' };
    }
    return { ok: true, args: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, error: 'Argumentos JSON malformados para a ferramenta.' };
  }
}

function labelForTool(name: string): string {
  return isAllowedToolName(name) ? TOOL_LABELS[name] : `Consultando ${name}`;
}

function summarizeToolResult(result: unknown): string | undefined {
  if (!result || typeof result !== 'object') return undefined;
  const record = result as Record<string, unknown>;
  if (typeof record.error === 'string') return record.error;
  for (const key of [
    'consultations',
    'exams',
    'documents',
    'prescriptions',
    'medications',
    'records',
  ]) {
    if (Array.isArray(record[key])) {
      return `${record[key].length} registro(s)`;
    }
  }
  return undefined;
}

async function callChatCompletions({
  baseUrl,
  model,
  messages,
  tools,
  toolChoice,
  temperature,
  fetchImpl,
  signal,
}: {
  baseUrl: string;
  model: string;
  messages: ChatMessage[];
  tools: OpenAiToolDefinition[];
  toolChoice: 'auto' | 'none';
  temperature: number;
  fetchImpl: typeof fetch;
  signal?: AbortSignal;
}) {
  const { signal: combinedSignal, cleanup } = combineSignals(
    LOCAL_LLM_REQUEST_TIMEOUT_MS,
    signal,
  );
  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({
        model,
        messages,
        tools,
        tool_choice: toolChoice,
        temperature,
        stream: false,
      }),
      signal: combinedSignal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new Error(
        'O modelo local demorou além do esperado para responder. Tente uma pergunta mais específica.',
      );
    }
    throw new Error(
      'Falha ao conectar ao modelo local. Confira se o Ollama/llama.cpp está em execução e se OLLAMA_ORIGINS autoriza esta origem.',
    );
  } finally {
    cleanup();
  }

  const data = (await response.json().catch(() => null)) as {
    choices?: Array<{ message?: ChatMessage }>;
    error?: { message?: string };
  } | null;

  if (!response.ok) {
    const detail = data?.error?.message ? ` (${data.error.message})` : '';
    throw new Error(
      `O servidor local retornou erro HTTP ${response.status}${detail}.`,
    );
  }

  const message = data?.choices?.[0]?.message;
  if (!message) {
    throw new Error('O modelo local devolveu uma resposta vazia ou inválida.');
  }
  return message;
}

export async function runLocalToolLoop({
  baseUrl,
  model,
  systemPrompt,
  messages,
  tools,
  executeTool,
  onToolActivity,
  maxRounds = MAX_TOOL_ROUNDS,
  temperature = 0.2,
  fetchImpl = fetch,
  signal,
}: {
  baseUrl: string;
  model: string;
  systemPrompt: string;
  messages: ChatMessage[];
  tools: OpenAiToolDefinition[];
  executeTool: (
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ) => Promise<unknown>;
  onToolActivity?: (activity: { name: string; label: string }) => void;
  maxRounds?: number;
  temperature?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<LocalToolLoopResult> {
  const validatedUrl = validateLocalLlmUrl(baseUrl);
  const conversation: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    ...messages,
  ];
  const trace: ToolExecutionRecord[] = [];

  for (let round = 0; round < maxRounds; round++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const assistantMessage = await callChatCompletions({
      baseUrl: validatedUrl,
      model,
      messages: conversation,
      tools,
      toolChoice: 'auto',
      temperature,
      fetchImpl,
      signal,
    });

    const toolCalls = Array.isArray(assistantMessage.tool_calls)
      ? assistantMessage.tool_calls
      : [];

    if (!toolCalls.length) {
      return {
        answer: stripMarkdownForPlainText(assistantMessage.content || ''),
        trace,
        rounds: round + 1,
      };
    }

    conversation.push({
      role: 'assistant',
      content: assistantMessage.content ?? null,
      tool_calls: toolCalls,
    });

    const batch = await Promise.all(
      toolCalls.map(async (tc, index) => {
        const name = tc.function?.name || '';
        const label = labelForTool(name);
        onToolActivity?.({ name, label });

        const parsed = parseToolArguments(tc.function?.arguments);
        let result: unknown;
        let ok = true;

        if (!parsed.ok) {
          ok = false;
          result = { error: parsed.error };
        } else {
          try {
            result = await executeTool(name, parsed.args, signal);
          } catch (error) {
            if (signal?.aborted) throw error;
            ok = false;
            result = {
              error:
                error instanceof Error
                  ? error.message
                  : 'Erro ao consultar o prontuário.',
            };
          }
        }

        const record: ToolExecutionRecord = {
          name,
          label,
          ok,
          summary: summarizeToolResult(result),
        };

        return {
          record,
          message: {
            role: 'tool' as const,
            tool_call_id: tc.id || `call_${round}_${index}`,
            name,
            content: JSON.stringify(result),
          },
        };
      }),
    );

    trace.push(...batch.map((item) => item.record));
    conversation.push(...batch.map((item) => item.message));
  }

  // Limite de rodadas atingido: solicita síntese final com o contexto já coletado.
  conversation.push({
    role: 'user',
    content:
      'Com base exclusivamente nas informações já obtidas pelas ferramentas acima, apresente sua resposta final objetiva citando as datas exatas (DD/MM/AAAA). Não solicite novas ferramentas.',
  });

  const finalMessage = await callChatCompletions({
    baseUrl: validatedUrl,
    model,
    messages: conversation,
    tools,
    toolChoice: 'none',
    temperature,
    fetchImpl,
    signal,
  });

  return {
    answer: stripMarkdownForPlainText(finalMessage.content || ''),
    trace,
    rounds: maxRounds,
    reachedLimit: true,
  };
}
