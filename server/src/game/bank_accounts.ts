// SSeconomy's bank_accounts by account number: kept apart from economy.ts so mobs can look their cards' accounts up
// without importing the economy (which imports them)
import type { Account } from "./economy";

/** SSeconomy.bank_accounts */
export const accounts = new Map<number, Account>();

export function getAccount(id: number | null | undefined): Account | null {
  return id ? (accounts.get(id) ?? null) : null;
}
