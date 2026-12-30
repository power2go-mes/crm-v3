'use client';

import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from './auth-provider';
import { createClient } from '@/lib/supabase/client';
import { loadCurrencyCatalog } from '@/lib/settings/currencies';

const CurrencyContext = createContext('XXX');

// XXX is the ISO code for an unspecified currency, never an assumed USD/INR.
export function CurrencyProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const cache = useQueryClient();
  const query = useQuery({
    queryKey: ['crm', user?.id, 'company-currency'],
    enabled: !!user,
    queryFn: async () => {
      const catalog = await loadCurrencyCatalog(createClient());
      const currency = catalog.rows.find(row => row.is_default)?.currency ?? catalog.company_currency;
      return currency && /^[A-Z]{3}$/.test(currency) ? currency : 'XXX';
    },
    staleTime: 0,
    refetchInterval: 30_000,
  });

  useEffect(() => {
    if (!user) return;
    const client = createClient();
    const channel = client.channel(`company-currency-${user.id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'company_settings', filter: 'id=eq.1' }, () => {
        void cache.invalidateQueries();
      }).subscribe();
    return () => { void client.removeChannel(channel); };
  }, [user?.id, cache]);

  return <CurrencyContext.Provider value={query.data ?? 'XXX'}>{children}</CurrencyContext.Provider>;
}

export function useCompanyCurrency() {
  return useContext(CurrencyContext);
}
