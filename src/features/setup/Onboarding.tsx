import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Wallet, CreditCard, Repeat2, Target, Check } from 'lucide-react-native';
import type { useFinance } from '../../hooks/useFinance';
import { BalanceFields } from '../dashboard/InitialBalance';
import { GoalEditor } from '../goals/GoalsScreen';
import { formatCurrency, parseGoalAmount, type Card } from '../../finance';
import { cashflow, type Plan } from '../../database/cashflow';
import { cycle, monthly } from '../../database/services/dates';

type Finance = ReturnType<typeof useFinance>;
const display = (day: string) => day.split('-').reverse().join('/');
function Button({
  label,
  onPress,
  primary = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      className={`mb-3 items-center rounded-xl px-3 py-4 ${primary ? 'bg-[#19362F]' : 'bg-[#E2EBE3]'}`}
    >
      <Text className={`font-bold ${primary ? 'text-white' : 'text-[#19362F]'}`}>{label}</Text>
    </Pressable>
  );
}

function ExistingBill({
  finance,
  plan,
  card,
  close,
}: {
  finance: Finance;
  plan: Plan;
  card: Card;
  close: () => void;
}) {
  const [offset, setOffset] = useState(0);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const closing = monthly(plan.day, offset, card.closingDay);
  const purchase = new Date(Date.parse(closing) - 86400000).toISOString().slice(0, 10);
  const { due } = cycle(purchase, card.closingDay, card.dueDay);
  const existing = plan.bills.find((b) => b.cardId === card.id && b.closing === closing);
  async function save() {
    const value = parseGoalAmount(amount);
    if (!(value > 0)) return setError('Informe o valor da fatura.');
    setBusy(true);
    try {
      const result = await finance.addTransaction(
        {
          description: 'Fatura anterior · ' + card.name,
          date: purchase,
          amount: value / 100,
          category: 'Outros',
          type: 'expense',
          paymentMethod: 'Crédito',
          cardId: card.id,
        },
        value / 100,
        1,
      );
      if (result !== false) close();
    } catch {
      setError('Não foi possível salvar esta fatura.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <View className="mb-4 rounded-xl bg-white p-4">
      <Text className="font-semibold text-[#19362F]">{card.name} · Fatura em aberto</Text>
      <View className="my-3 flex-row items-center justify-between">
        <Pressable accessibilityLabel="Fatura anterior" onPress={() => setOffset(offset - 1)} className="p-3">
          <Text>◀</Text>
        </Pressable>
        <Text className="text-sm font-semibold">Vence em {display(due)}</Text>
        <Pressable accessibilityLabel="Próxima fatura" onPress={() => setOffset(offset + 1)} className="p-3">
          <Text>▶</Text>
        </Pressable>
      </View>
      {existing ? (
        <Text className="mb-3 text-sm">
          Essa fatura já tem lançamentos. Confira em Cartões para evitar duplicação.
        </Text>
      ) : (
        <>
          <Text className="mb-3 text-sm leading-5 text-[#52645A]">
            O total ficará como uma compra em {display(purchase)}, véspera do fechamento. Não cadastre essas
            compras novamente.
          </Text>
          <TextInput
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
            accessibilityLabel="Valor da fatura"
            placeholder="R$ 0,00"
            className="mb-4 rounded-lg bg-[#F4F5F0] p-3 text-lg"
          />
          {!!error && <Text className="mb-3 text-[#A33D31]">{error}</Text>}
          <Button label="Salvar fatura" primary disabled={busy} onPress={save} />
        </>
      )}
      <Button label="Cancelar" disabled={busy} onPress={close} />
    </View>
  );
}

const pages = [
  {
    title: 'Vamos organizar suas finanças?',
    detail:
      'Comece pelo saldo que você tem hoje. Você pode pular qualquer etapa e terminar depois, sem criar conta.',
    icon: Wallet,
  },
  { title: 'Quanto você tem disponível?', detail: '', icon: Wallet },
  {
    title: 'Seus cartões',
    detail: 'Cadastre os cartões que usa e, se quiser, as faturas que ainda precisa pagar.',
    icon: CreditCard,
  },
  {
    title: 'O que se repete?',
    detail:
      'Inclua salários, contas e assinaturas. Escolha a primeira data e confira se o valor já está no saldo informado.',
    icon: Repeat2,
  },
  {
    title: 'Quanto já guardou?',
    detail:
      'Cadastre suas metas e o total guardado em cada uma. Esses valores entram no patrimônio sem reduzir o saldo disponível.',
    icon: Target,
  },
];

export function Onboarding({
  finance,
  plan,
  addCard,
  addRecurring,
}: {
  finance: Finance;
  plan: Plan;
  addCard: () => void;
  addRecurring: () => void;
}) {
  const [creating, setCreating] = useState(false);
  const [card, setCard] = useState<Card>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const step = finance.step;
  const { title, detail, icon: Icon } = pages[step];
  const current = cashflow(plan, finance.cards, finance.transactions, 0).available;
  async function go(index: number) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await finance.setStep(index);
      setCard(undefined);
    } catch {
      setError('Não foi possível salvar a etapa. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }
  const entries = finance.transactions
    .filter((t) => t.monthly)
    .filter((t, i, all) => all.findIndex((r) => r.recurringId === t.recurringId) === i);
  return (
    <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        key={step}
        contentContainerClassName="grow px-6 pb-8 pt-5"
        keyboardShouldPersistTaps="handled"
      >
        <View className="mb-6 flex-row items-center justify-between">
          <Text className="text-xs font-bold uppercase tracking-[1.5px] text-[#52645A]">
            {step ? 'Etapa ' + step + ' de 4' : 'Boas-vindas'}
          </Text>
          {step > 0 && (
            <Pressable onPress={() => go(step - 1)} className="p-3">
              <Text className="font-semibold text-[#426F57]">Voltar</Text>
            </Pressable>
          )}
        </View>
        {step > 0 && (
          <View className="mb-6 flex-row gap-2">
            {[1, 2, 3, 4].map((n) => (
              <View
                key={n}
                className={`h-1 flex-1 rounded-full ${n <= step ? 'bg-[#426F57]' : 'bg-[#DDE7DF]'}`}
              />
            ))}
          </View>
        )}
        <View className={step === 0 ? 'mb-6 mt-8 rounded-2xl bg-[#19362F] p-6' : 'mb-5'}>
          <View className="mb-4 h-12 w-12 items-center justify-center rounded-xl bg-[#A8E6C8]">
            <Icon size={23} color="#19362F" />
          </View>
          <Text className={`text-3xl font-bold ${step ? 'text-[#19362F]' : 'text-white'}`}>{title}</Text>
          {!!detail && (
            <Text className={`mt-3 text-base leading-6 ${step ? 'text-[#52645A]' : 'text-[#D0DED5]'}`}>
              {detail}
            </Text>
          )}
        </View>
        {step === 1 && (
          <BalanceFields
            setup
            initial={current}
            reference={plan.reference}
            onSave={async (value, date) => {
              await finance.saveInitial(value, date);
              await go(2);
            }}
          />
        )}
        {step === 2 && (
          <>
            {finance.cards.map((c) => (
              <View key={c.id} className="mb-3 rounded-lg bg-white p-4">
                <Text className="font-semibold text-[#19362F]">
                  {c.name} · •••• {c.lastFour}
                </Text>
                {plan.bills
                  .filter((b) => b.cardId === c.id && !b.paid)
                  .map((b) => (
                    <Text key={b.id} className="mt-2 text-sm">
                      Vence em {display(b.due)} · {formatCurrency(b.total / 100)}
                    </Text>
                  ))}
                <Pressable onPress={() => setCard(c)} className="pt-3">
                  <Text className="font-semibold text-[#426F57]">+ Informar fatura existente</Text>
                </Pressable>
              </View>
            ))}
            {card ? (
              <ExistingBill
                key={card.id}
                finance={finance}
                card={card}
                plan={plan}
                close={() => setCard(undefined)}
              />
            ) : (
              <Button label="+ Adicionar cartão" onPress={addCard} />
            )}
          </>
        )}
        {step === 3 && (
          <>
            {entries.map((t) => (
              <View key={t.id} className="mb-2 flex-row items-center gap-2 rounded-lg bg-white p-4">
                <Check size={16} color="#426F57" />
                <Text className="flex-1">{t.description}</Text>
                <Text>{formatCurrency(t.amount)}</Text>
              </View>
            ))}
            <Button label="+ Receita ou despesa mensal" onPress={addRecurring} />
          </>
        )}
        {step === 4 && (
          <>
            {finance.goals.map((g) => (
              <View key={g.id} className="mb-2 flex-row rounded-lg bg-white p-4">
                <Text className="flex-1">{g.name}</Text>
                <Text>{formatCurrency(g.current / 100)}</Text>
              </View>
            ))}
            <Button label="+ Adicionar meta" onPress={() => setCreating(true)} />
            {creating && (
              <GoalEditor
                goal={{ name: '', target: 0, current: 0 }}
                onSave={finance.saveGoal}
                onRemove={finance.removeGoal}
                close={() => setCreating(false)}
              />
            )}
          </>
        )}
        {!!error && <Text className="my-3 text-[#A33D31]">{error}</Text>}
        <View className="grow" />
        {!card && (
          <View className="mt-5">
            {step !== 1 && (
              <Button
                primary
                disabled={busy}
                onPress={() => go(step + 1)}
                label={step === 0 ? 'Começar' : step === 4 ? 'Finalizar' : 'Continuar'}
              />
            )}
            {step === 1 && <Button disabled={busy} label="Pular saldo" onPress={() => go(2)} />}
            {step < 4 && (
              <Pressable disabled={busy} className="items-center py-4" onPress={() => go(5)}>
                <Text className="font-semibold text-[#426F57]">Ir direto ao início</Text>
              </Pressable>
            )}
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
