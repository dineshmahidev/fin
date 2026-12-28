import React, { createContext, useContext, useState } from 'react';

export type Lang = 'en' | 'ta';
const translations: Record<Lang, Record<string, string>> = {
  en: {
    app: 'FinancePro', dashboard: 'Dashboard', customers: 'Customers', loans: 'Loans', collections: 'Collections',
    accounting: 'Accounting', reports: 'Reports', staff: 'Staff', notifications: 'Notifications', audit: 'Audit Log',
    backups: 'Backups', settings: 'Settings', signIn: 'Sign In', signOut: 'Sign Out', search: 'Search',
    save: 'Save', cancel: 'Cancel', delete: 'Delete', edit: 'Edit', create: 'Create', update: 'Update',
    loading: 'Loading...', noData: 'No records found', total: 'Total', amount: 'Amount', status: 'Status',
    date: 'Date', customer: 'Customer', loan: 'Loan', receipt: 'Receipt', method: 'Method', agent: 'Agent',
    branch: 'Branch', actions: 'Actions', view: 'View', download: 'Download', export: 'Export', pdf: 'PDF',
    excel: 'Excel', csv: 'CSV', from: 'From', to: 'To', apply: 'Apply', clear: 'Clear', yes: 'Yes', no: 'No',
    language: 'Language', theme: 'Theme', dark: 'Dark', light: 'Light', profile: 'Profile', changePassword: 'Change password',
    currentPassword: 'Current password', newPassword: 'New password', confirmPassword: 'Confirm password',
    welcome: 'Welcome back', overview: 'Business overview', todayCollection: "Today's collection",
    monthCollection: 'This month', outstanding: 'Outstanding', overdue: 'Overdue', activeLoans: 'Active loans',
    totalCustomers: 'Total customers', totalDisbursed: 'Total disbursed', netProfit: 'Net profit',
    expenses: 'Expenses', income: 'Income', pendingApplications: 'Pending applications',
    upcomingDues: 'Upcoming dues (7 days)', recentPayments: 'Recent payments', loanMix: 'Loan mix',
    collectionTrend: 'Collection vs expenses (6 months)', agentPerformance: 'Agent performance',
    myCollection: 'My collection', notificationsUnread: 'unread notifications',
  },
  ta: {
    app: 'ஃபைனான்ஸ்ப்ரோ', dashboard: 'டாஷ்போர்டு', customers: 'வாடிக்கையாளர்கள்', loans: 'கடன்கள்', collections: 'வசூல்கள்',
    accounting: 'கணக்கியல்', reports: 'அறிக்கைகள்', staff: 'பணியாளர்கள்', notifications: 'அறிவிப்புகள்', audit: 'தணிக்கை பதிவு',
    backups: 'காப்புப்பிரதி', settings: 'அமைப்புகள்', signIn: 'உள்நுழை', signOut: 'வெளியேறு', search: 'தேடு',
    save: 'சேமி', cancel: 'ரத்து', delete: 'நீக்கு', edit: 'தொகு', create: 'உருவாக்கு', update: 'புதுப்பி',
    loading: 'ஏற்றுகிறது...', noData: 'பதிவுகள் இல்லை', total: 'மொத்தம்', amount: 'தொகை', status: 'நிலை',
    date: 'தேதி', customer: 'வாடிக்கையாளர்', loan: 'கடன்', receipt: 'ரசீது', method: 'முறை', agent: 'ஏஜெண்ட்',
    branch: 'கிளை', actions: 'செயல்கள்', view: 'பார்', download: 'பதிவிறக்கு', export: 'ஏற்றுமதி', pdf: 'பி.டி.எஃப்',
    excel: 'எக்ஸெல்', csv: 'சி.எஸ்.வி', from: 'இருந்து', to: 'வரை', apply: 'பயன்படுத்து', clear: 'அழி', yes: 'ஆம்', no: 'இல்லை',
    language: 'மொழி', theme: 'தீம்', dark: 'இருள்', light: 'ஒளி', profile: 'சுயவிவரம்', changePassword: 'கடவுச்சொல் மாற்று',
    currentPassword: 'தற்போதைய கடவுச்சொல்', newPassword: 'புதிய கடவுச்சொல்', confirmPassword: 'கடவுச்சொல் உறுதி',
    welcome: 'மீண்டும் வரவேற்கிறோம்', overview: 'வணிக கண்ணோட்டம்', todayCollection: 'இன்றைய வசூல்',
    monthCollection: 'இந்த மாதம்', outstanding: 'நிலுவை', overdue: 'காலாவதி', activeLoans: 'செயலில் உள்ள கடன்கள்',
    totalCustomers: 'மொத்த வாடிக்கையாளர்கள்', totalDisbursed: 'மொத்த வழங்கியது', netProfit: 'நிகர லாபம்',
    expenses: 'செலவுகள்', income: 'வருமானம்', pendingApplications: 'நிலுவை விண்ணப்பங்கள்',
    upcomingDues: 'வரவிருக்கும் தவணைகள் (7 நாட்கள்)', recentPayments: 'சமீபத்திய வசூல்கள்', loanMix: 'கடன் கலவை',
    collectionTrend: 'வசூல் vs செலவு (6 மாதம்)', agentPerformance: 'ஏஜெண்ட் செயல்திறன்',
    myCollection: 'என் வசூல்', notificationsUnread: 'படிக்காத அறிவிப்புகள்',
  },
};

const I18nContext = createContext<{ lang: Lang; setLang: (l: Lang) => void; t: (k: string) => string } | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem('financepro_lang') as Lang) || 'en');
  const value = {
    lang,
    setLang: (l: Lang) => { localStorage.setItem('financepro_lang', l); setLang(l); },
    t: (k: string) => translations[lang][k] || translations.en[k] || k,
  };
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n outside provider');
  return ctx;
}
