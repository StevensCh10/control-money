import { useRef, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import type { Plan } from '../../database/cashflow';
import { monthly } from '../../database/services/dates';
import { formatCurrency, type Card, type Transaction } from '../../finance';
import { MonthPicker } from '../../shared/ui';

type Props = {
  onEditCharge: (charge: Transaction) => void;
  transactions: Transaction[];
  plan: Plan;
  cards: Card[];
  monthOffset: number;
  onMonthChange: (offset: number) => void;
  onPay: (id: string, total: number, included?: boolean) => Promise<void>;
};
const display = (date: string) => date.split('-').reverse().join('/');

export function InvoiceList({
  plan,
  cards,
  transactions,
  monthOffset,
  onMonthChange,
  onPay,
  onEditCharge,
}: Props) {
  const [expanded, setExpanded] = useState<string>();
  const [confirm, setConfirm] = useState<string>();
  const [included, setIncluded] = useState(false);
  const [error, setError] = useState('');
  const paying = useRef(false);
  const month = monthly(plan.day, monthOffset, 1).slice(0, 7);
  const bills = plan.bills
    .filter((bill) => bill.due.startsWith(month))
    .sort((a, b) => a.due.localeCompare(b.due));
  async function pay(id: string, total: number) {
    if (paying.current) return;
    paying.current = true;
    try {
      await onPay(id, total, included && plan.reference?.date === plan.day);
      setConfirm(undefined);
      setError('');
    } catch {
      setError('Não foi possível registrar o pagamento. Confira a fatura e tente novamente.');
    } finally {
      paying.current = false;
    }
  }
  return (
    <View className="mt-5">
      <View className="mb-3 flex-row flex-wrap items-center justify-between">
        <Text className="text-base font-bold text-[#19362F]">Faturas</Text>
        <MonthPicker
          monthOffset={monthOffset}
          onChange={(value) => {
            setExpanded(undefined);
            setConfirm(undefined);
            setError('');
            onMonthChange(value);
          }}
        />
      </View>
      {!bills.length && (
        <Text className="rounded-lg bg-white p-4 text-sm text-[#74817A]">Nenhuma fatura neste período.</Text>
      )}
      {bills.map((b) => {
        const closed = b.closing <= plan.day;
        const overdue = !b.paid && b.due < plan.day;
        const name = cards.find((c) => c.id === b.cardId)?.name ?? 'Cartão';
        const amount = formatCurrency(b.total / 100);
        const key = b.id + ':' + b.total;
        return (
          <View key={b.id} className="mb-3 rounded-lg bg-white p-4">
            <View className="flex-row items-center justify-between">
              <Text className="mr-2 flex-1 font-bold text-[#19362F]">{name}</Text>
              <Text className="text-base font-bold text-[#19362F]">{amount}</Text>
            </View>
            <Text className="mt-2 text-xs text-[#52645A]">
              Fechamento {display(b.closing)} · Vencimento {display(b.due)}
            </Text>
            <Text className="mt-2 text-sm font-semibold" style={{ color: overdue ? '#A33D31' : '#426F57' }}>
              {b.paid ? 'Paga em ' + display(b.paid) : overdue ? 'Vencida' : closed ? 'Fechada' : 'Em aberto'}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setExpanded(expanded === b.id ? undefined : b.id)}
              className="py-3"
            >
              <Text className="font-semibold text-[#426F57]">
                {expanded === b.id ? 'Ocultar compras' : 'Ver compras'}
              </Text>
            </Pressable>
            {expanded === b.id &&
              transactions
                .filter((t) => t.invoiceId === b.id && !t.pending)
                .map((t) => (
                  <View
                    key={t.id}
                    className="flex-row items-center justify-between gap-2 border-t border-[#EEF1EC] py-2"
                  >
                    <Text className="flex-1 text-sm text-[#52645A]">
                      {display(t.date)} · {t.description}
                    </Text>
                    <Text className="font-semibold text-[#19362F]">{formatCurrency(t.amount)}</Text>
                    {!b.paid && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={'Editar compra ' + t.description}
                        className="rounded-lg bg-[#E9F1EA] px-3 py-3"
                        onPress={() => {
                          setConfirm(undefined);
                          setError('');
                          onEditCharge(t);
                        }}
                      >
                        <Text className="text-sm font-semibold text-[#19362F]">Editar</Text>
                      </Pressable>
                    )}
                  </View>
                ))}
            {!b.paid &&
              closed &&
              (confirm === key ? (
                <>
                  <Text className="my-3 text-sm text-[#19362F]">
                    Já pagou {amount} ao banco? A confirmação libera o limite e{' '}
                    {included ? 'mantém o saldo informado' : 'desconta o valor do saldo de hoje'}. O app não
                    envia dinheiro.
                  </Text>
                  {plan.reference?.date === plan.day && (
                    <View className="mb-3 flex-row items-center">
                      <Text className="flex-1 text-sm text-[#19362F]">
                        Pagamento já incluído no saldo das {plan.reference.time}?
                      </Text>
                      <Switch value={included} onValueChange={setIncluded} />
                    </View>
                  )}
                  {!!error && <Text className="mb-2 text-sm text-[#A33D31]">{error}</Text>}
                  <Pressable
                    onPress={() => pay(b.id, b.total)}
                    className="items-center rounded-lg bg-[#19362F] py-3"
                  >
                    <Text className="font-bold text-white">Confirmar pagamento</Text>
                  </Pressable>
                  <Pressable onPress={() => setConfirm(undefined)} className="items-center pt-4">
                    <Text className="font-semibold text-[#52645A]">Cancelar</Text>
                  </Pressable>
                </>
              ) : (
                <Pressable
                  accessibilityLabel={'Registrar pagamento de ' + name + ' ' + amount}
                  onPress={() => {
                    setError('');
                    setConfirm(key);
                    setIncluded(false);
                  }}
                  className="mt-3 items-center rounded-lg bg-[#A8E6C8] py-3"
                >
                  <Text className="font-bold text-[#19362F]">Registrar pagamento</Text>
                </Pressable>
              ))}
          </View>
        );
      })}
    </View>
  );
}
