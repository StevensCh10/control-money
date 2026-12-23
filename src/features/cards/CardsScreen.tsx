import type { Plan } from '../../database/cashflow';
import { InvoiceList } from './InvoiceList';
import { CreditCard, Pencil, Plus, Repeat2 } from 'lucide-react-native';
import { Pressable, ScrollView, Text, View } from 'react-native';
import {
  formatCurrency,
  formatDate,
  type RecurringBill,
  getMonthTransactions,
  getShiftedMonth,
  type Card,
  type Transaction,
} from '../../finance';
import { EmptyState, SectionTitle, ScreenHeader } from '../../shared/ui';

export function CardsScreen({
  onEditCharge,
  plan,
  onPay,
  onMonthChange,
  onEditBill,
  recurringBills,
  cards,
  transactions,
  monthOffset,
  onAddCard,
}: {
  plan: Plan;
  onEditCharge: (charge: Transaction) => void;
  onPay: (id: string, total: number, included?: boolean) => Promise<void>;
  onMonthChange: (offset: number) => void;
  onEditBill: (bill: RecurringBill) => void;
  recurringBills: RecurringBill[];
  cards: Card[];
  transactions: Transaction[];
  monthOffset: number;
  onAddCard: () => void;
}) {
  const month = getShiftedMonth(monthOffset);
  const installments = getMonthTransactions(transactions, month).filter(
    (item) => item.type === 'expense' && item.paymentMethod === 'Crédito' && item.installmentGroup,
  );
  return (
    <ScrollView className="flex-1" contentContainerClassName="px-5 pb-8">
      <ScreenHeader eyebrow="CARTÕES E CONTAS" title="Tudo sob controle." />
      <View className="mb-3 mt-5 flex-row items-center justify-between">
        <Text className="text-xs font-semibold uppercase tracking-[1.5px] text-[#74817A]">Seus cartões</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Adicionar cartão"
          className="min-h-[44px] flex-row items-center gap-1.5 rounded-lg bg-[#E2EBE3] px-3"
          onPress={onAddCard}
        >
          <Plus size={18} color="#305E4A" />
          <Text className="text-sm font-bold text-[#305E4A]">Adicionar</Text>
        </Pressable>
      </View>
      {cards.map((card) => {
        const used =
          plan.bills.filter((b) => b.cardId === card.id && !b.paid).reduce((sum, b) => sum + b.total, 0) /
          100;
        return (
          <View key={card.id} className="mb-3 rounded-[8px] bg-[#19362F] p-5">
            <View className="flex-row items-center justify-between">
              <View className="flex-row items-center gap-2">
                <CreditCard size={19} color="#A8E6C8" />
                <Text className="text-sm font-semibold text-white">{card.name}</Text>
              </View>
              <Text className="text-xs font-bold uppercase tracking-[1.4px] text-[#A8E6C8]">
                {card.brand}
              </Text>
            </View>
            <Text className="mt-7 text-xs text-[#B7C9BF]">Limite disponível</Text>
            <Text className="mt-1 text-[30px] font-bold text-white">{formatCurrency(card.limit - used)}</Text>
            <View className="mt-5 h-1.5 overflow-hidden rounded-full bg-[#35564A]">
              <View
                className="h-full rounded-full bg-[#A8E6C8]"
                style={{ width: `${Math.min((used / card.limit) * 100, 100)}%` }}
              />
            </View>
            <View className="mt-3 flex-row justify-between">
              <Text className="text-xs text-[#C4D2CA]">Limite usado</Text>
              <Text className="text-xs font-semibold text-white">
                {formatCurrency(used)} de {formatCurrency(card.limit)}
              </Text>
            </View>
            <View className="mt-5 flex-row justify-between border-t border-[#35564A] pt-4">
              <View>
                <Text className="text-[11px] text-[#B7C9BF]">Fechamento</Text>
                <Text className="mt-1 text-sm font-semibold text-white">Dia {card.closingDay}</Text>
              </View>
              <View>
                <Text className="text-[11px] text-[#B7C9BF]">Vencimento</Text>
                <Text className="mt-1 text-sm font-semibold text-white">Dia {card.dueDay}</Text>
              </View>
              <View>
                <Text className="text-[11px] text-[#B7C9BF]">Final</Text>
                <Text className="mt-1 text-sm font-semibold text-white">•• {card.lastFour}</Text>
              </View>
            </View>
          </View>
        );
      })}
      <InvoiceList
        onEditCharge={onEditCharge}
        transactions={transactions}
        plan={plan}
        cards={cards}
        onPay={onPay}
        monthOffset={monthOffset}
        onMonthChange={onMonthChange}
      />
      <View className="mt-7">
        <SectionTitle title="Parcelamentos" />
        {installments.length ? (
          <View className="rounded-[8px] bg-white px-4">
            {installments.map((item) => (
              <View key={item.id} className="flex-row items-center py-4">
                <View className="h-10 w-10 items-center justify-center rounded-xl bg-[#E9F1EA]">
                  <Repeat2 size={18} color="#19362F" />
                </View>
                <View className="ml-3 flex-1">
                  <Text className="text-sm font-semibold text-[#19362F]">{item.description}</Text>
                  <Text className="mt-1 text-xs text-[#74817A]">
                    Parcela {item.installmentNumber} de {item.installmentTotal}
                  </Text>
                </View>
                <Text className="text-sm font-bold text-[#19362F]">{formatCurrency(item.amount)}</Text>
              </View>
            ))}
          </View>
        ) : (
          <EmptyState
            title="Nenhuma compra parcelada"
            detail="Ao lançar uma compra no crédito, escolha o número de parcelas."
          />
        )}
      </View>
      <View className="mt-7">
        <SectionTitle title="Despesas recorrentes" />
        {recurringBills.length ? (
          <View className="rounded-[8px] bg-white px-4">
            {recurringBills.map((bill) => (
              <Pressable
                key={bill.id}
                accessibilityRole="button"
                accessibilityLabel={'Editar recorrência de ' + bill.title}
                onPress={() => onEditBill(bill)}
                className="flex-row items-center py-3"
              >
                <View className="h-10 w-10 items-center justify-center rounded-xl bg-[#E9F1EA]">
                  <CreditCard size={18} color="#19362F" />
                </View>
                <View className="ml-3 flex-1">
                  <Text className="text-sm font-semibold text-[#19362F]">{bill.title}</Text>
                  <Text className="mt-1 text-xs text-[#74817A]">
                    {bill.category} · Próxima em {formatDate(bill.nextDate)}
                  </Text>
                </View>
                <Text className="text-sm font-bold text-[#19362F]">{formatCurrency(bill.amount)}</Text>
                <View className="ml-3">
                  <Pencil size={14} color="#74817A" />
                </View>
              </Pressable>
            ))}
          </View>
        ) : (
          <EmptyState
            title="Nenhuma despesa recorrente"
            detail="Ative “Repetir mensalmente” ao cadastrar ou editar uma despesa."
          />
        )}
      </View>
    </ScrollView>
  );
}
