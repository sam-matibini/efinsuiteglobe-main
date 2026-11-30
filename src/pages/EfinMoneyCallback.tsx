import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { efinMoneyApi } from '@/lib/efinmoney';

const SETTINGS_URL = '/settings?tab=payments';

/** Return target of the eFinMoney connect flow (/settings/efinmoney/callback). */
export default function EfinMoneyCallback() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('Finishing eFinMoney connection…');
  const [error, setError] = useState<string | null>(null);
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;

    const params = new URLSearchParams(window.location.search);
    const state = params.get('state');
    const sessionId = params.get('session_id');
    const code = params.get('code');
    const err = params.get('error');

    (async () => {
      try {
        if (err) {
          if (state) await efinMoneyApi.cancel(state).catch(() => undefined);
          setTitle('Connection cancelled');
          setError(err === 'access_denied' ? 'You cancelled the eFinMoney connection.' : `eFinMoney returned: ${err}`);
          return;
        }
        if (!state || !sessionId || !code) {
          setTitle('Connection failed');
          setError('Missing parameters from eFinMoney.');
          return;
        }
        await efinMoneyApi.complete(state, sessionId, code);
        await queryClient.invalidateQueries({ queryKey: ['efinmoney'] });
        navigate(`${SETTINGS_URL}&efinmoney=connected`, { replace: true });
      } catch (e) {
        setTitle('Connection failed');
        setError((e as Error)?.message || 'Failed to complete the connection.');
      }
    })();
  }, [navigate, queryClient]);

  return (
    <div className="min-h-[60vh] flex items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardContent className="p-6 text-center space-y-3">
          {!error && <Loader2 className="h-8 w-8 animate-spin text-muted-foreground mx-auto" />}
          <p className="text-lg font-semibold text-foreground">{title}</p>
          {error && <p className="text-sm text-muted-foreground">{error}</p>}
          {error && (
            <Button onClick={() => navigate(SETTINGS_URL, { replace: true })}>Back to payment settings</Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
