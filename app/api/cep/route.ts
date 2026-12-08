import { handle, HttpError, json } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

type AddressResult = {
  street: string;
  neighborhood: string;
  city: string;
  state: string;
};

async function fetchViaCep(cep: string): Promise<AddressResult | null> {
  const res = await fetch(`https://viacep.com.br/ws/${cep}/json/`, {
    signal: AbortSignal.timeout(5000),
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`ViaCEP HTTP ${res.status}`);
  const data = (await res.json()) as {
    erro?: boolean | string;
    logradouro?: string;
    bairro?: string;
    localidade?: string;
    uf?: string;
  };
  if (data.erro) return null;
  return {
    street: (data.logradouro || '').trim(),
    neighborhood: (data.bairro || '').trim(),
    city: (data.localidade || '').trim(),
    state: (data.uf || '').trim().toUpperCase(),
  };
}

async function fetchBrasilApi(cep: string): Promise<AddressResult | null> {
  const res = await fetch(`https://brasilapi.com.br/api/cep/v1/${cep}`, {
    signal: AbortSignal.timeout(5000),
    headers: { Accept: 'application/json' },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`BrasilAPI HTTP ${res.status}`);
  const data = (await res.json()) as {
    street?: string;
    neighborhood?: string;
    city?: string;
    state?: string;
  };
  return {
    street: (data.street || '').trim(),
    neighborhood: (data.neighborhood || '').trim(),
    city: (data.city || '').trim(),
    state: (data.state || '').trim().toUpperCase(),
  };
}

// GET /api/cep?cep=01310100 — disponível para qualquer membro autenticado da clínica (médico ou secretária).
export const GET = handle(async (request) => {
  const url = new URL(request.url);
  const raw = url.searchParams.get('cep') || '';
  const cep = raw.replace(/\D/g, '');
  if (!/^\d{8}$/.test(cep)) {
    throw new HttpError(400, 'Informe os 8 dígitos do CEP.');
  }

  let address: AddressResult | null = null;
  try {
    address = await fetchViaCep(cep);
  } catch {
    try {
      address = await fetchBrasilApi(cep);
    } catch {
      throw new HttpError(
        502,
        'Não foi possível consultar o CEP agora. Preencha o endereço manualmente.',
      );
    }
  }

  if (!address) {
    throw new HttpError(404, 'CEP não encontrado.');
  }

  return json(address);
});
