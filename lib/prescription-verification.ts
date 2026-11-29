// Server only. Link de conferência da receita para a farmácia (QR e rodapé do modelo oficial).
// O endereço leva o ID do documento e um código curto derivado dele com HMAC: o ID sozinho não
// abre nada, e o código não precisa ser guardado no banco. A página pública (app/r/[ref]) mostra
// os dados da receita assinada e entrega o original para validar no ITI.
import { createHmac, timingSafeEqual } from 'node:crypto';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CODE = /^[0-9A-HJKMNP-TV-Z]{8}$/;
// Base32 de Crockford, sem I, L, O e U: fácil de ler impresso.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function key() {
  // Chave própria opcional; sem ela, deriva da chave de assinatura (já obrigatória em produção).
  const k = process.env.PRESCRIPTION_VERIFICATION_KEY || process.env.SIGNATURE_ENCRYPTION_KEY;
  return k && k.length >= 16 ? k : null;
}

/** Endereço público do PsyWrite usado no QR; sem ele, o PDF mantém o texto de antes. */
export function publicBaseUrl() {
  const raw =
    process.env.PSYWRITE_PUBLIC_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_SITE_URL;
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.hostname === 'localhost' ? u.origin : null;
  } catch {
    return null;
  }
}

export function verificationCode(documentId: string) {
  const k = key();
  if (!k || !ID.test(documentId)) return null;
  const mac = createHmac('sha256', k).update('psywrite-receita:' + documentId).digest();
  let out = '';
  for (let i = 0; i < 8; i++) out += ALPHABET[mac[i] % 32];
  return out;
}

/** "https://…/r/<id>.<código>", ou null se faltar endereço público ou chave. */
export function verificationUrl(documentId: string) {
  const base = publicBaseUrl(),
    code = verificationCode(documentId);
  return base && code ? `${base}/r/${documentId}.${code}` : null;
}

/** Confere o "<id>.<código>" do endereço; devolve o ID do documento ou null. */
export function verifiedDocumentId(ref: string) {
  const [id, code, ...rest] = (ref || '').trim().toLowerCase().split('.');
  if (rest.length || !id || !code || !ID.test(id)) return null;
  const expected = verificationCode(id);
  const given = code.toUpperCase();
  if (!expected || !CODE.test(given)) return null;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(given)) ? id : null;
}
