import {
  Pencil,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  House,
  Utensils,
} from 'lucide-react-native';
import { Pressable, Text, View } from 'react-native';
import {
  formatCurrency,
  formatDate,
  getMonthLabel,
  getShiftedMonth,
  type Category,
  type Transaction,
} from '../finance';

export { getMonthLabel } from '../finance';
export const INK = '#19362F';
export const MINT = '#A8E6C8';

const categoryIcons = { Alimentação: Utensils, Casa: House, Outros: CircleHelp } as const;

export function IconBox({ category, color = '#E4EAE4' }: { category: Category; color?: string }) {
  const Icon = categoryIcons[category as keyof typeof categoryIcons] ?? CircleHelp;
  return (
    <View className="h-11 w-11 items-center justify-center rounded-xl" style={{ backgroundColor: color }}>
      <Icon size={19} color={INK} strokeWidth={1.8} />
    </View>
  );
}

export function TransactionRow({
  transaction,
  onEdit,
}: {
  onEdit: (item: Transaction) => void;
  transaction: Transaction;
}) {
  const isIncome = transaction.type === 'income';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={'Editar ' + transaction.description}
      onPress={() => onEdit(transaction)}
      className="flex-row items-center py-3"
    >
      <IconBox category={transaction.category} />
      <View className="ml-3 flex-1">
        <Text className="text-[15px] font-semibold text-[#19362F]" numberOfLines={1}>
          {transaction.description}
        </Text>
        <Text className="mt-1 text-xs text-[#74817A]">
          {transaction.pending ? 'Pendente · ' : ''}
          {transaction.monthly ? 'Mensal · ' : ''}
          {transaction.category}
          {transaction.type === 'expense' && transaction.paymentMethod
            ? ' · ' + transaction.paymentMethod
            : ''}
          {transaction.installmentNumber && transaction.installmentTotal
            ? ` · ${transaction.installmentNumber}/${transaction.installmentTotal}`
            : ''}
        </Text>
      </View>
      <View className="items-end">
        <Text
          className={`text-sm font-bold ${isIncome ? 'text-[#4F896C]' : 'text-[#19362F]'}`}
        >{`${isIncome ? '+' : '−'} ${formatCurrency(transaction.amount)}`}</Text>
        <Text className="mt-1 text-xs capitalize text-[#98A29B]">{formatDate(transaction.date)}</Text>
      </View>
      <View className="ml-3">
        <Pencil size={14} color="#74817A" />
      </View>
    </Pressable>
  );
}

export function MonthPicker({
  monthOffset,
  onChange,
}: {
  monthOffset: number;
  onChange: (offset: number) => void;
}) {
  const selectedMonth = getShiftedMonth(monthOffset);
  return (
    <View className="flex-row items-center gap-3">
      <Pressable
        accessibilityLabel="Mês anterior"
        className="h-9 w-9 items-center justify-center rounded-full bg-white"
        onPress={() => onChange(monthOffset - 1)}
      >
        <ChevronLeft size={18} color={INK} />
      </Pressable>
      <Pressable
        className="min-w-[132px] flex-row items-center justify-center gap-1"
        onPress={() => onChange(0)}
      >
        <Text className="text-sm font-semibold capitalize text-[#19362F]">
          {getMonthLabel(selectedMonth)}
        </Text>
        <ChevronDown size={14} color={INK} />
      </Pressable>
      <Pressable
        accessibilityLabel="Próximo mês"
        className="h-9 w-9 items-center justify-center rounded-full bg-white"
        onPress={() => onChange(monthOffset + 1)}
      >
        <ChevronRight size={18} color={INK} />
      </Pressable>
    </View>
  );
}

export function SectionTitle({
  title,
  action,
  onPress,
}: {
  title: string;
  action?: string;
  onPress?: () => void;
}) {
  return (
    <View className="mb-3 flex-row items-center justify-between">
      <Text className="text-lg font-bold text-[#19362F]">{title}</Text>
      {action ? (
        <Pressable onPress={onPress}>
          <Text className="text-sm font-semibold text-[#5E8D77]">{action}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function ScreenHeader({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <View className="mb-2 mt-3">
      <Text className="text-[11px] font-bold uppercase tracking-[2px] text-[#74817A]">{eyebrow}</Text>
      <Text className="mt-1 text-2xl font-bold text-[#19362F]">{title}</Text>
    </View>
  );
}

export function EmptyState({ title, detail }: { title: string; detail: string }) {
  return (
    <View className="items-center rounded-[8px] bg-white px-6 py-7">
      <Text className="mt-3 text-sm font-bold text-[#19362F]">{title}</Text>
      <Text className="mt-1 text-center text-xs leading-5 text-[#74817A]">{detail}</Text>
    </View>
  );
}
