'use client';

import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from './auth-provider';
import { createClient } from '@/lib/supabase/client';

const CurrencyContext = createContext('XXX');

// XXX is the ISO code for an unspecified currency, never an assumed USD/INR.
export function CurrencyProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const cache = useQueryClient();
  const query = useQuery({
    queryKey: ['crm', user?.id, 'company-currency'],
    enabled: !!user,
    queryFn: async () => {
      const client = createClient();
      const { data: defaultCurrency, error } = await (client as any)
        .from('crm_currencies')
        .select('currency')
        .eq('is_default', true)
        .eq('is_active', true)
        .maybeSingle();
      if (error) throw error;
      let currency = defaultCurrency?.currency;
      if (!currency) {
        const { data: settings, error: settingsError } = await client
          .from('company_settings')
          .select('currency')
          .eq('id', 1)
          .single();
        if (settingsError) throw settingsError;
        currency = settings.currency;
      }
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
