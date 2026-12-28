import type { Queryable } from '../db.js';
import { nextSequence } from '../db.js';
import { newId, today } from './util.js';

export const ACCOUNTS = {
  LOANS: 'Loans & Advances',
  CASH: 'Cash in Hand',
  BANK: 'Bank',
  INTEREST_INCOME: 'Interest Income',
  OTHER_INCOME: 'Other Income',
  OPERATING_EXPENSE: 'Operating Expenses',
} as const;

export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

export interface JournalLineInput {
  accountName: string;
  accountType: AccountType;
  debit?: number;
  credit?: number;
  customerId?: string | null;
  loanId?: string | null;
}

export function cashAccount(method: string): string {
  return method === 'cash' ? ACCOUNTS.CASH : ACCOUNTS.BANK;
}

/** Post a balanced double-entry journal entry. Throws if debits do not equal credits. */
export async function postJournal(
  t: Queryable,
  input: {
    branchId: string;
    entryDate?: string;
    description: string;
    referenceType?: string;
    referenceId?: string | null;
    createdBy?: string | null;
    lines: JournalLineInput[];
  }
): Promise<string> {
  const lines = input.lines.filter((l) => (l.debit || 0) !== 0 || (l.credit || 0) !== 0);
  if (lines.length < 2) throw new Error('A journal entry needs at least two lines');
  const totalDebit = lines.reduce((s, l) => s + (l.debit || 0), 0);
  const totalCredit = lines.reduce((s, l) => s + (l.credit || 0), 0);
  if (Math.abs(totalDebit - totalCredit) > 0.005) {
    throw new Error(`Journal entry is not balanced (debit ${totalDebit}, credit ${totalCredit})`);
  }
  for (const l of lines) {
    if ((l.debit || 0) < 0 || (l.credit || 0) < 0) throw new Error('Journal amounts cannot be negative');
    if ((l.debit || 0) > 0 && (l.credit || 0) > 0) throw new Error('A journal line cannot have both debit and credit');
  }
  const seq = await nextSequence(t, 'journal');
  const entryNo = `JV-${new Date().getFullYear()}-${String(seq).padStart(6, '0')}`;
  const id = newId();
  await t.query(
    `INSERT INTO journal_entries (id, entry_no, entry_date, branch_id, description, reference_type, reference_id, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [id, entryNo, input.entryDate || today(), input.branchId, input.description, input.referenceType || null, input.referenceId || null, input.createdBy || null]
  );
  for (const l of lines) {
    await t.query(
      `INSERT INTO journal_lines (id, entry_id, account_name, account_type, debit, credit, customer_id, loan_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [newId(), id, l.accountName, l.accountType, (l.debit || 0).toFixed(2), (l.credit || 0).toFixed(2), l.customerId || null, l.loanId || null]
    );
  }
  return id;
}
