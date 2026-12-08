// Busca de fichas possivelmente duplicadas dentro de uma clínica. Só sugere: quem decide é o médico,
// na comparação lado a lado. Regras (o primeiro nome tem de ser igual, sem acento e sem caixa):
// - mesmo CPF (qualquer nome);
// - mesmo nome completo, ou um nome contido no outro ("Maria Souza" × "Maria Aparecida Souza");
// - mesma data de nascimento, mesmo telefone ou mesmo e-mail.
// Se as duas fichas têm data de nascimento e elas diferem, o par só aparece com o mesmo CPF
// (homônimos com nascimentos diferentes costumam ser pessoas diferentes).

export type DuplicateCandidate = {
  id: string;
  name: string;
  social_name?: string | null;
  dob?: string | null;
  cpf?: string | null;
  phone?: string | null;
  email?: string | null;
};

export type DuplicateReason =
  | 'cpf'
  | 'nome'
  | 'nome-contido'
  | 'nascimento'
  | 'telefone'
  | 'email';

export type DuplicatePair = {
  a: string;
  b: string;
  reasons: DuplicateReason[];
  score: number;
};

export const reasonLabels: Record<DuplicateReason, string> = {
  cpf: 'mesmo CPF',
  nome: 'mesmo nome',
  'nome-contido': 'nome contido no outro',
  nascimento: 'mesma data de nascimento',
  telefone: 'mesmo telefone',
  email: 'mesmo e-mail',
};

const weight: Record<DuplicateReason, number> = {
  cpf: 10,
  nome: 4,
  'nome-contido': 3,
  nascimento: 3,
  telefone: 2,
  email: 2,
};

const particles = new Set([
  'de',
  'da',
  'do',
  'das',
  'dos',
  'e',
  'di',
  'du',
  'del',
]);

export function nameTokens(name: string) {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !particles.has(t));
}

const digits = (s?: string | null) => (s || '').replace(/\D/g, '');
const phoneKey = (s?: string | null) => {
  const d = digits(s);
  // Ignora DDI e DDD: compara os 8 últimos dígitos (o 9 do celular às vezes falta no cadastro antigo).
  return d.length >= 8 ? d.slice(-8) : '';
};

function contained(small: string[], big: string[]) {
  if (small.length < 2 || small.length >= big.length) return false;
  const pool = [...big];
  for (const t of small) {
    const i = pool.indexOf(t);
    if (i < 0) return false;
    pool.splice(i, 1);
  }
  return true;
}

export function comparePatients(
  x: DuplicateCandidate,
  y: DuplicateCandidate,
): DuplicateReason[] {
  const reasons: DuplicateReason[] = [];
  const cx = digits(x.cpf),
    cy = digits(y.cpf);
  if (cx.length === 11 && cx === cy) reasons.push('cpf');
  const nx = nameTokens(x.name),
    ny = nameTokens(y.name);
  const sameFirst = nx.length > 0 && nx[0] === ny[0];
  if (!sameFirst) return reasons;
  const bothDob = !!x.dob && !!y.dob;
  if (bothDob && x.dob !== y.dob && !reasons.includes('cpf')) return [];
  if (nx.join(' ') === ny.join(' ')) reasons.push('nome');
  else if (contained(nx, ny) || contained(ny, nx)) reasons.push('nome-contido');
  if (bothDob && x.dob === y.dob) reasons.push('nascimento');
  const px = phoneKey(x.phone);
  if (px && px === phoneKey(y.phone)) reasons.push('telefone');
  const ex = (x.email || '').trim().toLowerCase();
  if (ex && ex === (y.email || '').trim().toLowerCase()) reasons.push('email');
  // Só o primeiro nome igual não basta: precisa de mais um sinal.
  return reasons;
}

/** Pares sugeridos, do mais forte para o mais fraco. Agrupa por primeiro nome e por CPF. */
export function findDuplicates(
  patients: DuplicateCandidate[],
  limit = 200,
): DuplicatePair[] {
  const blocks = new Map<string, DuplicateCandidate[]>();
  const add = (key: string, p: DuplicateCandidate) => {
    if (!key) return;
    const list = blocks.get(key);
    if (list) list.push(p);
    else blocks.set(key, [p]);
  };
  for (const p of patients) {
    add('n:' + (nameTokens(p.name)[0] || ''), p);
    const cpf = digits(p.cpf);
    if (cpf.length === 11) add('c:' + cpf, p);
  }
  const pairs = new Map<string, DuplicatePair>();
  for (const [key, list] of blocks) {
    if (key === 'n:' || list.length < 2) continue;
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const [p, q] =
          list[i].id < list[j].id ? [list[i], list[j]] : [list[j], list[i]];
        const id = p.id + '|' + q.id;
        if (pairs.has(id)) continue;
        const reasons = comparePatients(p, q);
        if (!reasons.length) continue;
        pairs.set(id, {
          a: p.id,
          b: q.id,
          reasons,
          score: reasons.reduce((s, r) => s + weight[r], 0),
        });
      }
  }
  return [...pairs.values()]
    .sort((m, n) => n.score - m.score || m.a.localeCompare(n.a))
    .slice(0, limit);
}
