import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { monthly, today } from '../database/services/dates';
import { webCycle, type Plan, type Bill } from '../database/cashflow';
import {
  advanceInvestments,
  changeInvestment,
  type Investment,
  type InvestmentAction,
} from '../database/investments';
import { randomUUID } from 'expo-crypto';
import { referenceAt, postedItems, type Reference } from '../database/reference';
import { shiftDateByMonth, type Card, type SavingsGoal, type GoalDraft, type Transaction } from '../finance';

const TRANSACTIONS_KEY = '@control-money/transactions-v1';
const CARDS_KEY = '@control-money/cards-v1';
const GOALS_KEY = '@control-money/goals-v1';
const PAYMENTS_KEY = '@control-money/payments-v1';
const INITIAL_KEY = '@control-money/initial-balance-v1';
const STEP_KEY = '@control-money/setup-v1';
const sumGoals = (rows: SavingsGoal[]) => rows.reduce((sum, g) => sum + g.current, 0);

// Na web, a primeira ocorrência guarda o modelo usado para os meses seguintes.
type WebEntry = Transaction & { template?: Transaction };
function refresh(entries: WebEntry[]) {
  const day = today();
  const result = [...entries];
  for (const source of entries) {
    if (!source.template || !source.monthly || !source.nextDate || source.nextDate > day) continue;
    let cursor = source.nextDate;
    while (cursor <= day) {
      result.unshift({
        ...source.template,
        id: source.id + ':' + cursor,
        date: cursor,
        pending: source.template.paymentMethod !== 'Crédito',
        recurringId: source.id,
        monthly: true,
      });
      cursor = monthly(cursor, 1, Number(source.template.date.slice(8)));
    }
    for (let i = 0; i < result.length; i++) {
      if (result[i].recurringId === source.id) result[i] = { ...result[i], nextDate: cursor };
    }
  }
  return result;
}

export function useFinance() {
  const [initial, setInitial] = useState(0);
  const [step, setStepState] = useState(0);
  const [reference, setReference] = useState<Reference | null>(null);
  const [payments, setPayments] = useState<Record<string, string>>({});
  const [reserves, setReserves] = useState<{ date: string; amount: number }[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [goals, setGoals] = useState<SavingsGoal[]>([]);
  const [goalsLoaded, setGoalsLoaded] = useState(false);
  const [investments, setInvestments] = useState<Investment[]>([]);
  async function storeGoals(next: SavingsGoal[], entries = investments) {
    if (!goalsLoaded) throw new Error('Metas indisponíveis');
    const history = [...reserves, { date: today(), amount: sumGoals(next) - sumGoals(goals) }];
    await AsyncStorage.setItem(
      GOALS_KEY,
      JSON.stringify({ goals: next, reserves: history, investments: entries }),
    );
    setInvestments(entries);
    setReserves(history);
    setGoals(next);
  }
  const [transactions, setTransactions] = useState<WebEntry[]>([]);
  const [cards, setCards] = useState<Card[]>([]);
  const [selectedCardId, setSelectedCardId] = useState('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      AsyncStorage.getItem(TRANSACTIONS_KEY),
      AsyncStorage.getItem(CARDS_KEY),
      AsyncStorage.getItem(GOALS_KEY),
      AsyncStorage.getItem(PAYMENTS_KEY),
      AsyncStorage.getItem(INITIAL_KEY),
      AsyncStorage.getItem(STEP_KEY),
    ])
      .then(async ([storedTransactions, storedCards, storedGoals, paid, initialValue, savedStep]) => {
        if (!active) return;
        const progress =
          savedStep === null
            ? storedTransactions || storedCards || storedGoals || initialValue
              ? 5
              : 0
            : Number(savedStep);
        if (savedStep === null) await AsyncStorage.setItem(STEP_KEY, String(progress));
        if (!active) return;
        setStepState(progress);
        const initialData = JSON.parse(initialValue ?? '0');
        setInitial(typeof initialData === 'number' ? initialData : initialData.amount);
        setReference(initialData.reference ?? null);
        if (storedTransactions) setTransactions(refresh(JSON.parse(storedTransactions)));
        if (storedCards) {
          const parsedCards = JSON.parse(storedCards) as Card[];
          setCards(parsedCards);
          if (parsedCards.length) setSelectedCardId(parsedCards[0].id);
        }
        const saved = JSON.parse(storedGoals ?? '[]');
        setInvestments(advanceInvestments(saved.investments ?? [], today(), randomUUID));
        setGoals(Array.isArray(saved) ? saved : saved.goals);
        setReserves(Array.isArray(saved) ? [{ date: today(), amount: sumGoals(saved) }] : saved.reserves);
        setPayments(JSON.parse(paid ?? '{}'));
        setGoalsLoaded(true);
        setReady(true);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [attempt]);

  useEffect(() => {
    if (!ready) return;
    AsyncStorage.setItem(TRANSACTIONS_KEY, JSON.stringify(transactions)).catch(() => undefined);
    AsyncStorage.setItem(CARDS_KEY, JSON.stringify(cards)).catch(() => undefined);
  }, [cards, ready, transactions]);

  const bills = new Map<string, Bill>();
  const plan: Plan = { day: today(), initial, reference, bills: [], rules: [], investments };
  for (const row of transactions) {
    const cycle = webCycle(cards, row);
    if (cycle && !row.pending) {
      const bill = bills.get(cycle.id) ?? { ...cycle, total: 0, paid: payments[cycle.id] ?? null };
      bill.total += Math.round(row.amount * 100);
      bills.set(bill.id, bill);
    }
    if (row.template && row.monthly && row.nextDate)
      plan.rules.push({
        type: row.template.type,
        amount: Math.round(row.template.amount * 100),
        card_id: row.template.cardId,
        start_date: row.template.date,
        next_occurrence: row.nextDate,
        frequency: 'monthly',
      });
  }
  plan.bills = [...bills.values()];
  function checkPaid(row: Transaction) {
    const cycle = webCycle(cards, row);
    if (cycle && payments[cycle.id]) throw new Error('Fatura já paga');
  }
  const addCard = (card: Omit<Card, 'id'>) => {
    const newCard = { ...card, id: `card-${Date.now()}` };
    setCards((current) => [...current, newCard]);
    setSelectedCardId(newCard.id);
  };

  async function saveReference(amount: number, ref: Reference | null) {
    await AsyncStorage.setItem(INITIAL_KEY, JSON.stringify({ amount, reference: ref }));
    setInitial(amount);
    setReference(ref);
  }
  async function markIncluded(id: string, include: boolean) {
    if (!reference) return;
    const ids = new Set(reference.included);
    if (include) ids.add(id);
    else ids.delete(id);
    await saveReference(initial, { ...reference, included: [...ids] });
  }
  const addTransaction = async (
    transaction: Omit<Transaction, 'id'>,
    totalAmount: number,
    installmentCount: number,
    editId?: string,
    updateFuture = false,
    series = false,
    chargeId?: string,
  ): Promise<void | boolean> => {
    if (series && editId) {
      if (chargeId) {
        const charge = transactions.find((row) => row.id === chargeId && row.recurringId === editId);
        if (!charge || !webCycle(cards, charge)) throw new Error('Cobrança inválida');
        checkPaid(charge);
      }
      setTransactions((current) =>
        current.map((row) => {
          if (row.recurringId !== editId) return row;
          if (row.id === chargeId) row = { ...row, amount: transaction.amount };
          const nextDate = transaction.date;
          if (!row.template) return { ...row, nextDate };
          const date = row.nextDate === nextDate ? row.template.date : nextDate;
          return { ...row, nextDate, template: { ...transaction, id: editId, date, monthly: true } };
        }),
      );
      return;
    }
    if (editId || transaction.monthly) {
      const id = editId ?? String(Date.now());
      const original = transactions.find((row) => row.id === editId);
      if (original) checkPaid(original);
      checkPaid({ ...transaction, id });
      if (transaction.included !== undefined) await markIncluded(id, transaction.included);
      setTransactions((current) => {
        const old = current.find((row) => row.id === id);
        const series = old?.recurringId ?? id;
        const item: WebEntry = {
          ...transaction,
          id,
          installmentGroup: old?.installmentGroup,
          installmentNumber: old?.installmentNumber,
          installmentTotal: old?.installmentTotal,
          recurringId: transaction.monthly ? series : old?.recurringId,
          nextDate: old?.nextDate,
          template: old?.template,
        };
        if (item.monthly && !old?.monthly) {
          item.template = { ...transaction, id };
          item.nextDate = monthly(item.date, 1);
        }
        const rows = editId ? current.map((row) => (row.id === id ? item : row)) : [item, ...current];
        return refresh(
          rows.map((row) => {
            if (!old?.monthly || row.recurringId !== series) return row;
            if (!transaction.monthly)
              return { ...row, monthly: false, template: undefined, nextDate: undefined };
            if (updateFuture && row.template)
              return { ...row, template: { ...transaction, id: series, date: row.template.date } };
            return row;
          }),
        );
      });
      return;
    }
    const groupId = installmentCount > 1 ? `installment-${Date.now()}` : undefined;
    const createdAt = Date.now();
    const entries = Array.from({ length: installmentCount }, (_, index) => {
      const base = Math.floor((totalAmount / installmentCount) * 100) / 100;
      const amount =
        index === installmentCount - 1
          ? Math.round((totalAmount - base * (installmentCount - 1)) * 100) / 100
          : base;
      return {
        ...transaction,
        id: `${createdAt}-${index}`,
        amount,
        date: shiftDateByMonth(transaction.date, index),
        description:
          installmentCount > 1
            ? `${transaction.description} (${index + 1}/${installmentCount})`
            : transaction.description,
        ...(groupId
          ? { installmentGroup: groupId, installmentNumber: index + 1, installmentTotal: installmentCount }
          : {}),
      } satisfies Transaction;
    });
    entries.forEach(checkPaid);
    if (transaction.included) await markIncluded(entries[0].id, true);
    setTransactions((current) => [...entries, ...current]);
  };

  return {
    transactions: transactions.map((row) => ({
      ...row,
      included: reference?.included.includes(row.id),
      invoiceId: webCycle(cards, row)?.id,
    })),
    plan,
    step,
    async importRows(rows: Omit<Transaction, 'id'>[]) {
      const entries = rows.map((item) => ({ ...item, id: randomUUID() }));
      entries.forEach(checkPaid);
      const next = [...entries, ...transactions];
      const ids = entries
        .filter((item) => item.included && item.date === reference?.date)
        .map((item) => item.id);
      if (reference && ids.length)
        await saveReference(initial, { ...reference, included: [...reference.included, ...ids] });
      await AsyncStorage.setItem(TRANSACTIONS_KEY, JSON.stringify(next));
      setTransactions(next);
    },
    async setStep(value: number) {
      await AsyncStorage.setItem(STEP_KEY, String(value));
      setStepState(value);
    },
    async saveInitial(amount: number, day?: string) {
      await saveReference(amount, day ? referenceAt(day, plan.day, postedItems(plan, transactions)) : null);
    },
    async payInvoice(id: string, total: number, included = false) {
      const bill = bills.get(id);
      if (!bill || bill.paid || bill.closing > today() || total !== bill.total)
        throw new Error('Fatura indisponível');
      const updated = { ...payments, [id]: today() };
      if (included) await markIncluded(id, true);
      await AsyncStorage.setItem(PAYMENTS_KEY, JSON.stringify(updated));
      setPayments(updated);
    },
    goals,
    async invest(action: InvestmentAction) {
      const { entry, delta, rows } = changeInvestment(investments, action, today(), randomUUID);
      const goal = goals.find((g) => g.id === entry.goal_id);
      if (!goal || goal.current + delta < 0) throw new Error('O resgate supera o valor guardado.');
      if (action.kind === 'create' && action.included && !action.pending) await markIncluded(entry.id, true);
      await storeGoals(
        goals.map((g) => (g.id === goal.id ? { ...g, current: g.current + delta } : g)),
        rows,
      );
    },
    saveGoal(draft: GoalDraft) {
      const goal = { ...draft, id: draft.id ?? 'goal-' + Date.now() };
      return storeGoals(draft.id ? goals.map((g) => (g.id === draft.id ? goal : g)) : [...goals, goal]);
    },
    removeGoal(id: string) {
      return storeGoals(
        goals.filter((g) => g.id !== id),
        investments.map((row) =>
          row.goal_id === id
            ? { ...row, next_date: null, status: row.status === 'pending' ? 'cancelled' : row.status }
            : row,
        ),
      );
    },
    recurringBills: transactions
      .flatMap(({ id, template, monthly, nextDate }) =>
        monthly && nextDate && template?.type === 'expense'
          ? [
              {
                id,
                title: template.description,
                category: template.category,
                amount: template.amount,
                nextDate,
                paymentMethod: template.paymentMethod,
                cardId: template.cardId,
              },
            ]
          : [],
      )
      .sort((a, b) => a.nextDate.localeCompare(b.nextDate)),
    cards,
    selectedCardId,
    setSelectedCardId,
    addCard,
    addTransaction,
    ready,
    failed,
    retry: () => {
      setFailed(false);
      setAttempt((n) => n + 1);
    },
  };
}
