import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const root = new URL('../', import.meta.url).href;
register(
  'data:text/javascript,' +
    encodeURIComponent(
      `export async function resolve(s,c,next){if(s.startsWith('@/'))s=new URL(s.slice(2)+(/\\.[a-z]+$/.test(s)?'':'.ts'),${JSON.stringify(root)}).href;const r=await next(s,c);return r.url.endsWith('.json')?{...r,importAttributes:{type:'json'}}:r;}`,
    ),
  import.meta.url,
);

const {
  validateLocalLlmUrl,
  runLocalToolLoop,
} = await import('../lib/ai/local-llm.ts');
const {
  CLINICAL_ASSISTANT_TOOLS,
  ALLOWED_TOOL_NAMES,
  QUICK_ACTIONS,
  stripMarkdownForPlainText,
} = await import('../lib/clinical-assistant/tools.ts');

const base = 'https://psywrite.synthetic';
const actor = '10000000-0000-4000-8000-000000000001';
const clinic = '20000000-0000-4000-8000-000000000001';
const patientId = 'pac-001';
const consultationId = '30000000-0000-4000-8000-000000000001';

const envKeys = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
];
const savedEnv = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
const originalFetch = globalThis.fetch;

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: 'https://synthetic.invalid',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic-public',
});

let clinicFeatures = ['ia'];
let restResponses = {};
let restRequests = [];

globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
  if (url.origin !== 'https://synthetic.invalid') {
    throw new Error(`Chamada externa bloqueada em teste: ${url.href}`);
  }
  restRequests.push({
    method,
    pathname: url.pathname,
    search: url.search,
  });
  switch (url.pathname) {
    case '/auth/v1/user':
      return Response.json({ id: actor, aud: 'authenticated' });
    case '/rest/v1/clinic_members':
      return Response.json([{ clinic_id: clinic, role: 'doctor' }]);
    case '/rest/v1/rpc/session_is_strong':
      return Response.json(true);
    case '/rest/v1/clinic_features':
      return Response.json({ features: clinicFeatures });
  }
  // Fichas mescladas ao paciente aberto (patientGroup): nenhuma.
  if (url.pathname === '/rest/v1/patients' && url.searchParams.has('merged_into')) {
    return Response.json([]);
  }
  if (url.pathname in restResponses) {
    return Response.json(restResponses[url.pathname]);
  }
  return Response.json([]);
};

after(() => {
  globalThis.fetch = originalFetch;
  for (const k of envKeys) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

beforeEach(() => {
  clinicFeatures = ['ia'];
  restResponses = {};
  restRequests = [];
});

test('validateLocalLlmUrl aceita apenas loopback e rejeita endereços externos', () => {
  assert.equal(
    validateLocalLlmUrl('http://127.0.0.1:11434/v1/'),
    'http://127.0.0.1:11434/v1',
  );
  assert.equal(
    validateLocalLlmUrl('http://localhost:8080/v1'),
    'http://localhost:8080/v1',
  );
  assert.equal(
    validateLocalLlmUrl('http://[::1]:11434/v1'),
    'http://[::1]:11434/v1',
  );

  for (const bad of [
    '',
    'https://api.openai.com/v1',
    'http://192.168.1.50:11434/v1',
    'http://user:pass@127.0.0.1:11434/v1',
    'file:///etc/passwd',
    'not-a-url',
  ]) {
    assert.throws(() => validateLocalLlmUrl(bad));
  }
});

test('definições de tools nunca expõem patient_id no schema', () => {
  assert.equal(CLINICAL_ASSISTANT_TOOLS.length, ALLOWED_TOOL_NAMES.length);
  for (const tool of CLINICAL_ASSISTANT_TOOLS) {
    const props = Object.keys(tool.function.parameters.properties || {});
    assert.equal(props.includes('patient_id'), false, tool.function.name);
    assert.equal(props.includes('patientId'), false, tool.function.name);
  }
});

test('rota /api/clinical-assistant expõe apenas GET e checa feature ia', async () => {
  const routeModule = await import('../app/api/clinical-assistant/route.ts');
  assert.equal(typeof routeModule.GET, 'function');
  assert.equal(routeModule.POST, undefined);
  assert.equal(routeModule.PUT, undefined);
  assert.equal(routeModule.DELETE, undefined);

  clinicFeatures = [];
  const res = await routeModule.GET(
    new Request(
      `${base}/api/clinical-assistant?patientId=${patientId}&tool=get_patient_overview`,
      {
        method: 'GET',
        headers: { authorization: 'Bearer synthetic-token', origin: base },
      },
    ),
  );
  assert.equal(res.status, 403);
  assert.match((await res.json()).error, /plano desta clínica/);
});

test('endpoint recusa tool fora da allowlist e mantém consultas somente GET travadas no paciente aberto', async () => {
  const { GET } = await import('../app/api/clinical-assistant/route.ts');

  const badToolRes = await GET(
    new Request(
      `${base}/api/clinical-assistant?patientId=${patientId}&tool=delete_patient`,
      {
        method: 'GET',
        headers: { authorization: 'Bearer synthetic-token', origin: base },
      },
    ),
  );
  assert.equal(badToolRes.status, 422);

  restResponses['/rest/v1/patients'] = {
    id: patientId,
    name: 'Maria Clara',
    social_name: null,
    dob: '1988-04-12',
    gender: 'Feminino',
    occupation: 'Professora',
    marital_status: null,
    schooling: null,
    referral_source: null,
    created_at: '2026-01-10T10:00:00Z',
    cpf: '12345678900',
    phone: '11999999999',
  };
  restResponses['/rest/v1/consultations'] = [
    {
      id: consultationId,
      created_at: '2026-10-15T14:00:00Z',
      updated_at: '2026-10-15T14:30:00Z',
      finalized_at: '2026-10-15T14:30:00Z',
      status: 'FINALIZED',
      text: 'Paciente refere melhora do sono com sertralina 50 mg.',
      consultation_addenda: [],
    },
  ];

  const argsWithInjectedPatient = encodeURIComponent(
    JSON.stringify({ patient_id: 'outro-paciente-999', limit: 5 }),
  );
  const okRes = await GET(
    new Request(
      `${base}/api/clinical-assistant?patientId=${patientId}&tool=list_consultations&args=${argsWithInjectedPatient}`,
      {
        method: 'GET',
        headers: { authorization: 'Bearer synthetic-token', origin: base },
      },
    ),
  );
  assert.equal(okRes.status, 200);
  const body = await okRes.json();
  assert.equal(body.tool, 'list_consultations');
  assert.equal(body.data.consultations[0].date, '15/10/2026');

  // Nenhuma chamada ao Supabase REST (exceto auth/rpc que são GET/POST do framework auth) faz escrita em tabelas clínicas.
  const tableWrites = restRequests.filter(
    (r) => r.pathname.startsWith('/rest/v1/') && !r.pathname.startsWith('/rest/v1/rpc/') && r.method !== 'GET',
  );
  assert.deepEqual(tableWrites, []);

  // Toda query em consultations deve filtrar pelo patientId da sessão e nunca pelo injetado.
  const consultationQueries = restRequests.filter(
    (r) => r.pathname === '/rest/v1/consultations',
  );
  assert.equal(consultationQueries.length, 1);
  // O grupo do paciente aberto (ele e as fichas mescladas a ele); aqui, só ele.
  assert.match(consultationQueries[0].search, /patient_id=in\.%28pac-001%29/);
  assert.doesNotMatch(consultationQueries[0].search, /outro-paciente-999/);
});

test('list_exams filtra resultados corrigidos (supersedes_id) e resolve definições', async () => {
  const { GET } = await import('../app/api/clinical-assistant/route.ts');

  restResponses['/rest/v1/patients'] = {
    id: patientId,
    name: 'Maria Clara',
    social_name: null,
    dob: '1988-04-12',
    gender: null,
    occupation: null,
    marital_status: null,
    schooling: null,
    referral_source: null,
    created_at: '2026-01-10T10:00:00Z',
  };
  restResponses['/rest/v1/exam_definitions'] = [
    {
      id: 'def-litio',
      name: 'Litemia',
      aliases: ['Lítio sérico'],
      fields: [{ id: 'litio', name: 'Lítio sérico', type: 'number', unit: 'mEq/L' }],
    },
  ];
  restResponses['/rest/v1/exam_results'] = [
    {
      id: 'res-antigo',
      definition_id: 'def-litio',
      collected_on: '2026-09-01',
      laboratory: 'Lab A',
      method: '',
      specimen: 'Soro',
      values: { litio: { value: '1,9', unit: 'mEq/L', reference: '0,6 a 1,2' } },
      notes: 'Erro de digitação',
      supersedes_id: null,
      source: 'manual',
      created_at: '2026-09-01T10:00:00Z',
    },
    {
      id: 'res-corrigido',
      definition_id: 'def-litio',
      collected_on: '2026-09-01',
      laboratory: 'Lab A',
      method: '',
      specimen: 'Soro',
      values: { litio: { value: '0,8', unit: 'mEq/L', reference: '0,6 a 1,2' } },
      notes: '',
      supersedes_id: 'res-antigo',
      source: 'manual',
      created_at: '2026-09-02T10:00:00Z',
    },
  ];

  const res = await GET(
    new Request(
      `${base}/api/clinical-assistant?patientId=${patientId}&tool=list_exams`,
      {
        method: 'GET',
        headers: { authorization: 'Bearer synthetic-token', origin: base },
      },
    ),
  );
  assert.equal(res.status, 200);
  const { data } = await res.json();
  assert.equal(data.exams.length, 1);
  assert.equal(data.exams[0].id, 'res-corrigido');
  assert.equal(data.exams[0].collected_on, '01/09/2026');
  assert.equal(data.exams[0].parameters[0].name, 'Lítio sérico');
  assert.equal(data.exams[0].parameters[0].value, '0,8');
});

test('runLocalToolLoop executa multi-turn com recuperação de erro e bloqueia URL externa antes do fetch', async () => {
  await assert.rejects(
    runLocalToolLoop({
      baseUrl: 'https://api.openai.com/v1',
      model: 'medgemma2:latest',
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'oi' }],
      tools: CLINICAL_ASSISTANT_TOOLS,
      executeTool: async () => ({}),
      fetchImpl: async () => {
        throw new Error('fetch não deveria ser chamado');
      },
    }),
    /apenas endereços locais/,
  );

  let turn = 0;
  const calledTools = [];
  const mockLlmFetch = async (_url, init) => {
    turn++;
    const payload = JSON.parse(init.body);
    assert.equal(payload.model, 'medgemma2:latest');
    if (turn === 1) {
      return Response.json({
        choices: [
          {
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: { name: 'get_patient_overview', arguments: '{}' },
                },
                {
                  id: 'call_2',
                  type: 'function',
                  function: { name: 'list_exams', arguments: '{malformed' },
                },
              ],
            },
          },
        ],
      });
    }
    if (turn === 2) {
      return Response.json({
        choices: [
          {
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: 'call_3',
                  type: 'function',
                  function: {
                    name: 'list_exams',
                    arguments: JSON.stringify({ exam_name: 'lítio' }),
                  },
                },
              ],
            },
          },
        ],
      });
    }
    return Response.json({
      choices: [
        {
          message: {
            role: 'assistant',
            content: 'Em 01/09/2026 a litemia foi de 0,8 mEq/L.',
          },
        },
      ],
    });
  };

  const result = await runLocalToolLoop({
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'medgemma2:latest',
    systemPrompt: 'sys',
    messages: [{ role: 'user', content: 'Resumo de lítio' }],
    tools: CLINICAL_ASSISTANT_TOOLS,
    fetchImpl: mockLlmFetch,
    executeTool: async (name, args) => {
      calledTools.push({ name, args });
      return { ok: true };
    },
  });

  assert.equal(result.rounds, 3);
  assert.equal(result.answer, 'Em 01/09/2026 a litemia foi de 0,8 mEq/L.');
  assert.equal(calledTools.length, 2);
  assert.equal(result.trace.length, 3);
  assert.equal(result.trace[1].ok, false);
});

test('stripMarkdownForPlainText remove marcações Markdown preservando doses e datas', () => {
  const input = [
    '### Relatório Médico',
    '',
    '**Diagnóstico:** Transtorno Depressivo Recorrente (`F33`).',
    '* Mirtazapina 15 mg: *0-0-1*',
    '| Data | Medicação |',
    '| --- | --- |',
    '',
    '',
    'Em 02/12/2026 manteve resposta parcial.',
  ].join('\n');

  const cleaned = stripMarkdownForPlainText(input);
  assert.doesNotMatch(cleaned, /^###|\*\*|`/m);
  assert.match(cleaned, /^Relatório Médico/m);
  assert.match(cleaned, /Diagnóstico: Transtorno Depressivo Recorrente \(F33\)\./);
  assert.match(cleaned, /^- Mirtazapina 15 mg: 0-0-1$/m);
  assert.match(cleaned, /Em 02\/12\/2026 manteve resposta parcial\./);
});

test('QUICK_ACTIONS usa Resumo desidentificado em vez de Rascunho de relatório', () => {
  const ids = QUICK_ACTIONS.map((a) => a.id);
  assert.equal(ids.includes('report_draft'), false);
  assert.equal(ids.includes('deidentified_summary'), true);
  const deid = QUICK_ACTIONS.find((a) => a.id === 'deidentified_summary');
  assert.equal(deid?.isDeidentifiedSummary, true);
});
