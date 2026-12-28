import { addFrequency, round2 } from './util.js';

export type Frequency = 'daily' | 'weekly' | 'monthly';
export type InterestMethod = 'reducing' | 'flat';

export interface ScheduleRow {
  installment_no: number;
  due_date: string;
  principal_due: number;
  interest_due: number;
  total_due: number;
}

export interface LoanCalculation {
  periodsPerYear: number;
  periodRate: number;
  installment: number;
  totalInterest: number;
  totalPayable: number;
  schedule: ScheduleRow[];
}

export const periodsPerYear = (f: Frequency): number => (f === 'daily' ? 365 : f === 'weekly' ? 52 : 12);

/**
 * Transparent interest calculation.
 * - reducing: interest is charged on the outstanding principal at the periodic rate.
 *   Instalment = P * r * (1+r)^n / ((1+r)^n - 1). Zero rate divides principal equally.
 * - flat: interest is charged on the original principal for the loan term.
 *   Term in years = instalments / periods per year.
 * The final instalment is adjusted so the sums match exactly to the paisa.
 */
export function calculateLoan(
  principalInput: number,
  annualRateInput: number,
  tenureCount: number,
  frequency: Frequency,
  firstDueDate: string,
  method: InterestMethod
): LoanCalculation {
  const principal = round2(principalInput);
  const annualRate = Number(annualRateInput);
  const n = Math.trunc(tenureCount);
  const ppy = periodsPerYear(frequency);
  const r = annualRate / 100 / ppy;

  if (!(principal > 0)) throw new Error('Principal must be greater than zero');
  if (!(annualRate >= 0)) throw new Error('Interest rate cannot be negative');
  if (!Number.isInteger(n) || n < 1 || n > 3600) throw new Error('Instalment count is not valid');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(firstDueDate)) throw new Error('First due date is not valid');

  const schedule: ScheduleRow[] = [];
  let totalInterest = 0;

  if (method === 'reducing') {
    let emi: number;
    if (r === 0) {
      emi = principal / n;
    } else {
      const factor = Math.pow(1 + r, n);
      emi = (principal * r * factor) / (factor - 1);
    }
    let balance = principal;
    for (let i = 1; i <= n; i++) {
      const interest = round2(balance * r);
      let principalPart: number;
      let total: number;
      if (i === n) {
        principalPart = round2(balance);
        total = round2(principalPart + interest);
      } else {
        total = round2(emi);
        principalPart = round2(total - interest);
        if (principalPart > balance) principalPart = round2(balance);
        total = round2(principalPart + interest);
      }
      balance = round2(balance - principalPart);
      totalInterest = round2(totalInterest + interest);
      schedule.push({
        installment_no: i,
        due_date: addFrequency(firstDueDate, frequency, i - 1),
        principal_due: principalPart,
        interest_due: interest,
        total_due: total,
      });
    }
  } else {
    const termYears = n / ppy;
    totalInterest = round2(principal * (annualRate / 100) * termYears);
    const baseInterest = Math.floor((totalInterest / n) * 100) / 100;
    const basePrincipal = Math.floor((principal / n) * 100) / 100;
    let principalAllocated = 0;
    let interestAllocated = 0;
    for (let i = 1; i <= n; i++) {
      let principalPart: number;
      let interestPart: number;
      if (i === n) {
        principalPart = round2(principal - principalAllocated);
        interestPart = round2(totalInterest - interestAllocated);
      } else {
        principalPart = basePrincipal;
        interestPart = baseInterest;
      }
      principalAllocated = round2(principalAllocated + principalPart);
      interestAllocated = round2(interestAllocated + interestPart);
      schedule.push({
        installment_no: i,
        due_date: addFrequency(firstDueDate, frequency, i - 1),
        principal_due: principalPart,
        interest_due: interestPart,
        total_due: round2(principalPart + interestPart),
      });
    }
  }

  const totalPayable = round2(principal + totalInterest);
  return {
    periodsPerYear: ppy,
    periodRate: r,
    installment: schedule[0]?.total_due ?? 0,
    totalInterest,
    totalPayable,
    schedule,
  };
}
