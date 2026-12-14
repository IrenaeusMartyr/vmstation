// SSeconomy's bank_accounts by account number: kept apart from economy.ts so mobs can look their cards' accounts up
// without importing the economy (which imports them)
import type { Account } from "./economy";

/** SSeconomy.bank_accounts: the crew's accounts, which get paydays (not the department or remote ones) */
export const accounts = new Map<number, Account>();
/** Every account a card can be linked to, by number: the crew's, the departments' and the remote ones */
export const accountsById = new Map<number, Account>();

export function getAccount(id: number | null | undefined): Account | null {
  return id ? (accountsById.get(id) ?? null) : null;
}
