// Lê o texto livre da receita ("1) Latuda 40mg ____ 30 comp" + posologia na linha de baixo) e
// propõe os campos do modelo oficial da RCE. Só PROPÕE: a tela mostra o resultado nos campos de
// “Dados da RCE eletrônica” para o médico conferir antes de assinar. Sem IA e sem rede.
import {
  RCE_MAX_MEDICINES,
  emptyRceFields,
  emptyRceMedicine,
  rceMedicines,
  type RceFields,
  type RceMedicineFields,
} from './rce.ts';

const unidades = ['', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove'];
const dez = ['dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const dezenas = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const centenas = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];

/** Número por extenso (1 a 999), no masculino: "30" → "trinta". Vazio fora da faixa. */
export function porExtenso(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 999) return '';
  if (n === 100) return 'cem';
  const c = Math.floor(n / 100), r = n % 100, d = Math.floor(r / 10), u = r % 10;
  const resto = r === 0 ? '' : r < 10 ? unidades[r] : r < 20 ? dez[r - 10] : [dezenas[d], unidades[u]].filter(Boolean).join(' e ');
  return [centenas[c], resto].filter(Boolean).join(' e ');
}

// Unidade escrita na quantidade → forma farmacêutica e plural por extenso.
const formas: [RegExp, string, string, string][] = [
  [/^(comp|cp|cps?|comprimidos?)\.?$/i, 'Comprimido', 'comprimido', 'comprimidos'],
  [/^(c[aá]ps|caps|c[aá]psulas?)\.?$/i, 'Cápsula', 'cápsula', 'cápsulas'],
  [/^(dr[aá]g|dr[aá]geas?)\.?$/i, 'Drágea', 'drágea', 'drágeas'],
  [/^(amp|ampolas?)\.?$/i, 'Solução injetável', 'ampola', 'ampolas'],
  [/^(adesivos?)\.?$/i, 'Adesivo transdérmico', 'adesivo', 'adesivos'],
  [/^(fr|frasco|frascos)\.?$/i, '', 'frasco', 'frascos'],
  [/^(cx|caixa|caixas)\.?$/i, '', 'caixa', 'caixas'],
];

const concentracao = /(\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|ug|g|ml|ui|%)(?:\s*\/\s*(?:ml|g|gota|dose))?)/i;

function quantidade(texto: string) {
  const m = texto.match(/(\d{1,3})\s*([A-Za-zÀ-ú.]+)/);
  if (!m) return { quantity: texto.trim(), form: '' };
  const n = Number(m[1]);
  const forma = formas.find(([re]) => re.test(m[2]));
  if (!forma) return { quantity: texto.trim(), form: '' };
  const [, form, um, varios] = forma;
  const extenso = porExtenso(n);
  return { quantity: `${n}${extenso ? ` (${extenso})` : ''} ${n === 1 ? um : varios}`, form };
}

/** Um item "nome concentração ____ quantidade" + linhas de posologia. */
function medicamento(linhas: string[]): RceMedicineFields {
  const [primeira, ...resto] = linhas;
  const limpa = primeira.replace(/^\s*\d+\s*[).:-]\s*/, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
  const m = { ...emptyRceMedicine(), dosage: resto.join('\n').trim() };
  const c = limpa.match(concentracao);
  if (c && c.index !== undefined) {
    m.medicine = limpa.slice(0, c.index).replace(/[\s,-]+$/, '').trim();
    m.concentration = c[1].replace(/\s+/g, ' ').trim();
    const q = quantidade(limpa.slice(c.index + c[0].length));
    m.quantity = q.quantity;
    m.pharmaceuticalForm = q.form;
  } else {
    const q = limpa.match(/^(.*?)(\d{1,3}\s*[A-Za-zÀ-ú.]+)\s*$/);
    m.medicine = (q ? q[1] : limpa).trim();
    if (q) {
      const r = quantidade(q[2]);
      m.quantity = r.quantity;
      m.pharmaceuticalForm = r.form;
    }
  }
  if (!m.pharmaceuticalForm && /\b(gotas?|gts)\b/i.test(`${limpa} ${m.dosage}`))
    m.pharmaceuticalForm = 'Solução oral (gotas)';
  return m;
}

/**
 * Medicamentos do texto livre: cada item começa com "1)", "2." etc.; as linhas seguintes, até o
 * próximo item ou uma linha em branco, são a posologia. Itens com [campos] do modelo são
 * ignorados, e linhas antes do primeiro item ("Via de administração: …") ficam de fora. Lista
 * vazia se o texto não tiver itens numerados.
 */
export function rceMedicinesFromText(text: string): RceMedicineFields[] {
  const itens: string[][] = [];
  let aberto = false; // linha em branco fecha o item: "Orientações gerais" não vira posologia
  for (const linha of (text || '').split('\n')) {
    if (/^\s*\d+\s*[).]\s*\S/.test(linha)) {
      itens.push([linha]);
      aberto = true;
    } else if (!linha.trim()) aberto = false;
    else if (aberto) itens[itens.length - 1].push(linha.trim());
  }
  return itens
    .filter((item) => !/[[\]]/.test(item.join(' '))) // modelo ainda com [campos] por preencher
    .slice(0, RCE_MAX_MEDICINES)
    .map(medicamento);
}

/** Nenhum medicamento da RCE tem campo preenchido. */
export const rceMedicinesBlank = (f: RceFields | null | undefined) =>
  !f ||
  rceMedicines(f).every((m) =>
    (['medicine', 'concentration', 'pharmaceuticalForm', 'quantity', 'dosage'] as const).every(
      (k) => !m[k]?.trim(),
    ),
  );

/**
 * Campos da RCE com os medicamentos lidos do texto (CRM, UF e passaporte mantidos). Nulo quando o
 * texto não tem itens numerados.
 */
export function rceFieldsFromText(fields: RceFields | null | undefined, text: string): RceFields | null {
  const [first, ...extra] = rceMedicinesFromText(text);
  if (!first) return null;
  const base = fields || emptyRceFields();
  return {
    crm: base.crm,
    uf: base.uf,
    passport: base.passport,
    ...first,
    ...(extra.length ? { extra } : {}),
  };
}
