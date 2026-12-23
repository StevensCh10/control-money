import type { Bill } from '../../database/cashflow';
import { parse } from 'papaparse';
import { parseGoalAmount, type Card, type Category, type Transaction } from '../../finance';
import type { Reference } from '../../database/reference';
import { cycle, date } from '../../database/services/dates';

export type Imported = Omit<Transaction, 'id'>;
export type ImportRows = (items: Imported[]) => Promise<void>;
export type Mapping = { date: number; description: number; value: number; direction: number };
export type Statement = {
  invoice: boolean;
  bank: string;
  headers: string[];
  rows: string[][];
  mapping: Mapping;
};
export type Candidate = {
  item: Imported;
  selected: boolean;
  warning: string;
  blocked?: boolean;
  sourceLastFour?: string;
  line: number;
};
const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

function columns(headers: string[]): Mapping {
  const keys = headers.map(normalize);
  const find = (pattern: RegExp) => keys.findIndex((key) => pattern.test(key));
  const purchaseDate = find(/^(data (d[ae] )?(compra|transacao)|purchase date|transaction date)\b/);
  const description = find(
    /^(descricao|historico|lancamento|detalhes?|estabelecimento|nome|destino|origem destino|origem e destino|description|memo|title|favorecido)\b/,
  );
  return {
    date: purchaseDate >= 0 ? purchaseDate : find(/^(data|date|dia)\b/),
    description: description >= 0 ? description : find(/^(movimentacao|transacao|tipo)/),
    value: find(/^(valor|amount|montante|quantia|value)\b/),
    direction: find(
      /^(tipo|natureza|operacao|movimentacao|entrada saida|credito debito|debito credito|d c|c d|type|sentido)\b/,
    ),
  };
}

export function readStatement(text: string, fileName = ''): Statement {
  const clean = text.replace(/^(?:\uFEFF|ï»¿)+/, '').trim();
  if (!clean || clean.includes('\0')) throw new Error('Escolha um CSV de texto com cabeçalho.');
  if (clean.length > 2000000) throw new Error('Selecione um extrato menor que 2 MB.');
  const sep = clean.match(/^sep=([;,\t])\r?\n/i);
  const content = clean.slice(sep?.[0].length ?? 0);
  let best: Statement | undefined,
    score = -1;
  for (const delimiter of sep ? [sep[1]] : [';', ',', '\t', '|']) {
    const result = parse<string[]>(content, { delimiter, skipEmptyLines: 'greedy', preview: 25 });
    for (const [index, raw] of result.data.entries()) {
      if (raw.length < 3 || raw.length > 80) continue;
      const headers = raw.map((c) => c.trim());
      const mapping = columns(headers);
      const weight =
        [mapping.date, mapping.description, mapping.value].filter((n) => n >= 0).length * 10 +
        result.data.slice(index + 1, index + 6).filter((row) => row.length === raw.length).length;
      if (weight <= score) continue;

      const parsed = parse<string[]>(content, { delimiter, skipEmptyLines: 'greedy', preview: 5026 });
      if (parsed.errors.length) continue;
      score = weight;
      const origin = normalize([fileName, ...parsed.data.slice(0, index + 1).flat()].join(' '));
      const bank = /pic ?pay/.test(origin)
        ? 'PicPay'
        : /nubank|nu extrato/.test(origin)
          ? 'Nubank'
          : /banco inter|extrato inter/.test(origin)
            ? 'Inter'
            : /mercado pago/.test(origin)
              ? 'Mercado Pago'
              : /pagbank/.test(origin)
                ? 'PagBank'
                : 'Genérico';
      const keys = headers.map(normalize);
      const invoice =
        (keys.length === 3 && ['date', 'title', 'amount'].every((key) => keys.includes(key))) ||
        /fatura|invoice/.test(normalize(fileName)) ||
        headers.some((h) => /^(parcelas?|parcelamento|final (do )?cartao)$/.test(normalize(h)));
      best = { invoice, bank, headers, rows: parsed.data.slice(index + 1), mapping };
    }
  }
  if (!best?.rows.length)
    throw new Error('Não reconheci o CSV. Confira se há cabeçalho, data, descrição e valor.');
  if (best.rows.length > 5000) throw new Error('Divida o extrato em períodos de até 5.000 registros.');
  return best;
}

function parseDay(value: string) {
  const br = value.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:$|[ T])/);
  const iso = br
    ? br[3] + '-' + br[2].padStart(2, '0') + '-' + br[1].padStart(2, '0')
    : value.match(/^\d{4}-\d{2}-\d{2}(?:$|[ T])/)?.[0].slice(0, 10);
  if (!iso) return;
  try {
    return date(iso);
  } catch {
    return;
  }
}
function category(s: string): Category {
  if (/\b(salario|folha de pagamento|pro labore)\b/.test(s)) return 'Salário';
  if (/\b(ifood|i food|mercado|supermercado|padaria|restaurante|lanchonete|pizzaria)\b/.test(s))
    return 'Alimentação';
  if (/\b(uber|99app|99|posto|combustivel|gasolina|metro|onibus|estacionamento)\b/.test(s)) return 'Transporte';
  if (/\b(aluguel|condominio|internet|energia|luz|agua)\b/.test(s)) return 'Casa';
  if (/\b(farmacia|drogasil|drogaria|clinica|medico|academia|hospital)\b/.test(s)) return 'Saúde';
  if (/\b(netflix|spotify|cinema|teatro)\b/.test(s)) return 'Lazer';
  return 'Outros';
}

export function preview(statement: Statement, existing: Transaction[], reference?: Reference | null) {
  const { headers, rows, mapping: m } = statement;
  const required = [m.date, m.description, m.value];
  if (required.some((n) => n < 0) || new Set(required).size !== 3)
    throw new Error('Escolha três colunas diferentes para data, descrição e valor.');
  const key = (t: Imported) => [t.date, t.type, Math.round(t.amount * 100)].join(':');
  const seen = new Set(existing.map(key));
  const candidates: Candidate[] = [];
  const invalid: number[] = [];
  let balances = 0;
  rows.forEach((raw, index) => {
    const row = raw.map((v) => v.trim());
    const line = index + 1;
    const description = row[m.description]?.replace(/\s{2,}/g, ' ');
    if (/^saldo\b/.test(normalize(description ?? ''))) {
      balances++;
      return;
    }
    const day = parseDay(row[m.date] ?? '');
    const value = (row[m.value] ?? '').replace(/R\$|\s/gi, '').replace(/−/g, '-');
    const negative = /^-|^\(|[Dd-]$/.test(value);
    const cents = parseGoalAmount(
      value
        .replace(/^\((.+)\)$/, '$1')
        .replace(/^[-+]/, '')
        .replace(/[cCdD-]$/, ''),
    );
    if (!day || !description || !(cents > 0) || raw.length !== headers.length) {
      invalid.push(line);
      return;
    }
    const direction = normalize(row[m.direction] ?? '');
    const detail = normalize(direction + ' ' + description);
    const outgoing =
      /\b(saida|enviado|enviada|pagamento|compra|debito|saque|despesa|debit)\b/.test(detail) ||
      direction === 'd' ||
      direction === 'pago';
    const incoming =
      /\b(entrada|recebido|recebida|receita|deposito|credit)\b/.test(detail) ||
      direction === 'c' ||
      direction === 'credito';
    const expense = statement.invoice
      ? !negative
      : negative || (!incoming && outgoing && !/^\+|[Cc]$/.test(value));
    const item: Imported = {
      type: expense ? 'expense' : 'income',
      amount: cents / 100,
      description,
      date: day,
      category: category(detail),
      included: day === reference?.date,
      ...(expense
        ? { paymentMethod: statement.invoice ? 'Crédito' : /\bpix\b/.test(detail) ? 'Pix' : 'Débito' }
        : {}),
    };
    const duplicate = seen.has(key(item));
    seen.add(key(item));
    const warnings: string[] = [];
    if (duplicate) warnings.push('Possível duplicidade');
    if (/\bfatura\b|\bpagamento (de |do )?cartao\b/.test(detail))
      warnings.push('Possível pagamento de fatura. Confira em Cartões');
    if (/\b(investimento|aplicacao|resgate|transferencia entre contas|cofrinho)\b/.test(detail))
      warnings.push('Possível transferência interna');
    if ((incoming && expense) || (outgoing && !expense)) warnings.push('Confira o sentido do valor');
    if (/\b(cancelado|cancelada|pendente|agendado|agendada|recusado|recusada)\b/.test(detail))
      warnings.push('Confira se foi efetivado');
    candidates.push({ item, selected: !warnings.length, warning: warnings.join(' · '), line });
  });
  if (!candidates.length)
    throw new Error('Nenhum lançamento válido. Confira as colunas e o formato dos valores.');
  return { candidates, invalid, balances };
}

function cardSuffix(file: Statement, row: string[]) {
  const column = file.headers.findIndex((h) => /^final (do )?cartao$/.test(normalize(h)));
  return row[column]?.trim().match(/(\d{4})$/)?.[1];
}

export function invoiceEnds(file: Statement) {
  return [...new Set(file.rows.map((row) => cardSuffix(file, row)).filter(Boolean))];
}

export function matchCard(file: Statement, cards: Card[]) {
  const ends = invoiceEnds(file);
  const matches = cards.filter((card) => ends.includes(card.lastFour));
  return ends.length === 1 && matches.length === 1 ? matches[0] : undefined;
}

export function invoiceReview(
  file: Statement,
  card: Card,
  existing: Transaction[],
  bills: Bill[],
  month?: string,
  includeAll = false,
) {
  if (!file.invoice) throw Error('Selecione uma fatura.');
  const result = preview(file, []);
  const ends = invoiceEnds(file);
  const category = file.headers.findIndex((h) => normalize(h) === 'categoria');
  const part = file.headers.findIndex((h) => /^parcela(s|mento)?$/.test(normalize(h)));
  const details = result.candidates.map((c) => {
    const row = file.rows[c.line - 1];
    const end = cardSuffix(file, row);
    c.sourceLastFour = end;
    const detail = normalize([c.item.description, row[category]].join(' '));
    const payment = /\b(pagamento|pagto|pgto|pgt|estorno|reembolso|credito recebido|cashback)\b/.test(detail);
    const reason =
      !includeAll && ends.length > 1 && end !== card.lastFour
        ? 'Outro cartão · ' + (end ?? 'sem final')
        : payment || c.item.type === 'income'
          ? 'Pagamento ou crédito ignorado'
          : '';
    return { c, row, detail, reason };
  });
  const latest =
    details.reduce((last, { c, reason }) => (!reason && c.item.date > last ? c.item.date : last), '') ||
    result.candidates[0].item.date;
  const { closing, due } = cycle(latest, card.closingDay, card.dueDay, 0, month);
  const invoiceMonth = closing.slice(0, 7);
  const bill = bills.find((b) => b.cardId === card.id && b.closing.startsWith(invoiceMonth));
  const purchaseKey = (t: Imported) =>
    [t.date, Math.round(t.amount * 100), normalize(t.description)].join(':');
  // Cada compra salva corresponde a uma única linha do arquivo.
  const charges = new Map<string, number>();
  for (const t of existing) {
    if (!bill || t.cardId !== card.id || t.invoiceId !== bill.id) continue;
    const key = purchaseKey(t);
    charges.set(key, (charges.get(key) ?? 0) + 1);
  }
  const firstLine = new Map<string, number>();
  for (const { c, row, detail, reason } of details) {
    const t = c.item;
    c.warning = reason || (t.date > closing ? 'Compra posterior ao fechamento' : '');
    c.blocked = !!c.warning;
    c.selected = false;
    if (c.blocked) continue;
    const installment = [row[part], t.description, row[category]]
      .join(' ')
      .match(/\b(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})\b/i);
    const label =
      installment && Number(installment[1]) > 0 && Number(installment[1]) <= Number(installment[2])
        ? 'Parcela ' + Number(installment[1]) + '/' + Number(installment[2])
        : '';
    if (label && installment && !t.description.includes(installment[0])) t.description += ' (' + label + ')';
    const key = purchaseKey(t);
    const saved = charges.get(key) ?? 0;
    const sourceKey = key + ':' + (c.sourceLastFour ?? '');
    const previous = firstLine.get(sourceKey);
    if (saved) charges.set(key, saved - 1);
    else if (!previous) firstLine.set(sourceKey, c.line);
    const duplicate = saved > 0 || previous !== undefined;
    const pending = /\b(pendente|cancelada|cancelado|recusado|agendado)\b/.test(detail);
    c.warning = [
      saved
        ? 'Já existe uma compra com a mesma data, descrição e valor nesta fatura.'
        : previous
          ? 'Possível duplicidade com o registro ' + previous + ' deste CSV. Confira se são compras diferentes.'
          : '',
      label || (/parcelad/.test(detail) ? 'Compra parcelada' : ''),
      pending ? 'Confira o status' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    c.selected = !duplicate && !pending;
    Object.assign(t, { cardId: card.id, invoiceMonth, included: false });
  }
  return { ...result, closing: bill?.closing ?? closing, due: bill?.due ?? due, paid: !!bill?.paid };
}
