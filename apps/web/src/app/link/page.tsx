'use client';

import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore, type JSX, type SubmitEvent } from 'react';
import { Alert, Button, Card, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { describeDevice } from '@/lib/format.ts';
import { createPasskey, errorMessage } from '@/lib/passkeys.ts';

/** The one-time token travels in the URL fragment (#token=…), which browsers never send to servers. */
function subscribeToHash(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => {
    window.removeEventListener('hashchange', onChange);
  };
}

const readToken = (): string => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';
const readNoToken = (): string => '';
const subscribeNever = (): (() => void) => () => undefined;
const readDeviceName = (): string => describeDevice(navigator.userAgent);
const readNoDeviceName = (): string => 'This device';

/** Opened on a new device (usually by scanning the QR code shown on a signed-in one). */
export default function LinkDevicePage(): JSX.Element {
  const router = useRouter();
  const token = useSyncExternalStore(subscribeToHash, readToken, readNoToken);
  const guessedName = useSyncExternalStore(subscribeNever, readDeviceName, readNoDeviceName);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const link = async (): Promise<void> => {
    const start = await api.deviceLinkOptions(token);
    await api.deviceLinkVerify(start.flowId, name.trim() || guessedName, await createPasskey(start.options));
    // The link is used up: drop it from the address bar and the history.
    window.history.replaceState(null, '', '/link');
    router.replace('/');
  };

  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    link()
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-lg space-y-6">
        <h1 className="text-center text-2xl font-semibold tracking-tight">Add this device</h1>
        <Card
          title="Sign in with your fingerprint"
          description="This device gets its own passkey, protected by your fingerprint, face or screen lock PIN. Next time you just use that."
        >
          {token === '' ? (
            <Alert tone="error">
              Link missing. On a device where you are signed in, open Security and choose “Add a device”.
            </Alert>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              {error ? <Alert tone="error">{error}</Alert> : null}
              <Field
                label="Device name"
                placeholder={guessedName}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                }}
                maxLength={80}
                hint="Shown in your list of passkeys. Leave empty to use the suggestion."
              />
              <Button type="submit" busy={busy} className="w-full py-3">
                Continue
              </Button>
            </form>
          )}
        </Card>
      </div>
    </main>
  );
}
