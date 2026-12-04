import { useEffect, useMemo, useState } from 'react';
import { todayStr } from '../../lib/hisab/dates';
import { dueItems } from '../../lib/hisab/recurring';
import { useHisab } from '../../lib/hisab/store';
import type { DateStr } from '../../lib/hisab/types';

/** Today's date, updated when the day changes or the tab comes back into view. */
export function useToday(): DateStr {
  const [today, setToday] = useState(todayStr);
  useEffect(() => {
    const check = () => setToday(todayStr());
    const timer = setInterval(check, 60_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  return today;
}

/** How many Due items there are (0 while Hisab isn't open). */
export function useDueCount(userId: string, enabled: boolean): number {
  const { book, status } = useHisab();
  const today = useToday();
  return useMemo(
    () => (enabled && status === 'ready' ? dueItems(book, userId, today).length : 0),
    [enabled, status, book, userId, today],
  );
}

const LAST_ACCOUNT_KEY = 'hisab-last-account';

export function lastAccountId(): string | null {
  try {
    return localStorage.getItem(LAST_ACCOUNT_KEY);
  } catch {
    return null;
  }
}

export function rememberAccount(id: string) {
  try {
    localStorage.setItem(LAST_ACCOUNT_KEY, id);
  } catch {
    // Private mode: the form just starts on the first account next time.
  }
}
