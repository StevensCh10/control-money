import { ArrowLeftRight, CreditCard, House, Plus, Target } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { ActivityScreen } from './src/features/activity/ActivityScreen';
import { CardsScreen } from './src/features/cards/CardsScreen';
import { AddCardModal } from './src/features/cards/AddCardModal';
import { Dashboard } from './src/features/dashboard/Dashboard';
import { GoalsScreen } from './src/features/goals/GoalsScreen';
import { AddTransactionModal } from './src/features/transactions/AddTransactionModal';
import type { Transaction } from './src/finance';
import { useFinance } from './src/hooks/useFinance';
import { Onboarding } from './src/features/setup/Onboarding';

type Tab = 'home' | 'activity' | 'cards' | 'goals';

function BottomNavigation({
  activeTab,
  onTabChange,
  onAdd,
}: {
  activeTab: Tab;
  onTabChange: (tab: Tab) => void;
  onAdd: () => void;
}) {
  const insets = useSafeAreaInsets();
  const tabs: { key: Tab; label: string; icon: typeof Plus }[] = [
    { key: 'home', label: 'Início', icon: House },
    { key: 'activity', label: 'Atividade', icon: ArrowLeftRight },
    { key: 'cards', label: 'Cartões', icon: CreditCard },
    { key: 'goals', label: 'Metas', icon: Target },
  ];
  const renderTab = (tab: (typeof tabs)[number]) => (
    <Pressable
      key={tab.key}
      accessibilityRole="button"
      accessibilityLabel={tab.label}
      accessibilityState={{ selected: activeTab === tab.key }}
      className={`flex-1 items-center justify-center ${activeTab === tab.key ? 'opacity-100' : 'opacity-40'}`}
      style={{ minHeight: 48 }}
      onPress={() => onTabChange(tab.key)}
    >
      <tab.icon size={22} color="#19362F" strokeWidth={activeTab === tab.key ? 2.2 : 1.7} />
      <View
        className="mt-1 h-1 w-5 rounded-full"
        style={{ backgroundColor: activeTab === tab.key ? '#19362F' : 'transparent' }}
      />
    </Pressable>
  );

  return (
    <View
      className="border-t border-[#E7EBE5] bg-white px-2 pt-2"
      style={{ paddingBottom: Math.max(insets.bottom, 8) }}
    >
      <View className="flex-row items-center">
        {tabs.slice(0, 2).map(renderTab)}
        <View className="flex-1 items-center">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Adicionar lançamento"
            className="h-14 w-14 items-center justify-center rounded-full bg-[#A8E6C8]"
            style={{ marginTop: -28 }}
            onPress={onAdd}
          >
            <Plus size={24} color="#19362F" strokeWidth={2.5} />
          </Pressable>
        </View>
        {tabs.slice(2).map(renderTab)}
      </View>
    </View>
  );
}

export default function App() {
  const finance = useFinance();
  const [activeTab, setActiveTab] = useState<Tab>('home');
  const [editing, setEditing] = useState<Transaction>();
  const [editingSeries, setEditingSeries] = useState(false);
  function editTransaction(item: Transaction) {
    setEditing(item);
    if (item.cardId) finance.setSelectedCardId(item.cardId);
    setAddVisible(true);
  }
  const [addVisible, setAddVisible] = useState(false);
  const [addCardVisible, setAddCardVisible] = useState(false);
  const [monthOffset, setMonthOffset] = useState(0);
  const [invoiceMonthOffset, setInvoiceMonthOffset] = useState(0);

  if (!finance.ready || !finance.plan)
    return (
      <View className="flex-1 items-center justify-center bg-[#F4F5F0] px-6">
        {finance.failed ? (
          <>
            <Text>Não foi possível carregar os dados financeiros.</Text>
            <Pressable onPress={finance.retry} className="p-4">
              <Text>Tentar novamente</Text>
            </Pressable>
          </>
        ) : (
          <ActivityIndicator color="#19362F" />
        )}
      </View>
    );

  const content =
    finance.step < 5 ? (
      <Onboarding
        finance={finance}
        plan={finance.plan}
        addCard={() => setAddCardVisible(true)}
        addRecurring={() => setAddVisible(true)}
      />
    ) : activeTab === 'activity' ? (
      <ActivityScreen
        cards={finance.cards}
        onImport={finance.importRows}
        plan={finance.plan}
        goals={finance.goals}
        invest={finance.invest}
        onEdit={editTransaction}
        transactions={finance.transactions}
        monthOffset={monthOffset}
        onMonthChange={setMonthOffset}
      />
    ) : activeTab === 'cards' ? (
      <CardsScreen
        onEditCharge={editTransaction}
        plan={finance.plan}
        onPay={finance.payInvoice}
        onMonthChange={setInvoiceMonthOffset}
        onEditBill={(bill) => {
          setEditingSeries(true);
          editTransaction({
            id: bill.id,
            recurringId: bill.id,
            type: 'expense',
            date: bill.nextDate,
            description: bill.title,
            category: bill.category,
            amount: bill.amount,
            paymentMethod: bill.paymentMethod,
            cardId: bill.cardId,
          });
        }}
        recurringBills={finance.recurringBills}
        cards={finance.cards}
        transactions={finance.transactions}
        monthOffset={invoiceMonthOffset}
        onAddCard={() => setAddCardVisible(true)}
      />
    ) : activeTab === 'goals' ? (
      <GoalsScreen goals={finance.goals} onSave={finance.saveGoal} onRemove={finance.removeGoal} />
    ) : (
      <Dashboard
        onReview={() => {
          setMonthOffset(0);
          finance.setStep(0).catch(() => finance.retry());
        }}
        goals={finance.goals}
        onSaveInitial={finance.saveInitial}
        plan={finance.plan}
        cards={finance.cards}
        onEdit={editTransaction}
        transactions={finance.transactions}
        monthOffset={monthOffset}
        onMonthChange={setMonthOffset}
        onAdd={() => setAddVisible(true)}
        onShowActivity={() => setActiveTab('activity')}
      />
    );

  return (
    <SafeAreaProvider>
      <SafeAreaView className="flex-1 bg-[#F4F5F0]" edges={['top', 'left', 'right']}>
        <StatusBar style="dark" />
        {content}
        {finance.step === 5 && (
          <BottomNavigation
            activeTab={activeTab}
            onTabChange={setActiveTab}
            onAdd={() => setAddVisible(true)}
          />
        )}
        {addVisible && (
          <AddTransactionModal
            reference={finance.plan.reference}
            setupRecurring={finance.step === 3}
            goals={finance.goals}
            invest={finance.invest}
            onCreateGoal={() => {
              setAddVisible(false);
              setActiveTab('goals');
            }}
            invoices={finance.plan.bills}
            charges={
              editingSeries
                ? finance.transactions
                    .flatMap((row) => {
                      if (row.recurringId !== editing?.id || !row.invoiceId) return [];
                      const bill = finance.plan?.bills.find((b) => b.id === row.invoiceId && !b.paid);
                      if (!bill) return [];
                      const card = finance.cards.find((c) => c.id === bill.cardId);
                      return [
                        {
                          id: row.id,
                          card: card?.name ?? 'Cartão',
                          date: row.date,
                          due: bill.due,
                          amount: row.amount,
                        },
                      ];
                    })
                    .sort((a, b) => b.date.localeCompare(a.date))
                : []
            }
            series={editingSeries}
            editing={editing}
            visible
            cards={finance.cards}
            selectedCardId={finance.selectedCardId}
            onClose={() => {
              setAddVisible(false);
              setEditing(undefined);
              setEditingSeries(false);
            }}
            onCardChange={finance.setSelectedCardId}
            onSave={finance.addTransaction}
          />
        )}
        <AddCardModal
          visible={addCardVisible}
          onClose={() => setAddCardVisible(false)}
          onSave={finance.addCard}
        />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
