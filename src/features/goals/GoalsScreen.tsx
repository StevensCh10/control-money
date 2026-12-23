import { Check, Pencil, Plus, Target, X } from 'lucide-react-native';
import { useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { formatCurrency, parseGoalAmount, type GoalDraft, type SavingsGoal } from '../../finance';
import { ScreenHeader } from '../../shared/ui';

type Props = {
  goals: SavingsGoal[];
  onSave: (draft: GoalDraft) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
};

const currency = (cents: number) => formatCurrency(cents / 100);
const amountText = (cents: number) => (cents ? (cents / 100).toFixed(2).replace('.', ',') : '');
const inputStyle = 'mb-4 rounded-lg bg-white px-4 py-3 text-base text-[#19362F]';
const labelStyle = 'mb-2 text-sm font-semibold text-[#52645A]';

export function GoalEditor({
  goal,
  onSave,
  onRemove,
  close,
}: Omit<Props, 'goals'> & { goal: GoalDraft; close: () => void }) {
  const [name, setName] = useState(goal.name);
  const [target, setTarget] = useState(amountText(goal.target));
  const [current, setCurrent] = useState(amountText(goal.current));
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);
  const busy = useRef(false);
  const dismiss = () => {
    if (!busy.current) close();
  };

  async function submit() {
    if (busy.current) return;
    const total = parseGoalAmount(target);
    const saved = parseGoalAmount(current.trim() || '0');
    if (!removing) {
      if (!name.trim()) return setError('Informe o nome da meta.');
      if (!(total > 0)) return setError('Informe um objetivo maior que zero, como 1.500,00.');
      if (!Number.isFinite(saved)) return setError('Confira o valor guardado. Use até duas casas decimais.');
    }
    busy.current = true;
    try {
      if (removing && goal.id) await onRemove(goal.id);
      else await onSave({ id: goal.id, name: name.trim(), target: total, current: saved });
      close();
    } catch {
      setError('Não foi possível atualizar a meta. Tente novamente.');
    } finally {
      busy.current = false;
    }
  }

  return (
    <Modal transparent visible animationType="slide" onRequestClose={dismiss}>
      <KeyboardAvoidingView
        className="flex-1 justify-end bg-black/40"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View className="max-h-[90%] rounded-t-[24px] bg-[#F4F5F0] px-5 pb-8 pt-4">
          <View className="mb-4 flex-row items-center justify-between">
            <Text className="text-xl font-bold text-[#19362F]">
              {removing ? 'Excluir meta?' : goal.id ? 'Editar meta' : 'Nova meta'}
            </Text>
            <Pressable
              accessibilityLabel="Fechar"
              onPress={dismiss}
              className="h-11 w-11 items-center justify-center rounded-full bg-white"
            >
              <X size={18} color="#19362F" />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled">
            {removing ? (
              <Text className="mb-5 text-base text-[#52645A]">
                A meta “{goal.name}” sairá do patrimônio. Aportes previstos serão cancelados. Para devolver o dinheiro ao saldo, faça um resgate antes de excluir.
              </Text>
            ) : (
              <>
                <Text className={labelStyle}>Nome da meta</Text>
                <TextInput
                  className={inputStyle}
                  accessibilityLabel="Nome da meta"
                  value={name}
                  onChangeText={setName}
                  placeholder="Ex.: Viagem"
                />
                <Text className={labelStyle}>Quanto quer guardar? (R$)</Text>
                <TextInput
                  className={inputStyle}
                  accessibilityLabel="Valor da meta"
                  keyboardType="decimal-pad"
                  value={target}
                  onChangeText={setTarget}
                  placeholder="0,00"
                />
                <Text className={labelStyle}>Total já guardado (R$)</Text>
                <TextInput
                  className={inputStyle}
                  accessibilityLabel="Total já guardado"
                  keyboardType="decimal-pad"
                  value={current}
                  onChangeText={setCurrent}
                  placeholder="0,00"
                />
                <Text className="mb-4 text-xs text-[#52645A]">
                  O total guardado acompanha seu progresso sem alterar o saldo ou a projeção.
                </Text>
              </>
            )}
            {!!error && <Text className="mb-3 text-sm text-[#A33D31]">{error}</Text>}
            <Pressable
              onPress={submit}
              className="items-center rounded-lg py-4"
              style={{ backgroundColor: removing ? '#A33D31' : '#19362F' }}
            >
              <Text className="font-bold text-white">
                {removing ? 'Confirmar exclusão' : goal.id ? 'Salvar alterações' : 'Criar meta'}
              </Text>
            </Pressable>
            {goal.id && (
              <Pressable
                className="items-center py-4"
                onPress={() => {
                  setError('');
                  setRemoving(!removing);
                }}
              >
                <Text className="font-semibold text-[#A33D31]">{removing ? 'Cancelar' : 'Excluir meta'}</Text>
              </Pressable>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function GoalsScreen({ goals, onSave, onRemove }: Props) {
  const [editing, setEditing] = useState<GoalDraft>();
  const total = goals.reduce((sum, g) => sum + g.current, 0);
  const create = (name = '') => setEditing({ name, current: 0, target: 0 });
  return (
    <>
      <ScrollView className="flex-1" contentContainerClassName="px-5 pb-8">
        <ScreenHeader eyebrow="PLANOS EM ANDAMENTO" title="Metas que importam." />
        <View className="mt-5 rounded-[8px] bg-[#19362F] p-5">
          <View className="flex-row items-center gap-2">
            <Target size={18} color="#A8E6C8" />
            <Text className="text-sm font-semibold text-[#D0DED5]">Total guardado</Text>
          </View>
          <Text className="mt-2 text-[32px] font-bold text-white">{currency(total)}</Text>
          <Text className="mt-1 text-xs text-[#B7C9BF]">
            {goals.length === 1 ? '1 objetivo pessoal' : goals.length + ' objetivos pessoais'}
          </Text>
        </View>
        <View className="mb-3 mt-6 flex-row items-center justify-between">
          <Text className="text-base font-bold text-[#19362F]">Seus objetivos</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => create()}
            className="flex-row items-center gap-1 rounded-lg bg-[#A8E6C8] px-3 py-3"
          >
            <Plus size={16} color="#19362F" />
            <Text className="font-semibold text-[#19362F]">Nova meta</Text>
          </Pressable>
        </View>
        {!goals.length && (
          <View className="rounded-lg bg-white p-4">
            <Text className="mb-2 text-sm text-[#52645A]">
              Crie sua primeira meta ou escolha uma sugestão.
            </Text>
            {['Reserva de emergência', 'Apartamento'].map((name) => (
              <Pressable key={name} onPress={() => create(name)} className="flex-row items-center gap-2 py-3">
                <Plus size={16} color="#4F896C" />
                <Text className="font-semibold text-[#19362F]">{name}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {goals.map((goal) => {
          const done = goal.current >= goal.target;
          const Icon = done ? Check : Target;
          const progress = Math.min(100, (goal.current / goal.target) * 100);
          return (
            <Pressable
              key={goal.id}
              accessibilityRole="button"
              accessibilityLabel={'Editar meta ' + goal.name}
              onPress={() => setEditing(goal)}
              className="mb-3 rounded-lg bg-white p-4"
            >
              <View className="flex-row items-center">
                <View className="h-11 w-11 items-center justify-center rounded-xl bg-[#E9F1EA]">
                  <Icon size={19} color="#4F896C" />
                </View>
                <View className="mx-3 flex-1">
                  <Text className="text-sm font-bold text-[#19362F]">{goal.name}</Text>
                  <Text className="mt-1 text-xs text-[#74817A]">Meta de {currency(goal.target)}</Text>
                </View>
                <Text className="mr-3 text-sm font-bold text-[#19362F]">{Math.floor(progress)}%</Text>
                <Pencil size={15} color="#74817A" />
              </View>
              <View className="mt-4 h-2 overflow-hidden rounded-full bg-[#EEF1EC]">
                <View className="h-full rounded-full bg-[#679984]" style={{ width: `${progress}%` }} />
              </View>
              <View className="mt-2 flex-row flex-wrap justify-between gap-1">
                <Text className="text-xs font-semibold text-[#52645A]">
                  {currency(goal.current)} guardados
                </Text>
                <Text className="text-xs text-[#52645A]">
                  {done ? 'Meta alcançada' : 'Faltam ' + currency(goal.target - goal.current)}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
      {editing && (
        <GoalEditor goal={editing} onSave={onSave} onRemove={onRemove} close={() => setEditing(undefined)} />
      )}
    </>
  );
}
