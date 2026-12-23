import type { Schedule } from '../repositories';

export function check(condition: unknown, message = 'Dados inválidos'): asserts condition {
  if (!condition) throw new Error(message);
}
export function money(value: number, minimum = 1) {
  check(Number.isSafeInteger(value) && value >= minimum, 'Valor inválido em centavos');
  return value;
}
export function today() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
export function date(value: string) {
  check(
    /^\d{4}-\d\d-\d\d$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().startsWith(value),
    'Data inválida',
  );
  return value;
}
export function monthly(value: string, offset: number, day = Number(value.slice(8))) {
  const last = new Date(date(value));
  last.setUTCMonth(last.getUTCMonth() + offset + 1, 0);
  last.setUTCDate(Math.min(last.getUTCDate(), day));
  return last.toISOString().slice(0, 10);
}
export function next(rule: Pick<Schedule, 'frequency' | 'start_date'>, current: string) {
  if (rule.frequency === 'weekly')
    return new Date(Date.parse(current) + 604800000).toISOString().slice(0, 10);
  return monthly(current, rule.frequency === 'monthly' ? 1 : 12, Number(rule.start_date.slice(8)));
}

export function cycle(purchase: string, closingDay: number, dueDay: number, offset = 0, override?: string) {
  const base = override ? date(override + '-01') : purchase;
  const shift = !override && purchase >= monthly(purchase, 0, closingDay) ? 1 : 0;
  const closing = monthly(base, shift + offset, closingDay);
  const due = monthly(closing, 0, dueDay);
  return { closing, due: due <= closing ? monthly(closing, 1, dueDay) : due };
}
