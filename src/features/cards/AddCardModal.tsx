import { Check, X } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, Text, TextInput, View } from 'react-native';
import type { Card } from '../../finance';

export function AddCardModal({ visible, onClose, onSave }: { visible: boolean; onClose: () => void; onSave: (card: Omit<Card, 'id'>) => void | Promise<void | boolean> }) {
  const [name, setName] = useState('');
  const [brand, setBrand] = useState<Card['brand']>('Mastercard');
  const [lastFour, setLastFour] = useState('');
  const [limit, setLimit] = useState('');
  const [closingDay, setClosingDay] = useState('5');
  const [dueDay, setDueDay] = useState('12');
  const [error, setError] = useState('');
  const reset = () => { setName(''); setBrand('Mastercard'); setLastFour(''); setLimit(''); setClosingDay('5'); setDueDay('12'); setError(''); };
  const close = () => { reset(); onClose(); };
  const saving = useRef(false);
  const save = async () => {
    if (saving.current) return;
    const parsedLimit = Number(limit.replace(',', '.'));
    const normalized = lastFour.replace(/\D/g, '').slice(0, 4);
    if (!name.trim() || normalized.length !== 4 || !Number.isFinite(parsedLimit) || parsedLimit <= 0) return setError('Preencha nome, quatro últimos dígitos e limite válidos.');
    const closing = Number(closingDay); const due = Number(dueDay);
    if (!Number.isInteger(closing) || closing < 1 || closing > 31 || !Number.isInteger(due) || due < 1 || due > 31) return setError('Os dias de fechamento e vencimento devem ser válidos.');
    saving.current = true;
    try {
      const saved = await onSave({ name: name.trim(), brand, lastFour: normalized, limit: parsedLimit, closingDay: closing, dueDay: due, color: brand === 'Visa' ? '#D88968' : '#19362F' });
      if (saved !== false) close();
    } catch {
      setError('Não foi possível salvar. Confira os dados e tente novamente.');
    } finally {
      saving.current = false;
    }
  };
  return <Modal visible={visible} animationType="slide" onRequestClose={close} transparent><KeyboardAvoidingView className="flex-1 justify-end bg-black/40" behavior={Platform.OS === 'ios' ? 'padding' : undefined}><View className="rounded-t-[24px] bg-[#F4F5F0] px-5 pb-6 pt-4"><View className="mb-4 flex-row items-center justify-between"><View><Text className="text-[11px] font-bold uppercase tracking-[1.5px] text-[#74817A]">NOVO CARTÃO</Text><Text className="mt-1 text-xl font-bold text-[#19362F]">Cadastrar cartão</Text></View><Pressable accessibilityLabel="Fechar" className="h-10 w-10 items-center justify-center rounded-full bg-white" onPress={close}><X size={18} color="#19362F" /></Pressable></View><View className="mb-4 flex-row rounded-lg bg-[#E5EAE3] p-1">{(['Mastercard', 'Visa'] as const).map((item) => <Pressable key={item} className={`flex-1 items-center rounded-md py-2.5 ${brand === item ? 'bg-white' : ''}`} onPress={() => setBrand(item)}><Text className={`text-sm font-semibold ${brand === item ? 'text-[#19362F]' : 'text-[#74817A]'}`}>{item}</Text></Pressable>)}</View><TextInput className="mb-3 h-12 rounded-lg bg-white px-4 text-sm text-[#19362F]" onChangeText={setName} placeholder="Nome do cartão" value={name} /><TextInput className="mb-3 h-12 rounded-lg bg-white px-4 text-sm text-[#19362F]" keyboardType="number-pad" maxLength={4} onChangeText={setLastFour} placeholder="Últimos 4 dígitos" value={lastFour} /><TextInput className="mb-3 h-12 rounded-lg bg-white px-4 text-sm text-[#19362F]" keyboardType="decimal-pad" onChangeText={setLimit} placeholder="Limite, por exemplo 5000" value={limit} /><View className="mb-4 flex-row gap-3"><View className="flex-1"><Text className="mb-1 text-xs text-[#74817A]">Fechamento</Text><TextInput className="h-12 rounded-lg bg-white px-3 text-sm text-[#19362F]" keyboardType="number-pad" onChangeText={setClosingDay} value={closingDay} /></View><View className="flex-1"><Text className="mb-1 text-xs text-[#74817A]">Vencimento</Text><TextInput className="h-12 rounded-lg bg-white px-3 text-sm text-[#19362F]" keyboardType="number-pad" onChangeText={setDueDay} value={dueDay} /></View></View>{error ? <Text className="mb-3 text-sm font-medium text-[#B85843]">{error}</Text> : null}<Pressable className="h-13 flex-row items-center justify-center gap-2 rounded-lg bg-[#19362F] py-4" onPress={save}><Check size={17} color="white" /><Text className="text-sm font-bold text-white">Cadastrar cartão</Text></Pressable></View></KeyboardAvoidingView></Modal>;
}
