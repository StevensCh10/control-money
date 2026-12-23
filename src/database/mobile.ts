import type { SQLiteDatabase } from 'expo-sqlite';
import type { Plan } from './cashflow';
import {
  INITIAL_CARDS,
  INITIAL_TRANSACTIONS,
  type Card,
  type Transaction,
  type PaymentMethod,
} from '../finance';
import type { Finance } from './services';
import { repositories, type Method } from './repositories';
import { billing } from './services/billing';
import { check, date, money, today } from './services/dates';

const methods: Record<PaymentMethod, Method> = {
  Crédito: 'credit',
  Débito: 'debit',
  Pix: 'pix',
  Dinheiro: 'cash',
};
const labels: Record<Method, PaymentMethod> = {
  credit: 'Crédito',
  debit: 'Débito',
  pix: 'Pix',
  cash: 'Dinheiro',
};
function cents(value: number) {
  check(Number.isFinite(value));
  return money(Math.round(value * 100));
}
export function cardData(card: Omit<Card, 'id'>) {
  return {
    name: card.name,
    brand: card.brand,
    last_four: card.lastFour,
    credit_limit: cents(card.limit),
    closing_day: card.closingDay,
    due_day: card.dueDay,
    color: card.color,
  };
}
function categoryId(categories: Map<string, string>, name: string) {
  const id = categories.get(name);
  check(id, 'Categoria não encontrada');
  return id;
}

type Read = (key: string) => Promise<string | null>;
function parse<T>(raw: string | null): T[] {
  const rows = raw === null ? [] : JSON.parse(raw);
  check(Array.isArray(rows), 'Dados antigos inválidos');
  return rows;
}

// Executado dentro da transação de financeSession. Mantém o AsyncStorage intacto.
export async function importLegacy(db: SQLiteDatabase, f: Finance, read: Read, uuid: () => string) {
  if (await db.getFirstAsync("SELECT 1 FROM legacy_import WHERE source='async-v1'")) return;
  const [storedCards, storedEntries] = await Promise.all([
    read('@control-money/cards-v1'),
    read('@control-money/transactions-v1'),
  ]);
  const entries = parse<Transaction>(storedEntries).filter(
    (row) =>
      !INITIAL_TRANSACTIONS.some(
        (sample) =>
          row.id === sample.id &&
          row.description === sample.description &&
          row.amount === sample.amount &&
          row.type === sample.type &&
          row.category === sample.category &&
          row.paymentMethod === sample.paymentMethod &&
          row.cardId === sample.cardId &&
          row.date.slice(8) === sample.date.slice(8),
      ),
  );
  const required = new Set(entries.filter((e) => e.type === 'expense' && e.cardId).map((e) => e.cardId));
  const cards = parse<Card>(storedCards);
  for (const sample of INITIAL_CARDS) {
    if (required.has(sample.id) && !cards.some((c) => c.id === sample.id)) cards.push(sample);
  }
  const user = (await f.profile()).id;
  const r = repositories(db, user, uuid);
  const bills = billing(r, today());
  const categories = new Map((await f.categories()).map((c) => [c.name, c.id]));
  const imported = new Map<string, Awaited<ReturnType<typeof r.cards.get>>>();
  for (const card of cards) {
    if (
      !required.has(card.id) &&
      INITIAL_CARDS.some((sample) =>
        (Object.keys(sample) as (keyof Card)[]).every((key) => sample[key] === card[key]),
      )
    )
      continue;
    check(card.id && !imported.has(card.id), 'Cartão antigo inválido');
    const id = await f.saveCard(cardData(card));
    imported.set(card.id, await r.cards.get(id));
  }
  const groups = new Map<string, string>();
  for (const row of entries) {
    const legacyIncome = row.type === 'income' && row.paymentMethod === 'Crédito';
    const card = row.cardId && !legacyIncome ? imported.get(row.cardId) : undefined;
    check(legacyIncome || (row.paymentMethod === 'Crédito') === !!card, 'Cartão antigo não encontrado');
    const group = row.installmentGroup;
    if (group && !groups.has(group)) groups.set(group, uuid());
    const day = date(row.date);
    const id = await r.transactions.insert({
      description: row.description,
      date: day,
      amount: cents(row.amount),
      type: row.type,
      status: 'completed',
      category_id: categoryId(categories, row.category),
      payment_method: legacyIncome || !row.paymentMethod ? null : methods[row.paymentMethod],
      invoice_id: card ? await bills.invoice(card, day, 0) : null,
      installment_group: group ? groups.get(group)! : null,
      installment_number: row.installmentNumber ?? null,
      installment_total: row.installmentTotal ?? null,
    });
    // O formulário antigo aceitava crédito em receitas sem uma compra correspondente.
    if (legacyIncome) await db.runAsync("UPDATE transactions SET legacy_method='credit' WHERE id=?", id);
  }
  await db.runAsync("INSERT INTO legacy_import(source,user_id) VALUES('async-v1',?)", user);
  if (imported.size || entries.length) await f.setStep(5);
}

export async function snapshot(f: Finance) {
  const { step, reference } = await f.settings();
  const rules = new Map((await f.schedules()).map((rule) => [rule.id, rule]));
  const names = new Map((await f.categories()).map((c) => [c.id, c.name]));
  const cards: Card[] = (await f.cards()).map((c) => ({
    id: c.id,
    name: c.name,
    brand: c.brand as Card['brand'],
    lastFour: c.last_four,
    limit: c.credit_limit / 100,
    closingDay: c.closing_day,
    dueDay: c.due_day,
    color: c.color,
  }));
  const transactions: Transaction[] = (await f.list())
    .filter((t) => t.status !== 'cancelled')
    .map((t) => {
      const suffix = t.installment_group ? ' (' + t.installment_number + '/' + t.installment_total + ')' : '';
      const rule = t.recurring_id ? rules.get(t.recurring_id) : undefined;
      return {
        id: t.id,
        included: reference?.included.includes(t.id),
        invoiceId: t.invoice_id ?? undefined,
        pending: t.status === 'pending',
        recurringId: t.recurring_id ?? undefined,
        monthly: rule?.frequency === 'monthly' && rule.status === 'active',
        nextDate: rule?.next_occurrence,
        description: t.description.endsWith(suffix) ? t.description : t.description + suffix,
        type: t.type,
        amount: t.amount / 100,
        date: t.date,
        category: (names.get(t.category_id) ?? 'Outros') as Transaction['category'],
        paymentMethod:
          t.legacy_method === 'credit' ? 'Crédito' : t.payment_method ? labels[t.payment_method] : undefined,
        cardId: t.card_id ?? undefined,
        installmentGroup: t.installment_group ?? undefined,
        installmentNumber: t.installment_number ?? undefined,
        installmentTotal: t.installment_total ?? undefined,
      };
    });
  const recurringBills = Array.from(rules.values())
    .filter((rule) => rule.type === 'expense' && rule.status === 'active')
    .map((rule) => ({
      id: rule.id,
      title: rule.description,
      category: (names.get(rule.category_id) ?? 'Outros') as Transaction['category'],
      paymentMethod: rule.payment_method ? labels[rule.payment_method] : undefined,
      cardId: rule.card_id ?? undefined,
      amount: rule.amount / 100,
      nextDate: rule.next_occurrence,
    }))
    .sort((a, b) => a.nextDate.localeCompare(b.nextDate));
  const goals = (await f.goals()).map((g) => ({
    id: g.id,
    name: g.name,
    target: g.target_amount,
    current: g.current_amount,
  }));
  const plan: Plan = {
    reference,
    investments: await f.investments(),
    day: f.day,
    initial: (await f.profile()).initial_balance,
    bills: (await f.invoices()).map((i) => ({
      id: i.id,
      cardId: i.card_id,
      closing: i.closing_date,
      due: i.due_date,
      paid: i.paid_at,
      total: i.total,
    })),
    rules: Array.from(rules.values()).filter((r) => r.status === 'active'),
  };
  return { cards, transactions, recurringBills, goals, plan, step };
}

export async function reviseBill(
  f: Finance,
  id: string,
  item: Omit<Transaction, 'id'>,
  confirmed = false,
  chargeId?: string,
) {
  check(item.type === 'expense' && item.paymentMethod);
  const categories = new Map((await f.categories()).map((c) => [c.name, c.id]));
  await f.reviseExpense(
    id,
    {
      type: 'expense',
      date: item.date,
      description: item.description,
      amount: cents(item.amount),
      category_id: categoryId(categories, item.category),
      payment_method: methods[item.paymentMethod],
      card_id: item.cardId ?? null,
    },
    confirmed,
    chargeId,
  );
}

export async function record(
  f: Finance,
  item: Omit<Transaction, 'id'>,
  total: number,
  count: number,
  confirmed: boolean,
  editId?: string,
  updateFuture = false,
) {
  const categories = new Map((await f.categories()).map((c) => [c.name, c.id]));
  const purchase = {
    type: item.type,
    amount: cents(total),
    description: item.description,
    date: item.date,
    category_id: categoryId(categories, item.category),
    payment_method: item.type === 'expense' && item.paymentMethod ? methods[item.paymentMethod] : null,
    card_id: item.cardId,
    status: item.pending ? ('pending' as const) : ('completed' as const),
  };
  check(!item.monthly || count === 1);
  const ids = editId ? await f.edit(editId, purchase, confirmed) : await f.create(purchase, count, confirmed);
  if (item.included !== undefined)
    await f.markIncluded(ids[0], !!item.included && !item.pending && !item.cardId);
  if (item.monthly !== undefined) await f.setMonthly(ids[0], item.monthly, updateFuture);
  return ids;
}

export async function importStatement(f: Finance, rows: Omit<Transaction, 'id'>[]) {
  check(rows.length > 0 && rows.length <= 5000);
  const categories = new Map((await f.categories()).map((c) => [c.name, c.id]));
  for (const item of rows) {
    check(!item.pending && !item.monthly);
    if (item.paymentMethod === 'Crédito') {
      check(item.cardId && item.invoiceMonth && item.type === 'expense' && !item.included);
    } else check(!item.cardId && !item.invoiceMonth);
    const [id] = await f.create(
      {
        type: item.type,
        amount: cents(item.amount),
        date: item.date,
        card_id: item.cardId,
        invoiceMonth: item.invoiceMonth,
        description: item.description,
        category_id: categoryId(categories, item.category),
        payment_method: item.type === 'expense' && item.paymentMethod ? methods[item.paymentMethod] : null,
        status: 'completed',
      },
      1,
      false,
    );
    if (item.included) await f.markIncluded(id, true);
  }
}
