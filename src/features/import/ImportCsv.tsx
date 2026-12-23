import { useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getDocumentAsync } from 'expo-document-picker';
import { File } from 'expo-file-system';
import { EncodingType, readAsStringAsync } from 'expo-file-system/legacy';
import { CATEGORIES, formatCurrency, type Card, type Transaction } from '../../finance';
import type { Plan } from '../../database/cashflow';
import { monthly } from '../../database/services/dates';
import {
  invoiceReview,
  invoiceEnds,
  matchCard,
  preview,
  readStatement,
  type ImportRows,
  type Mapping,
  type Statement,
} from './csv';

const fields = { date: 'Data', description: 'Descrição', value: 'Valor', direction: 'Tipo de movimento' };
function Button({
  label,
  press,
  active = false,
  disabled = false,
}: {
  label: string;
  press: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={press}
      className="rounded-lg px-3 py-3"
      style={{ backgroundColor: active ? '#193930' : '#E4EFE9', opacity: disabled ? 0.5 : 1 }}
    >
      <Text style={{ color: active ? 'white' : '#193930', fontWeight: '600', textAlign: 'center' }}>
        {label}
      </Text>
    </Pressable>
  );
}
// No Android, o modo blob usa o ContentResolver com a URI concedida pelo seletor.
function androidDocument(uri: string): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    if (!/^(content|file):\/\//i.test(uri)) return reject(Error('Origem de arquivo inválida.'));
    const request = new XMLHttpRequest();
    request.open('GET', uri);
    request.responseType = 'blob';
    request.timeout = 20000;
    request.onerror = request.ontimeout = () =>
      reject(Error('O Android não conseguiu abrir o documento selecionado.'));
    request.onload = () => {
      const blob = request.response;
      if (!blob || blob.size > 2000000) {
        reject(Error('Escolha um CSV válido de até 2 MB.'));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(Error('Falha ao ler os dados do documento.'));
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.readAsArrayBuffer(blob);
    };
    request.send();
  });
}

async function choose() {
  const android = Platform.OS === 'android';
  const result = await getDocumentAsync({ type: '*/*', copyToCacheDirectory: !android, base64: false });
  if (result.canceled) return;
  const asset = result.assets[0];
  if (!/\.csv$/i.test(asset.name)) throw Error('Selecione um arquivo .csv.');
  if ((asset.size ?? 0) > 2000000) throw Error('Escolha um CSV de até 2 MB.');
  if (android) {
    const bytes = new Uint8Array(await androidDocument(asset.uri));
    return readStatement(decodeCsv(bytes), asset.name);
  }
  let text: string | undefined;
  try {
    text = asset.file ? await asset.file.text() : await new File(asset.uri).text();
  } catch {
    // A segunda leitura usa outra API e preserva arquivos em Latin-1.
  }
  if (text === undefined || text.includes('\uFFFD')) {
    try {
      text = await readEncoded();
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : '';
      const detail = /^[A-Z_0-9]{2,64}$/.test(code) ? code : 'CSV_LEITURA';
      throw Error(`Arquivo selecionado, mas falhou a leitura do conteúdo (${detail}).`);
    }
  }
  return readStatement(text, asset.name);

  async function readEncoded() {
    const bytes = asset.file
      ? new Uint8Array(await asset.file.arrayBuffer())
      : Uint8Array.from(atob(await readAsStringAsync(asset.uri, { encoding: EncodingType.Base64 })), (char) =>
          char.charCodeAt(0),
        );
    return decodeCsv(bytes);
  }
}

function decodeCsv(bytes: Uint8Array) {
  const decoded = new TextDecoder().decode(bytes);
  if (!decoded.includes('\uFFFD')) return decoded;
  let latin = '';
  for (let i = 0; i < bytes.length; i += 4096) latin += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return latin;
}

export function ImportCsv({
  cards,
  transactions,
  plan,
  save,
  done,
}: {
  cards: Card[];
  transactions: Transaction[];
  plan: Plan;
  save: ImportRows;
  done: (day: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<Statement>();
  const [field, setField] = useState<keyof Mapping>();
  const [cardId, setCardId] = useState('');
  const [confirmedIncome, setConfirmedIncome] = useState(false);
  const [includeAll, setIncludeAll] = useState(false);
  const ends = file?.invoice ? invoiceEnds(file) : [];
  const card = cards.find((c) => c.id === cardId);
  const [review, setReview] = useState<
    ReturnType<typeof preview> & Partial<Pick<ReturnType<typeof invoiceReview>, 'closing' | 'due' | 'paid'>>
  >();
  function reviewFile(month?: string) {
    setConfirmedIncome(false);
    if (!file) return;
    if (file.invoice && !card) throw Error('Selecione um cartão.');
    setReview(
      file.invoice && card
        ? invoiceReview(file, card, transactions, plan.bills, month, includeAll)
        : preview(file, transactions, ref),
    );
    setField(undefined);
    move(0);
  }
  const [page, setPage] = useState(0);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const scroll = useRef<ScrollView>(null);
  const ref = plan.reference;
  function close() {
    if (lock.current) return;
    setOpen(false);
    setFile(undefined);
    setReview(undefined);
    setField(undefined);
    setError('');
  }
  function move(n: number) {
    setPage(n);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível ler o arquivo.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const selected = review?.candidates.filter((c) => c.selected && !c.blocked).map((c) => c.item) ?? [];
  const checkIncome = !file?.invoice && selected.length > 1 && selected.every(t => t.type === 'income') && !confirmedIncome;
  const total = (type: Transaction['type']) =>
    formatCurrency(selected.filter((t) => t.type === type).reduce((sum, t) => sum + t.amount, 0));
  const used = plan.bills.filter((b) => b.cardId === cardId && !b.paid).reduce((sum, b) => sum + b.total, 0);
  const exceeds =
    file?.invoice &&
    card &&
    used + selected.reduce((sum, t) => sum + Math.round(t.amount * 100), 0) > Math.round(card.limit * 100);
  async function submit() {
    if (
      review?.paid ||
      exceeds ||
      !selected.length ||
      (file?.invoice && selected.some((t) => !card || t.cardId !== card.id))
    )
      return;
    await run(async () => {
      try {
        await save(selected);
      } catch {
        throw Error('Não foi possível salvar. Confira os lançamentos e tente novamente.');
      }
      setSuccess(selected.length + ' lançamento(s) importado(s).');
      done(selected.reduce((last, t) => (last > t.date ? last : t.date), ''));
      setOpen(false);
      setFile(undefined);
      setReview(undefined);
    });
  }
  return (
    <View className="mb-4 gap-2">
      <Button
        label="Importar CSV"
        press={() => {
          setSuccess('');
          setOpen(true);
        }}
      />
      {success && <Text>{success}</Text>}
      <Modal visible={open} animationType="slide" onRequestClose={close}>
        <SafeAreaView style={{ flex: 1, backgroundColor: '#F5F6F1' }}>
          <View className="flex-row items-center justify-between px-5 py-3">
            <Text className="text-xl font-semibold text-[#193930]">
              {review ? (file?.invoice ? 'Revisar fatura' : 'Revisar extrato') : 'Importar CSV'}
            </Text>
            <Button disabled={busy} label="Fechar" press={close} />
          </View>
          <ScrollView
            ref={scroll}
            contentContainerStyle={{ padding: 20, gap: 12 }}
            pointerEvents={busy ? 'none' : 'auto'}
          >
            {!review && (
              <>
                <Text>
                  Escolha um extrato ou uma fatura em CSV com cabeçalho, até 2 MB e 5.000 registros. A leitura
                  é local.
                </Text>
                <Button
                  active
                  label={file ? 'Trocar arquivo' : 'Escolher CSV'}
                  press={() =>
                    run(async () => {
                      const next = await choose();
                      if (next) {
                        setCardId(next.invoice ? (matchCard(next, cards)?.id ?? '') : '');
                        setIncludeAll(false);
                        setFile(next);
                        setField(undefined);
                      }
                    })
                  }
                />
                {!!error && (
                  <Text accessibilityRole="alert" className="rounded-lg bg-[#FDECE7] p-3 text-[#983229]">
                    {error}
                  </Text>
                )}
                {file && (
                  <>
                    <Text className="text-lg font-semibold">
                      {file.bank} · {file.rows.length} registros
                    </Text>
                    <Text className="font-semibold">Tipo de arquivo</Text>
                    <View className="flex-row flex-wrap gap-2">
                      {[false, true].map((invoice) => (
                        <Button
                          key={String(invoice)}
                          active={file.invoice === invoice}
                          label={invoice ? 'Fatura de cartão' : 'Extrato de conta'}
                          press={() => {
                            if (file.invoice === invoice) return;
                            setFile({ ...file, invoice });
                            setField(undefined);
                            setCardId(invoice ? (matchCard(file, cards)?.id ?? '') : '');
                            setIncludeAll(false);
                            setError('');
                          }}
                        />
                      ))}
                    </View>
                    <Text>
                      {file.invoice
                        ? 'Valores positivos são compras no crédito. O saldo só muda ao pagar a fatura.'
                        : 'Confira as colunas e a primeira linha. Sem tipo reconhecido, valores positivos entram como receitas e negativos como despesas.'}
                    </Text>
                    {file.invoice && (
                      <>
                        <Text className="font-semibold">
                          Finais no CSV · {ends.join(', ') || 'não informado'}
                        </Text>
                        <Text>Escolha o cartão que receberá as compras.</Text>
                        {!cards.length && <Text>Cadastre o cartão em Cartões antes de importar.</Text>}
                        {cards.map((c) => (
                          <Button
                            key={c.id}
                            active={c.id === cardId}
                            label={c.name + ' •• ' + c.lastFour}
                            press={() => setCardId(c.id)}
                          />
                        ))}
                        {card && ends.length > 0 && !ends.includes(card.lastFour) && (
                          <Text>
                            O final do cartão escolhido difere do arquivo. Confira antes de confirmar.
                          </Text>
                        )}
                        {card && ends.length > 1 && (
                          <>
                            <Button
                              label={'Somente final ' + card.lastFour}
                              active={!includeAll}
                              press={() => setIncludeAll(false)}
                            />
                            <Button
                              label="Incluir todos os finais do CSV"
                              active={includeAll}
                              press={() => setIncludeAll(true)}
                            />
                            <Text>
                              {includeAll
                                ? 'As compras de cartões virtuais, antigos e sem final informado vão para a mesma fatura.'
                                : 'Para reunir as compras de cartões virtuais ou cancelados, inclua todos os finais.'}
                            </Text>
                          </>
                        )}
                      </>
                    )}
                    {(Object.keys(fields) as (keyof Mapping)[]).map((k) => {
                      if (file.invoice && k === 'direction') return null;
                      const i = file.mapping[k];
                      const pick = (n: number) => {
                        setFile({ ...file, mapping: { ...file.mapping, [k]: n } });
                        setField(undefined);
                        setError('');
                      };
                      return (
                        <View key={k} className="gap-2 rounded-xl bg-white p-3">
                          <Text>
                            {fields[k]}
                            {k === 'direction' ? ' (opcional)' : ''}
                          </Text>
                          <Button
                            label={
                              (file.headers[i] ?? (k === 'direction' ? 'Automático' : 'Selecionar')) + ' ▾'
                            }
                            press={() => setField(field === k ? undefined : k)}
                          />
                          {i >= 0 && <Text numberOfLines={2}>{file.rows[0][i]}</Text>}
                          {field === k && (
                            <>
                              {k === 'direction' && <Button label="Automático" press={() => pick(-1)} />}
                              {file.headers.map((h, n) => (
                                <Button
                                  key={n}
                                  label={
                                    (h || 'Coluna ' + (n + 1)) + ' · ' + (file.rows[0][n] ?? '').slice(0, 45)
                                  }
                                  press={() => pick(n)}
                                />
                              ))}
                            </>
                          )}
                        </View>
                      );
                    })}
                  </>
                )}
              </>
            )}
            {review && (
              <>
                <Button
                  label="Voltar às colunas e descartar ajustes"
                  press={() => {
                    setReview(undefined);
                    setError('');
                    move(0);
                  }}
                />
                <Text>
                  {review.candidates.length} lançamentos · {review.balances} saldos ignorados ·{' '}
                  {review.invalid.length} inválidos
                  {review.invalid.length ? ' (registros ' + review.invalid.slice(0, 12).join(', ') + ')' : ''}
                </Text>
                <Text>
                  {file?.invoice
                    ? 'Confira o mês de fechamento sugerido. Trocar o mês reinicia a seleção. Apenas a parcela listada entra nesta fatura. Pagamentos e créditos ficam de fora.'
                    : 'Itens com aviso começam desmarcados. Importar um pagamento como despesa não quita a fatura no app.'}
                </Text>
                {review.closing && card && (
                  <>
                    <Text className="font-semibold">
                      {card.name} •• {card.lastFour}
                    </Text>
                    <View className="flex-row items-center justify-between">
                      <Button
                        label="‹ Mês"
                        press={() => reviewFile(monthly(review.closing!, -1, 1).slice(0, 7))}
                      />
                      <Text>Fecha {review.closing.split('-').reverse().join('/')}</Text>
                      <Button
                        label="Mês ›"
                        press={() => reviewFile(monthly(review.closing!, 1, 1).slice(0, 7))}
                      />
                    </View>
                    <Text>Vence {review.due?.split('-').reverse().join('/')}</Text>
                  </>
                )}
                {!file?.invoice && ref && (
                  <Text>
                    Movimentos anteriores a {ref.date.split('-').reverse().join('/')} entram só no histórico.
                    Para esse dia, confira quais já estavam no saldo inicial.
                  </Text>
                )}
                {review.candidates.slice(page * 10, page * 10 + 10).map((c) => {
                  const t = c.item;
                  if (c.blocked)
                    return (
                      <View key={c.line} className="gap-2 rounded-xl bg-white p-4">
                        <Text>
                          {t.date.split('-').reverse().join('/')} · {c.warning}
                        </Text>
                        <Text className="text-lg font-semibold">{t.description}</Text>
                        <Text>{formatCurrency(t.amount)}</Text>
                      </View>
                    );
                  const change = (patch: Partial<typeof t>, selected = c.selected) =>
                    setReview({
                      ...review,
                      candidates: review.candidates.map((row) =>
                        row === c ? { ...c, selected, item: { ...t, ...patch } } : row,
                      ),
                    });
                  return (
                    <View key={c.line} className="gap-2 rounded-xl bg-white p-4">
                      <Text>
                        {t.date.split('-').reverse().join('/')} · Registro {c.line}
                        {file?.invoice && (c.sourceLastFour ? ' · Final ' + c.sourceLastFour : ' · Sem final')}
                      </Text>
                      <Text className="text-lg font-semibold">{t.description}</Text>
                      {c.warning && <Text style={{ color: '#904300' }}>{c.warning}</Text>}
                      <Button
                        active={c.selected}
                        label={
                          (c.selected ? '✓ Selecionado' : 'Incluir') +
                          ' · ' +
                          (t.type === 'expense' ? '−' : '+') +
                          formatCurrency(t.amount)
                        }
                        press={() => change({}, !c.selected)}
                      />
                      <View className="flex-row flex-wrap gap-2">
                        {!file?.invoice && (
                          <Button
                            label={t.type === 'expense' ? 'Despesa ↻' : 'Receita ↻'}
                            press={() =>
                              change(
                                t.type === 'expense'
                                  ? { type: 'income', paymentMethod: undefined }
                                  : { type: 'expense', paymentMethod: 'Débito' },
                              )
                            }
                          />
                        )}
                        {!file?.invoice && t.type === 'expense' && (
                          <Button
                            label={t.paymentMethod + ' ↻'}
                            press={() =>
                              change({
                                paymentMethod:
                                  t.paymentMethod === 'Pix'
                                    ? 'Débito'
                                    : t.paymentMethod === 'Débito'
                                      ? 'Dinheiro'
                                      : 'Pix',
                              })
                            }
                          />
                        )}
                        <Button
                          label={t.category + ' ↻'}
                          press={() =>
                            change({
                              category:
                                CATEGORIES[
                                  (CATEGORIES.findIndex((x) => x.name === t.category) + 1) % CATEGORIES.length
                                ].name,
                            })
                          }
                        />
                      </View>
                      {!file?.invoice && ref?.date === t.date && (
                        <Button
                          active={t.included}
                          label={t.included ? '✓ Já estava no saldo inicial' : 'Atualiza o saldo'}
                          press={() => change({ included: !t.included })}
                        />
                      )}
                    </View>
                  );
                })}
                {review.candidates.length > 10 && (
                  <View className="flex-row items-center justify-between">
                    <Button label="Anterior" disabled={!page} press={() => move(page - 1)} />
                    <Text>
                      {page + 1} / {Math.ceil(review.candidates.length / 10)}
                    </Text>
                    <Button
                      label="Próxima"
                      disabled={(page + 1) * 10 >= review.candidates.length}
                      press={() => move(page + 1)}
                    />
                  </View>
                )}
              </>
            )}
          </ScrollView>
          <View className="gap-2 px-5 py-3">
            {review && !!error && (
              <Text accessibilityRole="alert" style={{ color: '#983229' }}>
                {error}
              </Text>
            )}
            {busy ? (
              <Text>Processando…</Text>
            ) : review ? (
              <>
                <Text>
                  {review.due &&
                    card &&
                    card.name +
                      ' •• ' +
                      card.lastFour +
                      ' · Vence ' +
                      review.due.split('-').reverse().join('/') +
                      '\n'}
                  {file?.invoice
                    ? 'Compras selecionadas · ' + total('expense')
                    : 'Receitas ' + total('income') + ' · Despesas ' + total('expense')}
                </Text>
                {checkIncome && (
                  <>
                    <Text>Todos os itens selecionados são receitas. É uma fatura de cartão?</Text>
                    <Button label="Trocar tipo de arquivo" press={() => { setReview(undefined); move(0); }} />
                  </>
                )}
                <Button
                  active
                  disabled={!selected.length || review.paid || exceeds}
                  label={
                    checkIncome ? 'São todas receitas' : review.paid
                      ? 'Fatura já paga'
                      : exceeds
                        ? 'Limite insuficiente'
                        : 'Confirmar importação (' + selected.length + ')'
                  }
                  press={checkIncome ? () => setConfirmedIncome(true) : submit}
                />
              </>
            ) : (
              file && (
                <Button
                  active
                  disabled={file.invoice && (!card || (ends.length > 1 && !includeAll && !ends.includes(card.lastFour)))}
                  label="Revisar lançamentos"
                  press={() =>
                    run(async () => {
                      reviewFile();
                    })
                  }
                />
              )
            )}
          </View>
        </SafeAreaView>
      </Modal>
    </View>
  );
}
