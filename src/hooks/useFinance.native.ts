import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';
import { openDatabaseAsync } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { Alert, AppState } from 'react-native';
import { initializeDatabase } from '../database';
import { cardData, importStatement, importLegacy, record, reviseBill, snapshot } from '../database/mobile';
import { localSession } from '../database/services';
import type { Card, Transaction, GoalDraft } from '../finance';

async function open() {
  const db = await openDatabaseAsync('control-money.db');
  try {
    await initializeDatabase(db, randomUUID);
    const execute = await localSession(db, randomUUID);
    await execute((f) => importLegacy(db, f, (key) => AsyncStorage.getItem(key), randomUUID));
    return execute;
  } catch (error) {
    await db.closeAsync();
    throw error;
  }
}

let session: ReturnType<typeof open> | undefined;
function connect() {
  return (session ??= open().catch((error) => {
    session = undefined;
    throw error;
  }));
}

function confirmLimit() {
  return new Promise<boolean>((resolve) =>
    Alert.alert(
      'Limite insuficiente',
      'Registrar a compra mesmo assim?',
      [
        { text: 'Cancelar', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Registrar', onPress: () => resolve(true) },
      ],
      { cancelable: false },
    ),
  );
}

export function useFinance() {
  const [data, setData] = useState<Awaited<ReturnType<typeof snapshot>>>();
  const [selectedCardId, setSelectedCardId] = useState('');
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const execute = await connect();
        const next = await execute(snapshot);
        if (!active) return;
        setData(next);
        setFailed(false);
        setSelectedCardId((id) => (next.cards.some((c) => c.id === id) ? id : (next.cards[0]?.id ?? '')));
      } catch (error) {
        if (active) {
          console.error('Falha ao carregar dados locais', error);
          setFailed(true);
        }
      }
    }
    void load();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void load();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [attempt]);

  async function addCard(card: Omit<Card, 'id'>) {
    const execute = await connect();
    const result = await execute(async (f) => {
      const id = await f.saveCard(cardData(card));
      return { id, data: await snapshot(f) };
    });
    setData(result.data);
    setSelectedCardId(result.id);
  }

  async function addTransaction(
    item: Omit<Transaction, 'id'>,
    total: number,
    count: number,
    editId?: string,
    updateFuture?: boolean,
    series = false,
    chargeId?: string,
  ) {
    const execute = await connect();
    const save = (confirmed: boolean) =>
      execute(async (f) => {
        if (series && editId) await reviseBill(f, editId, item, confirmed, chargeId);
        else await record(f, item, total, count, confirmed, editId, updateFuture);
        return snapshot(f);
      });
    try {
      setData(await save(false));
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'LIMIT_CONFIRMATION_REQUIRED') throw error;
      if (!(await confirmLimit())) return false;
      setData(await save(true));
    }
    return true;
  }
  return {
    cards: data?.cards ?? [],
    plan: data?.plan,
    step: data?.step ?? 0,
    async importRows(rows: Omit<Transaction, 'id'>[]) {
      const execute = await connect();
      setData(
        await execute(async (f) => {
          await importStatement(f, rows);
          return snapshot(f);
        }),
      );
    },
    async setStep(step: number) {
      const execute = await connect();
      setData(
        await execute(async (f) => {
          await f.setStep(step);
          return snapshot(f);
        }),
      );
    },
    async invest(action: import('../database/investments').InvestmentAction) {
      const execute = await connect();
      setData(
        await execute(async (f) => {
          const id = await f.invest(action);
          if (action.kind === 'create' && action.included && !action.pending) await f.markIncluded(id, true);
          return snapshot(f);
        }),
      );
    },
    async saveInitial(amount: number, day?: string) {
      const execute = await connect();
      setData(
        await execute(async (f) => {
          await f.setBalance(amount, day);
          return snapshot(f);
        }),
      );
    },
    async payInvoice(id: string, total: number, included = false) {
      const execute = await connect();
      setData(
        await execute(async (f) => {
          await f.pay(id, total);
          if (included) await f.markIncluded(id, true);
          return snapshot(f);
        }),
      );
    },
    goals: data?.goals ?? [],
    async saveGoal(draft: GoalDraft) {
      const execute = await connect();
      setData(
        await execute(async (f) => {
          await f.setGoal(draft);
          return snapshot(f);
        }),
      );
    },
    async removeGoal(id: string) {
      const execute = await connect();
      setData(
        await execute(async (f) => {
          await f.removeGoal(id);
          return snapshot(f);
        }),
      );
    },
    recurringBills: data?.recurringBills ?? [],
    transactions: data?.transactions ?? [],
    selectedCardId,
    setSelectedCardId,
    addCard,
    addTransaction,
    ready: !!data && !failed,
    failed,
    retry: () => {
      setFailed(false);
      setAttempt((n) => n + 1);
    },
  };
}
