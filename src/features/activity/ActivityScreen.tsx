import { ImportCsv } from '../import/ImportCsv';
import type { ImportRows } from '../import/csv';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import {
  formatCurrency,
  formatDate,
  getMonthTransactions,
  getShiftedMonth,
  type SavingsGoal,
  type Card,
  type Transaction,
} from '../../finance';
import { monthly } from '../../database/services/dates';
import type { Plan } from '../../database/cashflow';
import type { InvestmentAction, SaveInvestment } from '../../database/investments';
import { EmptyState, MonthPicker, ScreenHeader, TransactionRow } from '../../shared/ui';

const filters = ['Todas', 'Despesas', 'Receitas', 'Investimentos'] as const;

export function ActivityScreen({
  cards,
  onImport,
  onEdit,
  transactions,
  monthOffset,
  onMonthChange,
  plan,
  goals,
  invest,
}: {
  cards: Card[];
  onImport: ImportRows;
  onEdit: (item: Transaction) => void;
  transactions: Transaction[];
  monthOffset: number;
  onMonthChange: (offset: number) => void;
  plan: Plan;
  goals: SavingsGoal[];
  invest: SaveInvestment;
}) {
  const [filter, setFilter] = useState<(typeof filters)[number]>('Todas');
  const [error, setError] = useState('');
  const [stop, setStop] = useState<string>();
  const busy = useRef(false);
  async function processAction(action: InvestmentAction) {
    if (busy.current) return;
    busy.current = true;
    setError('');
    try {
      await invest(action);
      setStop(undefined);
    } catch {
      setError('Não foi possível atualizar. Confira o valor guardado e a data.');
    } finally {
      busy.current = false;
    }
  }
  const items = getMonthTransactions(transactions, getShiftedMonth(monthOffset))
    .filter(
      (item) =>
        filter === 'Todas' ||
        (filter === 'Receitas' && item.type === 'income') ||
        (filter === 'Despesas' && item.type === 'expense'),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
  const month = monthly(plan.day, monthOffset, 1).slice(0, 7);
  const show = filter === 'Todas' || filter === 'Investimentos';
  const transfers = plan.investments
    .filter((row) => show && row.status !== 'cancelled' && row.date.startsWith(month))
    .sort((a, b) => b.date.localeCompare(a.date));
  const schedules = plan.investments.filter(
    (row) => row.next_date && filter === 'Investimentos' && monthOffset === 0,
  );
  return (
    <ScrollView className="flex-1" contentContainerClassName="px-5 pb-8">
      <ScreenHeader eyebrow="HISTÓRICO" title="Lançamentos" />
      <View className="mb-5 mt-3 self-start">
        <MonthPicker monthOffset={monthOffset} onChange={onMonthChange} />
      </View>
      <ImportCsv
        cards={cards}
        transactions={transactions}
        plan={plan}
        save={onImport}
        done={(date) => {
          setFilter('Todas');
          const monthNumber = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
          onMonthChange(monthNumber(date) - monthNumber(plan.day));
        }}
      />
      <View className="mb-4 flex-row flex-wrap rounded-lg bg-[#E8ECE6] p-1">
        {filters.map((item) => (
          <Pressable
            key={item}
            className={`grow items-center rounded-md px-2 py-3 ${filter === item ? 'bg-white' : ''}`}
            onPress={() => setFilter(item)}
          >
            <Text
              className={`text-xs font-semibold ${filter === item ? 'text-[#19362F]' : 'text-[#77837C]'}`}
            >
              {item}
            </Text>
          </Pressable>
        ))}
      </View>
      {!!error && <Text className="mb-3 text-sm text-[#A33D31]">{error}</Text>}
      {schedules.map((row) => (
        <View key={row.id} className="mb-3 rounded-lg bg-[#E2EBE3] p-4">
          <Text className="font-semibold text-[#19362F]">{row.description} · Mensal</Text>
          <Text className="mt-1 text-sm text-[#52645A]">
            Próximo aporte de {formatCurrency(row.amount / 100)} em{' '}
            {row.next_date?.split('-').reverse().join('/')}
          </Text>
          {stop === row.id ? (
            <View className="flex-row gap-4">
              <Pressable className="py-3" onPress={() => processAction({ kind: 'stop', id: row.id })}>
                <Text>Confirmar encerramento</Text>
              </Pressable>
              <Pressable className="py-3" onPress={() => setStop(undefined)}>
                <Text>Voltar</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable className="pt-3" onPress={() => setStop(row.id)}>
              <Text className="font-semibold text-[#52645A]">Encerrar repetição</Text>
            </Pressable>
          )}
        </View>
      ))}
      {transfers.map((row) => (
        <View key={row.id} className="mb-3 rounded-lg bg-white p-4">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="flex-1 font-bold text-[#19362F]">{row.description}</Text>
            <Text className="font-bold text-[#19362F]">{formatCurrency(Math.abs(row.amount) / 100)}</Text>
          </View>
          <Text className="mt-1 text-xs text-[#52645A]">
            {row.amount > 0 ? 'Investimento' : 'Resgate'} ·{' '}
            {goals.find((g) => g.id === row.goal_id)?.name ?? 'Meta excluída'} · {formatDate(row.date)}
            {row.status === 'pending' ? ' · Previsto' : ''}
          </Text>
          {row.status === 'pending' && (
            <View className="mt-2 flex-row items-center gap-4">
              {row.date <= plan.day && (
                <Pressable
                  className="rounded-lg bg-[#A8E6C8] p-3"
                  onPress={() => processAction({ kind: 'confirm', id: row.id })}
                >
                  <Text className="font-semibold text-[#19362F]">
                    {row.amount > 0 ? 'Já investi' : 'Já resgatei'}
                  </Text>
                </Pressable>
              )}
              <Pressable className="py-3" onPress={() => processAction({ kind: 'cancel', id: row.id })}>
                <Text>Cancelar previsão</Text>
              </Pressable>
            </View>
          )}
        </View>
      ))}
      {!!items.length && (
        <View className="rounded-[8px] bg-white px-4">
          {items.map((item) => (
            <TransactionRow onEdit={onEdit} key={item.id} transaction={item} />
          ))}
        </View>
      )}
      {!items.length && !transfers.length && !schedules.length && (
        <EmptyState title="Nenhum lançamento por aqui" detail="Experimente outro filtro ou mês." />
      )}
    </ScrollView>
  );
}
