import DateTimePicker from '@react-native-community/datetimepicker';
import { Check, ChevronDown, X } from 'lucide-react-native';
import { useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { cycle, monthly as nextMonth } from '../../database/services/dates';
import type { Bill } from '../../database/cashflow';
import {
  CATEGORIES,
  formatCurrency,
  parseGoalAmount,
  type SavingsGoal,
  getMonthLabel,
  type Card,
  type Category,
  type PaymentMethod,
  type Transaction,
  type TransactionType,
} from '../../finance';

const methodOptions: PaymentMethod[] = ['Crédito', 'Débito', 'Pix', 'Dinheiro'];

function toIsoDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function AddTransactionModal({
  reference,
  setupRecurring = false,
  goals,
  invest,
  onCreateGoal,
  invoices,
  series = false,
  charges = [],
  editing,
  visible,
  cards,
  selectedCardId,
  onClose,
  onCardChange,
  onSave,
}: {
  editing?: Transaction;
  reference?: import('../../database/reference').Reference | null;
  setupRecurring?: boolean;
  goals: SavingsGoal[];
  invest: import('../../database/investments').SaveInvestment;
  onCreateGoal: () => void;
  invoices: Bill[];
  series?: boolean;
  charges?: { id: string; card: string; date: string; due: string; amount: number }[];
  visible: boolean;
  cards: Card[];
  selectedCardId: string;
  onClose: () => void;
  onCardChange: (cardId: string) => void;
  onSave: (
    transaction: Omit<Transaction, 'id'>,
    totalAmount: number,
    installments: number,
    editId?: string,
    updateFuture?: boolean,
    series?: boolean,
    chargeId?: string,
  ) => void | Promise<void | boolean>;
}) {
  const [type, setType] = useState<TransactionType>(editing?.type ?? 'expense');
  const [amount, setAmount] = useState(editing ? editing.amount.toFixed(2).replace('.', ',') : '');
  const [description, setDescription] = useState(editing?.description ?? '');
  const [category, setCategory] = useState<Category>(editing?.category ?? 'Alimentação');
  const [date, setDate] = useState(editing?.date ?? toIsoDate(new Date()));
  const [method, setMethod] = useState<PaymentMethod>(
    editing?.paymentMethod ?? (cards.length ? 'Crédito' : 'Pix'),
  );
  const [installments, setInstallments] = useState('1');
  const [error, setError] = useState('');
  const [showDatePicker, setShowDatePicker] = useState(false);

  const [monthly, setMonthly] = useState(editing?.monthly ?? setupRecurring);
  const [pending, setPending] = useState(editing?.pending ?? false);
  const [updateFuture, setUpdateFuture] = useState(false);
  const [chargeId, setChargeId] = useState<string>();
  const [investing, setInvesting] = useState(false);
  const [withdraw, setWithdraw] = useState(false);
  const [goalId, setGoalId] = useState(goals.length === 1 ? goals[0].id : '');
  const statusLabel = investing
    ? withdraw
      ? 'Já resgatei'
      : 'Já investi'
    : type === 'income'
      ? 'Já recebi'
      : 'Já paguei';
  const credit = !investing && type === 'expense' && method === 'Crédito';
  const [reflected, setReflected] = useState(editing?.included ?? setupRecurring);
  const sameDay = !series && !credit && !pending && reference?.date === date;
  const card = credit ? cards.find((item) => item.id === selectedCardId) : undefined;
  const estimate = card && cycle(date, card.closingDay, card.dueDay);
  const invoice =
    estimate &&
    (invoices.find(
      (bill) =>
        bill.cardId === selectedCardId &&
        (editing?.invoiceId && editing.date === date && editing.cardId === selectedCardId
          ? bill.id === editing.invoiceId
          : bill.closing.slice(0, 7) === estimate.closing.slice(0, 7)),
    ) ??
      estimate);
  const close = onClose;
  const saving = useRef(false);
  const save = async () => {
    if (saving.current) return;
    if (investing) {
      const goal = goals.find((g) => g.id === goalId);
      if (!goal) return setError('Escolha uma meta.');
      const cents = parseGoalAmount(amount);
      if (!(cents > 0)) return setError('Informe um valor maior que zero.');
      if (withdraw && cents > goal.current) return setError('O resgate supera o valor guardado.');
      if (!pending && date > toIsoDate(new Date()))
        return setError('Desmarque a confirmação para uma data futura.');
      saving.current = true;
      try {
        await invest({
          kind: 'create',
          included: sameDay && reflected,
          goalId,
          amount: withdraw ? -cents : cents,
          date,
          pending,
          monthly: monthly && !withdraw,
          description: description.trim() || (withdraw ? 'Resgate' : 'Aporte') + ' · ' + goal.name,
        });
        close();
      } catch {
        setError('Não foi possível salvar. Confira o valor e a meta.');
      } finally {
        saving.current = false;
      }
      return;
    }
    if (series && date !== editing?.date && date <= toIsoDate(new Date()))
      return setError('Escolha uma data futura para a próxima cobrança.');
    const parsedAmount = Number(amount.replace(',', '.'));
    const count = Math.max(1, Math.min(48, Number.parseInt(installments, 10) || 1));
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0)
      return setError('Digite um valor maior que zero.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError('Use a data no formato AAAA-MM-DD.');
    if (type === 'income' && count > 1) return setError('Parcelamento está disponível apenas para despesas.');
    if (type === 'expense' && method === 'Crédito' && !selectedCardId)
      return setError('Cadastre um cartão antes de lançar uma despesa.');
    saving.current = true;
    try {
      const saved = await onSave(
        {
          type,
          amount: parsedAmount,
          description: description.trim() || category,
          category,
          date,
          monthly,
          pending: !credit && pending,
          included: sameDay && reflected,
          ...(type === 'expense' ? { paymentMethod: method } : {}),
          ...(type === 'expense' && method === 'Crédito' ? { cardId: selectedCardId } : {}),
        },
        parsedAmount,
        type === 'expense' && method === 'Crédito' ? count : 1,
        editing?.id,
        updateFuture,
        series,
        chargeId,
      );
      if (saved !== false) close();
    } catch (cause) {
      if (cause instanceof Error && cause.message === 'Data de cobrança inválida')
        return setError('Escolha uma data após a última cobrança e dentro do período da assinatura.');
      if (cause instanceof Error && cause.message === 'Fatura já paga')
        return setError('Esta compra pertence a uma fatura já paga.');
      setError('Não foi possível salvar. Confira os dados e tente novamente.');
    } finally {
      saving.current = false;
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close} transparent>
      <KeyboardAvoidingView
        className="flex-1 justify-end bg-black/40"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View className="max-h-[92%] rounded-t-[24px] bg-[#F4F5F0] px-5 pb-6 pt-4">
          <View className="mb-4 flex-row items-center justify-between">
            <View>
              <Text className="text-[11px] font-bold uppercase tracking-[1.5px] text-[#74817A]">
                {editing ? 'EDITAR REGISTRO' : 'NOVO REGISTRO'}
              </Text>
              <Text className="mt-1 text-xl font-bold text-[#19362F]">
                {series ? 'Editar despesa recorrente' : editing ? 'Editar lançamento' : 'Anotar movimento'}
              </Text>
            </View>
            <Pressable
              accessibilityLabel="Fechar"
              className="h-10 w-10 items-center justify-center rounded-full bg-white"
              onPress={close}
            >
              <X size={18} color="#19362F" />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {series ? (
              <Text className="mb-4 text-sm text-[#52645A]">
                As alterações valem para as próximas cobranças. Você também pode corrigir o valor de uma
                cobrança já lançada em fatura não paga.
              </Text>
            ) : (
              <View className="mb-4 flex-row rounded-lg bg-[#E5EAE3] p-1">
                {(['expense', 'income', 'investment'] as const)
                  .filter((item) => (!editing && !setupRecurring) || item !== 'investment')
                  .map((item) => (
                    <Pressable
                      key={item}
                      className={`flex-1 items-center rounded-md py-2.5 ${(investing ? item === 'investment' : type === item) ? 'bg-white' : ''}`}
                      disabled={!!editing?.installmentGroup || !!editing?.recurringId}
                      onPress={() => {
                        if (investing ? item === 'investment' : item === type) return;
                        setInvesting(item === 'investment');
                        setPending(false);
                        setWithdraw(false);
                        setMonthly(setupRecurring);
                        setError('');
                        if (item === 'investment') return;
                        setType(item);
                        setError('');
                        setInstallments('1');
                        setCategory(item === 'income' ? 'Salário' : 'Alimentação');
                      }}
                    >
                      <Text
                        className={`text-xs font-semibold ${(investing ? item === 'investment' : type === item) ? 'text-[#19362F]' : 'text-[#74817A]'}`}
                      >
                        {item === 'investment' ? 'Investimento' : item === 'expense' ? 'Despesa' : 'Receita'}
                      </Text>
                    </Pressable>
                  ))}
              </View>
            )}
            <Text className="mb-2 text-xs font-semibold uppercase tracking-[1px] text-[#74817A]">
              {investing ? 'Valor da movimentação' : 'Valor'}
            </Text>
            <View className="mb-4 flex-row items-center rounded-lg bg-white px-4">
              <Text className="mr-2 text-base font-semibold text-[#74817A]">R$</Text>
              <TextInput
                accessibilityLabel="Valor do lançamento"
                className="h-14 flex-1 text-[26px] font-bold text-[#19362F]"
                keyboardType="decimal-pad"
                onChangeText={setAmount}
                placeholder="0,00"
                placeholderTextColor="#B5BDB7"
                value={amount}
              />
            </View>
            {series && (
              <View className="mb-4 rounded-lg bg-white px-4 py-3">
                <Text className="font-semibold text-[#19362F]">Aplicar valor também à fatura</Text>
                {charges.length === 0 && (
                  <Text className="mt-2 text-sm text-[#52645A]">
                    Nenhuma cobrança desta assinatura foi encontrada em faturas não pagas. Para corrigir uma
                    compra avulsa, abra a fatura em Cartões, toque em Ver compras e depois em Editar.
                  </Text>
                )}
                {charges.map((charge) => (
                  <View key={charge.id} className="mt-3 flex-row items-center gap-2">
                    <View className="flex-1">
                      <Text className="text-sm font-semibold text-[#19362F]">
                        {charge.card} · {formatCurrency(charge.amount)}
                      </Text>
                      <Text className="mt-1 text-xs text-[#52645A]">
                        Compra em {charge.date.split('-').reverse().join('/')} · Vence em{' '}
                        {charge.due.split('-').reverse().join('/')}
                      </Text>
                    </View>
                    <Switch
                      accessibilityLabel={'Corrigir cobrança de ' + charge.card + ' em ' + charge.date}
                      value={chargeId === charge.id}
                      onValueChange={(value) => setChargeId(value ? charge.id : undefined)}
                    />
                  </View>
                ))}
              </View>
            )}
            <Text className="mb-2 text-xs font-semibold uppercase tracking-[1px] text-[#74817A]">
              Descrição
            </Text>
            <TextInput
              className="mb-4 h-12 rounded-lg bg-white px-4 text-sm text-[#19362F]"
              onChangeText={setDescription}
              placeholder={investing ? 'Descrição opcional' : 'Ex.: mercado, conta de luz...'}
              placeholderTextColor="#9AA59D"
              value={description}
            />
            <Text className="mb-2 text-xs font-semibold uppercase tracking-[1px] text-[#74817A]">
              {investing ? 'Meta' : 'Categoria'}
            </Text>
            <View className="mb-4 flex-row flex-wrap gap-2">
              {investing ? (
                <View className="w-full">
                  <View className="mb-3 flex-row gap-2">
                    {['Investir', 'Resgatar'].map((label, index) => (
                      <Pressable
                        key={label}
                        className={`flex-1 items-center rounded-lg py-3 ${withdraw === (index === 1) ? 'bg-[#A8E6C8]' : 'bg-white'}`}
                        onPress={() => {
                          setWithdraw(index === 1);
                          setMonthly(false);
                          setError('');
                        }}
                      >
                        <Text className="font-semibold text-[#19362F]">{label}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <Text className="mb-2 text-sm text-[#52645A]">
                    {withdraw ? 'Resgatar da meta para o saldo' : 'Transferir do saldo para a meta'}
                  </Text>
                  {!goals.length && (
                    <Pressable className="rounded-lg bg-[#A8E6C8] p-4" onPress={onCreateGoal}>
                      <Text>Criar minha primeira meta</Text>
                    </Pressable>
                  )}
                  {goals.map((g) => (
                    <Pressable
                      key={g.id}
                      onPress={() => setGoalId(g.id)}
                      className={`mb-2 flex-row items-center justify-between rounded-lg p-3 ${g.id === goalId ? 'bg-[#E2EBE3]' : 'bg-white'}`}
                    >
                      <Text className="mr-2 flex-1 font-semibold text-[#19362F]">{g.name}</Text>
                      <Text>{formatCurrency(g.current / 100)}</Text>
                      {g.id === goalId && <Check size={17} color="#19362F" />}
                    </Pressable>
                  ))}
                </View>
              ) : (
                CATEGORIES.filter((item) => item.name !== 'Salário' || type === 'income').map((item) => (
                  <Pressable
                    key={item.name}
                    className={`rounded-full border px-3 py-2 ${category === item.name ? 'border-[#19362F] bg-[#19362F]' : 'border-[#DFE5DE] bg-white'}`}
                    onPress={() => setCategory(item.name)}
                  >
                    <Text
                      className={`text-xs font-semibold ${category === item.name ? 'text-white' : 'text-[#52645A]'}`}
                    >
                      {item.name}
                    </Text>
                  </Pressable>
                ))
              )}
            </View>
            <Text className="mb-2 text-xs font-semibold uppercase tracking-[1px] text-[#74817A]">
              {series ? 'Próxima cobrança' : !investing && type === 'income' ? 'Data de recebimento' : 'Data'}
            </Text>
            {Platform.OS === 'web' ? (
              <input
                type="date"
                aria-label="Data do lançamento"
                value={date}
                style={{ padding: 12, marginBottom: 16, borderRadius: 8, border: 0 }}
                onChange={(e) => {
                  if (e.target.value.length === 10) setDate(e.target.value);
                }}
              />
            ) : (
              <Pressable
                className="mb-4 h-12 flex-row items-center rounded-lg bg-white px-4"
                onPress={() => setShowDatePicker(true)}
              >
                <Text className="ml-3 flex-1 text-sm font-medium text-[#19362F]">
                  {new Intl.DateTimeFormat('pt-BR', {
                    day: '2-digit',
                    month: 'long',
                    year: 'numeric',
                  }).format(new Date(`${date}T12:00:00`))}
                </Text>
                <ChevronDown size={16} color="#74817A" />
              </Pressable>
            )}
            {showDatePicker && Platform.OS === 'android' && (
              <DateTimePicker
                value={new Date(`${date}T12:00:00`)}
                mode="date"
                display="default"
                onChange={(_, selected) => {
                  if (selected) setDate(toIsoDate(selected));
                  setShowDatePicker(false);
                }}
              />
            )}
            {showDatePicker && Platform.OS === 'ios' ? (
              <Modal transparent animationType="slide" onRequestClose={() => setShowDatePicker(false)}>
                <View className="flex-1 justify-end bg-black/40">
                  <View className="rounded-t-[20px] bg-white px-5 pb-8 pt-4">
                    <View className="mb-2 flex-row items-center justify-between">
                      <Pressable onPress={() => setShowDatePicker(false)}>
                        <Text className="text-sm font-semibold text-[#74817A]">Cancelar</Text>
                      </Pressable>
                      <Text className="text-sm font-bold text-[#19362F]">Escolher data</Text>
                      <Pressable onPress={() => setShowDatePicker(false)}>
                        <Text className="text-sm font-bold text-[#4F896C]">Pronto</Text>
                      </Pressable>
                    </View>
                    <DateTimePicker
                      value={new Date(`${date}T12:00:00`)}
                      mode="date"
                      display="spinner"
                      onChange={(_, selected) => {
                        if (selected) setDate(toIsoDate(selected));
                      }}
                    />
                  </View>
                </View>
              </Modal>
            ) : null}
            {!investing && type === 'expense' && (
              <>
                <Text className="mb-2 text-xs font-semibold uppercase tracking-[1px] text-[#74817A]">
                  Forma de pagamento
                </Text>
                <View className="mb-4 flex-row flex-wrap gap-2">
                  {methodOptions
                    .filter((option) => !editing?.installmentGroup || option === 'Crédito')
                    .map((item) => (
                      <Pressable
                        key={item}
                        className={`rounded-full border px-3 py-2 ${method === item ? 'border-[#19362F] bg-[#19362F]' : 'border-[#DFE5DE] bg-white'}`}
                        onPress={() => setMethod(item)}
                      >
                        <Text
                          className={`text-xs font-semibold ${method === item ? 'text-white' : 'text-[#52645A]'}`}
                        >
                          {item}
                        </Text>
                      </Pressable>
                    ))}
                </View>
              </>
            )}
            {credit ? (
              <View className="mb-4">
                <Text className="mb-2 text-xs font-semibold uppercase tracking-[1px] text-[#74817A]">
                  Cartão
                </Text>
                <View className="flex-row flex-wrap gap-2">
                  {cards.map((card) => (
                    <Pressable
                      key={card.id}
                      className={`rounded-full border px-3 py-2 ${selectedCardId === card.id ? 'border-[#19362F] bg-[#19362F]' : 'border-[#DFE5DE] bg-white'}`}
                      onPress={() => onCardChange(card.id)}
                    >
                      <Text
                        className={`text-xs font-semibold ${selectedCardId === card.id ? 'text-white' : 'text-[#52645A]'}`}
                      >
                        {card.name} · •••• {card.lastFour}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                {invoice && (
                  <View className="mt-3 rounded-lg bg-[#E2EBE3] px-4 py-3">
                    <Text accessibilityLiveRegion="polite" className="text-sm font-semibold text-[#19362F]">
                      {series
                        ? 'Próxima cobrança'
                        : Number(installments) > 1
                          ? 'Primeira parcela'
                          : 'Esta compra'}
                      {' na fatura de '}
                      {getMonthLabel(new Date(invoice.closing + 'T12:00:00'))}
                    </Text>
                    <Text className="mt-1 text-xs text-[#52645A]">
                      Fecha em {invoice.closing.split('-').reverse().join('/')} · Vence em{' '}
                      {invoice.due.split('-').reverse().join('/')}
                    </Text>
                  </View>
                )}
                {!editing && !monthly && (
                  <View className="mt-3 flex-row items-center justify-between rounded-lg bg-white px-4 py-3">
                    <View>
                      <Text className="text-sm font-semibold text-[#19362F]">Parcelas</Text>
                      <Text className="mt-1 text-xs text-[#74817A]">
                        O valor será dividido nos próximos meses
                      </Text>
                    </View>
                    <View className="flex-row items-center gap-3">
                      <Pressable
                        accessibilityLabel="Diminuir parcelas"
                        className="h-8 w-8 items-center justify-center rounded-full bg-[#EDF1EC]"
                        onPress={() => setInstallments(String(Math.max(1, Number(installments) - 1)))}
                      >
                        <Text className="text-base font-bold text-[#19362F]">−</Text>
                      </Pressable>
                      <TextInput
                        className="min-w-[24px] text-center text-sm font-bold text-[#19362F]"
                        keyboardType="number-pad"
                        onChangeText={setInstallments}
                        value={installments}
                      />
                      <Pressable
                        accessibilityLabel="Aumentar parcelas"
                        className="h-8 w-8 items-center justify-center rounded-full bg-[#EDF1EC]"
                        onPress={() => setInstallments(String(Math.min(48, Number(installments) + 1)))}
                      >
                        <Text className="text-base font-bold text-[#19362F]">+</Text>
                      </Pressable>
                    </View>
                  </View>
                )}
              </View>
            ) : null}
            {editing?.installmentGroup ? (
              <Text className="mb-3 text-sm text-[#52645A]">
                As alterações valem apenas para esta parcela.
              </Text>
            ) : (
              !withdraw &&
              (!editing?.recurringId || editing.monthly) && (
                <View className="mb-3 rounded-lg bg-white px-4 py-2">
                  <View className="flex-row items-center justify-between">
                    <Text className="font-semibold text-[#19362F]">Repetir mensalmente</Text>
                    <Switch
                      accessibilityLabel="Repetir mensalmente"
                      value={monthly}
                      onValueChange={(value) => {
                        setMonthly(value);
                        setInstallments('1');
                      }}
                    />
                  </View>
                  {monthly && (
                    <Text className="pb-2 text-xs text-[#52645A]">
                      Próximo lançamento em{' '}
                      {(editing?.nextDate ?? nextMonth(date, 1)).split('-').reverse().join('/')}.{' '}
                      {credit ? 'As compras entram na fatura.' : 'Confirme cada mês para atualizar o saldo.'}
                    </Text>
                  )}
                  {editing?.monthly && !monthly && (
                    <Text className="pb-2 text-xs text-[#B85843]">
                      Ao salvar, as próximas repetições serão canceladas. O histórico será mantido.
                    </Text>
                  )}
                  {editing?.monthly && monthly && (
                    <View className="flex-row items-center justify-between">
                      <Text className="flex-1 text-sm text-[#19362F]">
                        Aplicar alterações aos próximos meses, mantendo o dia original
                      </Text>
                      <Switch
                        accessibilityLabel="Aplicar aos próximos meses"
                        value={updateFuture}
                        onValueChange={setUpdateFuture}
                      />
                    </View>
                  )}
                </View>
              )
            )}
            {!series && !credit && (
              <View className="mb-3 flex-row items-center justify-between rounded-lg bg-white px-4 py-2">
                <Text className="font-semibold text-[#19362F]">{statusLabel}</Text>
                <Switch
                  accessibilityLabel={statusLabel}
                  value={!pending}
                  onValueChange={(value) => {
                    if (value && editing?.pending && reference && date < reference.date)
                      setDate(toIsoDate(new Date()));
                    setPending(!value);
                  }}
                />
              </View>
            )}
            {sameDay && reference && (
              <View className="mb-3 rounded-lg bg-[#E2EBE3] p-3">
                <View className="flex-row items-center justify-between">
                  <Text className="flex-1 font-semibold text-[#19362F]">Já estava no saldo informado?</Text>
                  <Switch
                    accessibilityLabel="Já estava no saldo informado"
                    value={reflected}
                    onValueChange={setReflected}
                  />
                </View>
                <Text className="text-xs leading-5 text-[#52645A]">
                  Referência de {reference.date.split('-').reverse().join('/')} às {reference.time}.{' '}
                  {reflected
                    ? 'Será registrado sem alterar o saldo novamente.'
                    : 'Vai alterar o saldo disponível.'}
                </Text>
              </View>
            )}
            {!series && !credit && !pending && reference && date < reference.date && (
              <Text className="mb-3 text-sm text-[#52645A]">
                Data anterior ao saldo informado. Este lançamento ficará apenas no histórico do caixa.
              </Text>
            )}
            {error ? <Text className="mb-3 text-sm font-medium text-[#B85843]">{error}</Text> : null}
            <Pressable
              className="mb-2 h-13 flex-row items-center justify-center gap-2 rounded-lg bg-[#19362F] py-4"
              onPress={save}
            >
              <Check size={17} color="white" />
              <Text className="text-sm font-bold text-white">
                {investing
                  ? withdraw
                    ? 'Registrar resgate'
                    : 'Salvar investimento'
                  : series
                    ? chargeId
                      ? 'Atualizar fatura e recorrência'
                      : 'Salvar recorrência'
                    : editing
                      ? 'Salvar alterações'
                      : 'Salvar lançamento'}
              </Text>
            </Pressable>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
