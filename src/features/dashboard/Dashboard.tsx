import { useState } from 'react';
import { cashflow, wealth, type Plan } from '../../database/cashflow';
import { InitialBalance } from './InitialBalance';
import { ArrowDownLeft, ArrowUpRight, Plus, Wallet } from 'lucide-react-native';
import { Pressable, ScrollView, Text, View } from 'react-native';
import {
  CATEGORIES,
  formatCurrency,
  getMonthTransactions,
  getShiftedMonth,
  type Transaction,
  type Card,
} from '../../finance';
import {
  EmptyState,
  getMonthLabel,
  INK,
  MINT,
  MonthPicker,
  SectionTitle,
  TransactionRow,
} from '../../shared/ui';

const money = (amount: number) => formatCurrency(amount / 100);

type DashboardProps = {
  plan: Plan;
  goals: import('../../finance').SavingsGoal[];
  onSaveInitial: import('../../database/reference').SaveBalance;
  onReview: () => void;
  cards: Card[];
  onEdit: (item: Transaction) => void;
  transactions: Transaction[];
  monthOffset: number;
  onMonthChange: (offset: number) => void;
  onAdd: () => void;
  onShowActivity: () => void;
};

export function Dashboard(props: DashboardProps) {
  const [planning, setPlanning] = useState(false);
  return (
    <ScrollView
      key={planning ? 'planning' : 'summary'}
      className="flex-1"
      contentContainerClassName="px-5 pb-8"
    >
      <View className="mb-5 mt-3 flex-row items-center justify-between">
        <View>
          <Text className="text-[11px] font-bold uppercase tracking-[2px] text-[#74817A]">
            CONTROLE PESSOAL
          </Text>
          <Text className="mt-1 text-2xl font-bold text-[#19362F]">Seu dinheiro, claro.</Text>
        </View>
        <View className="h-11 w-11 items-center justify-center rounded-full bg-[#E2EBE3]">
          <Wallet size={20} color={INK} strokeWidth={1.8} />
        </View>
      </View>
      <View className="mb-5 flex-row rounded-lg bg-[#E2EBE3] p-1">
        {['Resumo', 'Planejamento'].map((label, index) => {
          const selected = planning === (index === 1);
          return (
            <Pressable
              key={label}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => setPlanning(index === 1)}
              className={`min-h-[44px] flex-1 items-center justify-center rounded-md ${selected ? 'bg-white' : ''}`}
            >
              <Text className="text-sm font-semibold text-[#19362F]">{label}</Text>
            </Pressable>
          );
        })}
      </View>
      {planning ? (
        <Planning
          {...props}
          onSelectMonth={(index) => {
            props.onMonthChange(index);
            setPlanning(false);
          }}
        />
      ) : (
        <Summary {...props} />
      )}
    </ScrollView>
  );
}

function Planning({
  plan,
  cards,
  transactions,
  goals,
  onSelectMonth,
}: Pick<DashboardProps, 'plan' | 'cards' | 'transactions' | 'goals'> & {
  onSelectMonth: (index: number) => void;
}) {
  const { available, forecast } = cashflow(plan, cards, transactions, 0);
  const { net, saved, debt } = wealth(available, goals, plan.bills);
  return (
    <>
      <View className="rounded-lg bg-[#19362F] p-5">
        <Text className="text-sm font-medium text-[#D0DED5]">Patrimônio líquido hoje</Text>
        <Text className="mb-4 mt-1 text-[30px] font-bold text-white">{money(net)}</Text>
        <View className="gap-3 border-t border-[#35564A] pt-4">
          {[
            ['Saldo disponível', money(available)],
            ['Guardado em metas', money(saved)],
            ['Faturas em aberto', money(-debt || 0)],
          ].map(([label, value]) => (
            <View key={label} className="flex-row flex-wrap justify-between gap-1">
              <Text className="text-sm text-[#D0DED5]">{label}</Text>
              <Text className="text-sm font-semibold text-white">{value}</Text>
            </View>
          ))}
          <Text className="text-xs text-[#B7C9BF]">As faturas incluem parcelas futuras.</Text>
        </View>
      </View>
      <View className="mt-6">
        <SectionTitle title="Projeção de saldo" />
        <View className="rounded-lg bg-white px-4 py-3">
          <Text className="mb-2 text-xs leading-5 text-[#52645A]">
            Estimativa no fim de cada mês, incluindo pendências, recorrências e faturas no vencimento. Valores
            em atraso entram neste mês.
          </Text>
          {forecast.map((row, index) => (
            <Pressable
              key={row.month}
              onPress={() => onSelectMonth(index)}
              accessibilityRole="button"
              className="flex-row items-center justify-between border-t border-[#EEF1EC] py-3"
            >
              <Text className="text-sm capitalize text-[#52645A]">
                {getMonthLabel(getShiftedMonth(index))}
              </Text>
              <Text className="font-bold" style={{ color: row.balance < 0 ? '#A33D31' : INK }}>
                {money(row.balance)}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
    </>
  );
}

function Summary({
  onSaveInitial,
  onReview,
  plan,
  cards,
  onEdit,
  transactions,
  monthOffset,
  onMonthChange,
  onAdd,
  onShowActivity,
}: DashboardProps) {
  const month = getShiftedMonth(monthOffset);
  const items = getMonthTransactions(transactions, month);
  const { available, opening, income, monthlyOutflows, unpaidBills, invested, withdrawn } = cashflow(
    plan,
    cards,
    transactions,
    monthOffset,
  );

  const grouped = items
    .filter((item) => !item.pending && item.type === 'expense')
    .reduce<Record<string, number>>((result, item) => {
      result[item.category] = (result[item.category] ?? 0) + item.amount;
      return result;
    }, {});
  const categories = Object.entries(grouped)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
  const largest = Math.max(...categories.map(([, amount]) => amount), 1);
  const recent = [...items].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
  return (
    <>
      <View className="mb-4 flex-row items-center justify-between">
        <Text className="text-xs font-semibold uppercase tracking-[1.5px] text-[#74817A]">VISÃO DO MÊS</Text>
        <MonthPicker monthOffset={monthOffset} onChange={onMonthChange} />
      </View>
      <View className="rounded-[8px] bg-[#19362F] p-5">
        <View className="flex-row items-center justify-between">
          <Text className="text-sm font-medium text-[#D0DED5]">
            {monthOffset > 0
              ? 'Saldo projetado'
              : monthOffset < 0
                ? 'Saldo no fim do mês'
                : 'Saldo disponível'}
          </Text>
          <View className="rounded-full bg-[#2A4A40] px-3 py-1">
            <Text className="text-xs font-semibold text-[#A8E6C8]">
              {available >= 0 ? 'No azul' : 'Atenção'}
            </Text>
          </View>
        </View>
        <Text className="mt-2 text-[34px] font-bold text-white">{money(available)}</Text>
        <InitialBalance
          initial={plan.initial}
          opening={opening}
          reference={plan.reference}
          onReview={onReview}
          onSave={onSaveInitial}
        />
        <View className="h-px bg-[#35564A]" />
        <View className="mt-4 flex-row">
          <View className="flex-1 flex-row items-center">
            <View className="mr-2 h-8 w-8 items-center justify-center rounded-full bg-[#294D40]">
              <ArrowDownLeft size={16} color={MINT} />
            </View>
            <View>
              <Text className="text-[11px] text-[#B7C9BF]">Receitas</Text>
              <Text className="mt-0.5 text-sm font-bold text-white">{money(income)}</Text>
            </View>
          </View>
          <View className="flex-1 flex-row items-center">
            <View className="mr-2 h-8 w-8 items-center justify-center rounded-full bg-[#294D40]">
              <ArrowUpRight size={16} color="#E5A28A" />
            </View>
            <View>
              <Text className="text-[11px] text-[#B7C9BF]">Saídas</Text>
              <Text className="mt-0.5 text-sm font-bold text-white">{money(monthlyOutflows)}</Text>
            </View>
          </View>
        </View>
        {unpaidBills > 0 && (
          <Text className="mt-3 text-xs leading-5 text-[#D0DED5]">
            Saídas incluem {money(unpaidBills)} em faturas em aberto com vencimento neste mês.
          </Text>
        )}
        <Pressable
          onPress={onShowActivity}
          className="mt-4 flex-row justify-between border-t border-[#35564A] pt-3"
        >
          <View className="flex-1">
            <Text className="text-xs text-[#B7C9BF]">Investimentos</Text>
            <Text className="font-bold text-white">{money(invested)}</Text>
          </View>
          <View className="flex-1">
            <Text className="text-xs text-[#B7C9BF]">Resgates</Text>
            <Text className="font-bold text-white">{money(withdrawn)}</Text>
          </View>
        </Pressable>
      </View>
      <Pressable
        className="mt-5 h-12 flex-1 flex-row items-center justify-center gap-2 rounded-lg bg-[#A8E6C8]"
        onPress={onAdd}
      >
        <Plus size={18} color={INK} strokeWidth={2.4} />
        <Text className="text-sm font-bold text-[#19362F]">Novo lançamento</Text>
      </Pressable>
      {monthOffset !== 0 && (
        <Pressable className="mt-3 items-center py-2" onPress={() => onMonthChange(0)}>
          <Text className="font-semibold text-[#426F57]">Voltar ao mês atual</Text>
        </Pressable>
      )}
      <View className="mt-7">
        <SectionTitle title="Gastos por categoria" action="Ver lançamentos" onPress={onShowActivity} />
        <Text className="mb-3 text-xs text-[#74817A]">
          Inclui compras lançadas no crédito. O saldo só desconta a fatura no pagamento.
        </Text>
        {categories.length ? (
          <View className="rounded-[8px] bg-white px-4 py-2">
            {categories.map(([category, amount]) => {
              const color = CATEGORIES.find((item) => item.name === category)?.color ?? '#89AA95';
              return (
                <View key={category} className="py-3">
                  <View className="mb-2 flex-row items-center justify-between">
                    <Text className="text-sm font-medium text-[#34453D]">{category}</Text>
                    <Text className="text-sm font-semibold text-[#19362F]">{formatCurrency(amount)}</Text>
                  </View>
                  <View className="h-1.5 overflow-hidden rounded-full bg-[#EEF1EC]">
                    <View
                      className="h-full rounded-full"
                      style={{ width: `${(amount / largest) * 100}%`, backgroundColor: color }}
                    />
                  </View>
                </View>
              );
            })}
          </View>
        ) : (
          <EmptyState
            title="Sem despesas neste mês"
            detail="Adicione seu primeiro gasto para ver o resumo por categoria."
          />
        )}
      </View>
      <View className="mt-7">
        <SectionTitle title="Últimos lançamentos" action="Ver todos" onPress={onShowActivity} />
        {recent.length ? (
          <View className="rounded-[8px] bg-white px-4">
            {recent.map((item) => (
              <TransactionRow onEdit={onEdit} key={item.id} transaction={item} />
            ))}
          </View>
        ) : (
          <EmptyState
            title="Tudo começa com um lançamento"
            detail="Registre uma receita ou despesa em poucos toques."
          />
        )}
      </View>
    </>
  );
}
