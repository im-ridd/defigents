'use client';

import { useRouter } from 'next/navigation';
import { useState, type JSX, type SubmitEvent } from 'react';
import { Alert, Button, Card, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage, requestPasskey } from '@/lib/passkeys.ts';

export default function LoginPage(): JSX.Element {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');

  const run = (action: () => Promise<unknown>): void => {
    setBusy(true);
    setError(null);
    action()
      .then(() => {
        router.replace('/');
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
        setBusy(false);
      });
  };

  const signIn = (): void => {
    run(async () => {
      const start = await api.loginOptions();
      await api.loginVerify(start.flowId, await requestPasskey(start.options));
    });
  };

  const submitRecoveryCode = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    run(() => api.recoveryLogin(code));
  };

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm space-y-6">
        <h1 className="text-center text-2xl font-semibold tracking-tight">
          DeFi<span className="text-emerald-400">Gents</span>
        </h1>
        <Card>
          <div className="space-y-4">
            {error ? <Alert tone="error">{error}</Alert> : null}
            {recovery ? (
              <form onSubmit={submitRecoveryCode} className="space-y-4">
                <Field
                  label="Codice di recupero"
                  value={code}
                  onChange={(event) => {
                    setCode(event.target.value);
                  }}
                  placeholder="XXXX-XXXX-XXXX-XXXX"
                  autoComplete="off"
                  spellCheck={false}
                  required
                />
                <Button type="submit" busy={busy} className="w-full">
                  Accedi con il codice
                </Button>
                <Button
                  variant="ghost"
                  className="w-full"
                  onClick={() => {
                    setRecovery(false);
                  }}
                >
                  Torna alla passkey
                </Button>
              </form>
            ) : (
              <>
                <Button busy={busy} className="w-full py-3" onClick={signIn}>
                  Accedi con passkey
                </Button>
                <p className="text-center text-xs text-zinc-500">
                  Impronta, volto, PIN del dispositivo o telefono (QR code).
                </p>
                <Button
                  variant="ghost"
                  className="w-full"
                  onClick={() => {
                    setRecovery(true);
                  }}
                >
                  Hai perso la passkey? Usa un codice di recupero
                </Button>
              </>
            )}
          </div>
        </Card>
      </div>
    </main>
  );
}
