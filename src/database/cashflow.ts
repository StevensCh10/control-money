import type { Card, Transaction } from '../finance';
import { cycle, monthly, next } from './services/dates';
import type { Investment } from './investments';
import { baseline, postedItems, type Reference } from './reference';

export type Bill = {
  id: string;
  cardId: string;
  closing: string;
  due: string;
  paid: string | null;
  total: number;
};
export type Plan = {
  reference?: Reference | null;
  investments: Investment[];
  day: string;
  initial: number;
  bills: Bill[];
  rules: {
    frequency: 'weekly' | 'monthly' | 'yearly';
    start_date: string;
    next_occurrence: string;
    end_date?: string | null;
    card_id?: string | null;
    type: 'income' | 'expense';
    amount: number;
  }[];
};

export function webCycle(cards: Card[], row: Transaction) {
  const card = cards.find((c) => c.id === row.cardId);
  if (!card || row.type !== 'expense' || row.paymentMethod !== 'Crédito') return;
  const { closing, due } = cycle(row.date, card.closingDay, card.dueDay, 0, row.invoiceMonth);
  return { id: card.id + ':' + closing, cardId: card.id, closing, due };
}

// Tudo em centavos. O crédito entra no caixa apenas pela fatura.
export function cashflow(plan: Plan, cards: Card[], rows: Transaction[], offset: number) {
  const start = monthly(plan.day, offset, 1);
  const end = monthly(start, 1);
  const horizon = monthly(start, 7);
  const future = offset > 0;
  let opening = plan.reference
      ? baseline(plan.initial, plan.reference, postedItems(plan, rows))
      : plan.initial,
    income = 0,
    expenses = 0,
    invested = 0,
    withdrawn = 0;
  const forecast = Array.from({ length: 7 }, (_, index) => ({
    month: monthly(start, index),
    income: 0,
    expenses: 0,
    invested: 0,
    withdrawn: 0,
    balance: 0,
  }));
  function add(
    day: string,
    amount: number,
    kind: 'income' | 'expenses' | 'invested' | 'withdrawn',
    estimated = false,
  ) {
    if (estimated && day < plan.day) day = plan.day;
    if (day >= horizon) return;
    if (day < start) {
      if (!estimated || future) opening += kind === 'income' || kind === 'withdrawn' ? amount : -amount;
      return;
    }
    const index =
      (Number(day.slice(0, 4)) - Number(start.slice(0, 4))) * 12 +
      Number(day.slice(5, 7)) -
      Number(start.slice(5, 7));
    forecast[index][kind] += amount;
    if (day >= end || (estimated && !future)) return;
    if (kind === 'income') income += amount;
    else if (kind === 'expenses') expenses += amount;
    else if (kind === 'invested') invested += amount;
    else withdrawn += amount;
  }
  for (const item of plan.investments) {
    if (item.status !== 'cancelled')
      add(
        item.date,
        Math.abs(item.amount),
        item.amount > 0 ? 'invested' : 'withdrawn',
        item.status === 'pending',
      );
    for (let d = item.next_date; d && d < horizon; d = monthly(d, 1, Number(item.date.slice(8)))) {
      add(d, item.amount, 'invested', true);
    }
  }
  for (const row of rows) {
    if (row.type === 'expense' && row.paymentMethod === 'Crédito') continue;
    add(
      row.date,
      Math.round(row.amount * 100),
      row.type === 'income' ? 'income' : 'expenses',
      !!row.pending || row.date > plan.day,
    );
  }
  let unpaidBills = 0;
  for (const bill of plan.bills) {
    if (!bill.paid && bill.due >= start && bill.due < end) unpaidBills += bill.total;
    add(bill.paid ?? bill.due, bill.total, 'expenses', !bill.paid);
  }
  for (const rule of plan.rules) {
    const card = cards.find((c) => c.id === rule.card_id);
    for (
      let d = rule.next_occurrence;
      d < horizon && (!rule.end_date || d <= rule.end_date);
      d = next(rule, d)
    ) {
      const day = card ? cycle(d, card.closingDay, card.dueDay).due : d;
      add(day, rule.amount, rule.type === 'income' ? 'income' : 'expenses', true);
    }
  }
  let carry = opening;
  for (const period of forecast) {
    carry += period.income - period.expenses - period.invested + period.withdrawn;
    period.balance = carry;
  }
  return {
    opening,
    income,
    expenses,
    unpaidBills,
    // Nos meses futuros, as faturas abertas já entram nas despesas projetadas.
    monthlyOutflows: expenses + (future ? 0 : unpaidBills),
    invested,
    withdrawn,
    available: opening + income - expenses - invested + withdrawn,
    forecast,
  };
}

export function wealth(available: number, goals: { current: number }[], bills: Bill[]) {
  const saved = goals.reduce((value, goal) => value + goal.current, 0);
  const debt = bills.reduce((value, bill) => (bill.paid ? value : value + bill.total), 0);
  return { saved, debt, net: available + saved - debt };
}
