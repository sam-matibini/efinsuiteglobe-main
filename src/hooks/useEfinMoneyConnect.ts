import { useState } from 'react';
import { toast } from 'sonner';
import { efinMoneyApi } from '@/lib/efinmoney';
import { useCurrentOrganization } from './useOrganization';

/**
 * Starts the eFinMoney hosted connect flow for the current organization.
 *
 * Only owners/admins can start a link (the edge function enforces it), so a
 * refusal just surfaces as a toast instead of a broken redirect.
 */
export function useEfinMoneyConnect() {
  const { organization } = useCurrentOrganization();
  const [isConnecting, setIsConnecting] = useState(false);

  const connect = async () => {
    if (!organization?.id) return;
    setIsConnecting(true);
    try {
      const res = await efinMoneyApi.start(organization.id);
      if (!res?.link_url) throw new Error('No eFinMoney connect link returned');
      // eFinMoney-hosted consent screen; returns to /settings/efinmoney/callback.
      window.location.href = res.link_url;
    } catch (e) {
      toast.error((e as Error)?.message || 'Could not start the eFinMoney connection');
      setIsConnecting(false);
    }
  };

  return { connect, isConnecting };
}
