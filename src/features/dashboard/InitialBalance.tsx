import { Pencil } from 'lucide-react-native';
import { useState } from 'react';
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
import { formatCurrency, parseGoalAmount } from '../../finance';
import { today, date } from '../../database/services/dates';
import type { Reference, SaveBalance } from '../../database/reference';

type Fields = { initial: number; reference?: Reference | null; onSave: SaveBalance };
const display = (day: string) => day.split('-').reverse().join('/');
export function BalanceFields({ initial, reference, onSave, setup = false }: Fields & { setup?: boolean }) {
  const [value, setValue] = useState(
    initial || reference ? (Math.abs(initial) / 100).toFixed(2).replace('.', ',') : '',
  );
  const [negative, setNegative] = useState(initial < 0);
  const [day, setDay] = useState(display(setup ? today() : (reference?.date ?? today())));
  const [dated, setDated] = useState(setup || !!reference || initial === 0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    const cents = parseGoalAmount(value) * (negative ? -1 : 1);
    if (!Number.isSafeInteger(cents)) return setError('Informe o saldo em reais, como 1.250,50.');
    const iso = day.split('/').reverse().join('-');
    if (dated) {
      try {
        if (date(iso) > today()) return setError('Escolha hoje ou uma data anterior.');
      } catch {
        return setError('Confira a data. Use DD/MM/AAAA.');
      }
    }
    setSaving(true);
    try {
      await onSave(cents, dated ? iso : undefined);
    } catch {
      setError('Não foi possível salvar o saldo. Tente novamente.');
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      {!setup && (
        <View className="my-3 flex-row items-center justify-between">
          <Text className="font-semibold text-[#19362F]">Usar data de referência</Text>
          <Switch value={dated} onValueChange={setDated} />
        </View>
      )}
      <Text className="mb-4 text-sm leading-5 text-[#52645A]">
        {dated
          ? 'Some o dinheiro disponível nas contas e na carteira. Deixe de fora os valores guardados nas metas.'
          : 'Informe o saldo antes do primeiro lançamento. Todos os lançamentos serão contabilizados.'}
      </Text>
      <Text className="mb-2 font-semibold text-[#19362F]">Saldo em reais</Text>
      <TextInput
        accessibilityLabel="Saldo em reais"
        keyboardType="decimal-pad"
        placeholder="0,00"
        value={value}
        onChangeText={(text) => {
          setValue(text);
          setError('');
        }}
        className="rounded-lg bg-white px-4 py-3 text-2xl font-semibold text-[#19362F]"
      />
      <View className="my-3 flex-row items-center justify-between">
        <Text className="font-semibold text-[#19362F]">Saldo negativo</Text>
        <Switch accessibilityLabel="Saldo negativo" value={negative} onValueChange={setNegative} />
      </View>
      {dated && (
        <>
          <Text className="mb-2 font-semibold text-[#19362F]">Data de referência</Text>
          <TextInput
            accessibilityLabel="Data de referência"
            placeholder="DD/MM/AAAA"
            keyboardType="number-pad"
            value={day}
            selectTextOnFocus
            onChangeText={(text) => {
              const d = text.replace(/\D/g, '').slice(0, 8);
              setDay([d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('/'));
              setError('');
            }}
            className="rounded-lg bg-white px-4 py-3 text-base text-[#19362F]"
          />
          <Text className="my-3 text-xs leading-5 text-[#52645A]">
            Ao salvar, este saldo substitui a referência anterior. Movimentações já efetivadas até essa data
            ficam no histórico. Pagamentos posteriores alteram o saldo normalmente.
          </Text>
        </>
      )}
      {!!error && <Text className="mb-3 text-sm text-[#A33D31]">{error}</Text>}
      <Pressable disabled={saving} onPress={save} className="items-center rounded-lg bg-[#19362F] py-4">
        <Text className="font-bold text-white">
          {saving ? 'Salvando…' : setup ? 'Salvar e continuar' : 'Salvar saldo'}
        </Text>
      </Pressable>
    </>
  );
}

export function InitialBalance({
  initial,
  opening,
  reference,
  onSave,
  onReview,
}: Fields & { opening: number; onReview: () => void }) {
  const [visible, setVisible] = useState(false);
  return (
    <>
      <Pressable
        onPress={() => setVisible(true)}
        accessibilityRole="button"
        className="min-h-12 flex-row flex-wrap items-center justify-between gap-2 py-3"
      >
        <Text className="text-xs text-[#B7C9BF]">
          {reference
            ? 'Base em ' + display(reference.date) + ': ' + formatCurrency(initial / 100)
            : 'Saldo anterior: ' + formatCurrency(opening / 100)}
        </Text>
        <View className="flex-row items-center gap-1">
          <Pencil color="#A8E6C8" size={13} />
          <Text className="text-xs font-semibold text-[#A8E6C8]">
            {reference ? 'Ajustar saldo' : 'Definir saldo inicial'}
          </Text>
        </View>
      </Pressable>
      {visible && (
        <Modal visible transparent animationType="slide" onRequestClose={() => setVisible(false)}>
          <KeyboardAvoidingView
            className="flex-1 justify-end bg-black/40"
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <View className="max-h-[90%] rounded-t-[24px] bg-[#F4F5F0]">
              <ScrollView contentContainerClassName="p-5 pb-8" keyboardShouldPersistTaps="handled">
                <Text className="text-xl font-bold text-[#19362F]">Ajustar saldo</Text>
                <BalanceFields
                  initial={initial}
                  reference={reference}
                  onSave={async (amount, day) => {
                    await onSave(amount, day);
                    setVisible(false);
                  }}
                />
                <Pressable
                  onPress={() => {
                    setVisible(false);
                    onReview();
                  }}
                  className="items-center py-4"
                >
                  <Text className="font-semibold text-[#426F57]">Rever configuração inicial</Text>
                </Pressable>
                <Pressable onPress={() => setVisible(false)} className="items-center py-3">
                  <Text className="font-semibold text-[#52645A]">Cancelar</Text>
                </Pressable>
              </ScrollView>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      )}
    </>
  );
}
