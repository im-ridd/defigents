'use client';

import { useRouter } from 'next/navigation';
import { useState, type JSX, type SubmitEvent } from 'react';
import { FrontDoor } from '@/components/front-door.tsx';
import { Alert, Button, Field } from '@/components/ui.tsx';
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
    <FrontDoor title="Welcome back">
      <div className="space-y-4">
        {error ? <Alert tone="error">{error}</Alert> : null}
        {recovery ? (
          <form onSubmit={submitRecoveryCode} className="space-y-4">
            <Field
              label="Recovery code"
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
              Sign in with the code
            </Button>
            <Button
              variant="ghost"
              className="w-full"
              onClick={() => {
                setRecovery(false);
              }}
            >
              Back to passkey
            </Button>
          </form>
        ) : (
          <>
            <Button busy={busy} className="w-full py-3" onClick={signIn}>
              Sign in with passkey
            </Button>
            <p className="text-center text-xs text-mute">Fingerprint, face, device PIN or your phone (QR code).</p>
            <Button
              variant="ghost"
              className="w-full"
              onClick={() => {
                setRecovery(true);
              }}
            >
              Lost your passkey? Use a recovery code
            </Button>
          </>
        )}
      </div>
    </FrontDoor>
  );
}
