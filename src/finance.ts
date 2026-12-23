export type TransactionType = 'expense' | 'income';
// Valores das metas em centavos, inclusive no formulário e no armazenamento web.
export type SavingsGoal = { id: string; name: string; target: number; current: number };
export type GoalDraft = Omit<SavingsGoal, 'id'> & { id?: string };

export function parseGoalAmount(input: string) {
  const value = input.trim();
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(value) && !/^\d+\.\d{1,2}$/.test(value)) return NaN;
  const decimal = /\.\d{1,2}$/.test(value) ? value : value.replace(/\./g, '').replace(',', '.');
  const [whole, fraction = ''] = decimal.split('.');
  const cents = Number(whole + fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : NaN;
}
export type RecurringBill = {
  id: string;
  title: string;
  category: Category;
  paymentMethod?: PaymentMethod;
  cardId?: string;
  amount: number;
  nextDate: string;
};
export type PaymentMethod = 'Crédito' | 'Débito' | 'Pix' | 'Dinheiro';
export type Category = 'Alimentação' | 'Casa' | 'Transporte' | 'Saúde' | 'Lazer' | 'Salário' | 'Outros';

export type Card = {
  id: string;
  name: string;
  brand: 'Mastercard' | 'Visa' | 'Nubank';
  lastFour: string;
  limit: number;
  closingDay: number;
  dueDay: number;
  color: string;
};

export type Transaction = {
  included?:boolean;
  invoiceId?: string;
  invoiceMonth?: string;
  id: string;
  type: TransactionType;
  amount: number;
  description: string;
  category: Category;
  date: string;
  paymentMethod?: PaymentMethod;
  cardId?: string;
  installmentGroup?: string;
  installmentNumber?: number;
  installmentTotal?: number;
  pending?: boolean;
  monthly?: boolean;
  recurringId?: string;
  nextDate?: string;
};

export const CATEGORIES: { name: Category; color: string }[] = [
  { name: 'Alimentação', color: '#D88968' },
  { name: 'Casa', color: '#719B83' },
  { name: 'Transporte', color: '#D3A24D' },
  { name: 'Saúde', color: '#7D98A3' },
  { name: 'Lazer', color: '#A07F9C' },
  { name: 'Salário', color: '#5E9D79' },
  { name: 'Outros', color: '#8C9A90' },
];

const now = new Date();
const monthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

export const INITIAL_CARDS: Card[] = [
  { id: 'card-main', name: 'Cartão principal', brand: 'Mastercard', lastFour: '4821', limit: 5000, closingDay: 5, dueDay: 12, color: '#19362F' },
  { id: 'card-aux', name: 'Cartão auxiliar', brand: 'Visa', lastFour: '7310', limit: 2500, closingDay: 10, dueDay: 17, color: '#D88968' },
];

export const INITIAL_TRANSACTIONS: Transaction[] = [
  { id: 'salary', type: 'income', amount: 4000, description: 'Salário', category: 'Salário', date: `${monthPrefix}-02`, paymentMethod: 'Pix' },
  { id: 'rent', type: 'expense', amount: 1050, description: 'Aluguel', category: 'Casa', date: `${monthPrefix}-02`, paymentMethod: 'Pix' },
  { id: 'market', type: 'expense', amount: 512.4, description: 'Mercado do bairro', category: 'Alimentação', date: `${monthPrefix}-03`, paymentMethod: 'Crédito', cardId: 'card-main' },
  { id: 'fuel', type: 'expense', amount: 280, description: 'Combustível', category: 'Transporte', date: `${monthPrefix}-03`, paymentMethod: 'Débito' },
  { id: 'dinner', type: 'expense', amount: 197.7, description: 'Jantar com amigos', category: 'Alimentação', date: `${monthPrefix}-04`, paymentMethod: 'Crédito', cardId: 'card-main' },
  { id: 'gym', type: 'expense', amount: 89.9, description: 'Academia', category: 'Saúde', date: `${monthPrefix}-04`, paymentMethod: 'Débito' },
  { id: 'cinema', type: 'expense', amount: 110, description: 'Cinema', category: 'Lazer', date: `${monthPrefix}-04`, paymentMethod: 'Crédito', cardId: 'card-main' },
  { id: 'internet', type: 'expense', amount: 100, description: 'Internet', category: 'Casa', date: `${monthPrefix}-04`, paymentMethod: 'Pix' },
];

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
}

export function getShiftedMonth(offset: number, date = new Date()): Date {
  const base = typeof date === 'string' ? new Date(`${date}T12:00:00`) : date;
  return new Date(base.getFullYear(), base.getMonth() + offset, 1, 12);
}

export function shiftDateByMonth(date: string, offset: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const shiftedMonth = new Date(year, month - 1 + offset, 1);
  const lastDay = new Date(shiftedMonth.getFullYear(), shiftedMonth.getMonth() + 1, 0).getDate();
  const shiftedDay = Math.min(day, lastDay);
  return `${shiftedMonth.getFullYear()}-${String(shiftedMonth.getMonth() + 1).padStart(2, '0')}-${String(shiftedDay).padStart(2, '0')}`;
}

export function getMonthLabel(date: Date): string {
  return new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(date);
}

export function getMonthTransactions(transactions: Transaction[], date: Date): Transaction[] {
  return transactions.filter((item) => {
    const entryDate = new Date(`${item.date}T12:00:00`);
    return entryDate.getFullYear() === date.getFullYear() && entryDate.getMonth() === date.getMonth();
  });
}

export function formatDate(date: string): string {
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short' }).format(new Date(`${date}T12:00:00`));
}
