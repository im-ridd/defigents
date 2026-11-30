'use client';

import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore, type JSX, type SubmitEvent } from 'react';
import { RecoveryCodesPanel } from '@/components/recovery-codes.tsx';
import { Alert, Button, Card, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { createPasskey, errorMessage } from '@/lib/passkeys.ts';

/** The one-time token travels in the URL fragment (#token=…), which browsers never send to servers. */
function subscribeToHash(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => {
    window.removeEventListener('hashchange', onChange);
  };
}

function readToken(): string {
  return new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';
}

function readNoToken(): string {
  return '';
}

export default function SetupPage(): JSX.Element {
  const router = useRouter();
  const token = useSyncExternalStore(subscribeToHash, readToken, readNoToken);
  const [displayName, setDisplayName] = useState('');
  const [workspaceName, setWorkspaceName] = useState('Personal');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);

  const create = async (): Promise<void> => {
    const start = await api.setupOptions({ token, displayName, workspaceName });
    setCodes(await api.setupVerify(start.flowId, await createPasskey(start.options)));
    // The link is used up: drop it from the address bar and the history.
    window.history.replaceState(null, '', '/setup');
  };

  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    create()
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
        <h1 className="text-center text-2xl font-semibold tracking-tight">Welcome to DeFiGents</h1>
        {codes ? (
          <Card title="Recovery codes" description="You only need them if you lose access to all your passkeys.">
            <RecoveryCodesPanel
              codes={codes}
              onDone={() => {
                router.replace('/');
              }}
            />
          </Card>
        ) : (
          <Card
            title="Create your sign-in"
            description="No passwords: you will use a passkey protected by your fingerprint, face or device PIN."
          >
            {token === '' ? (
              <Alert tone="error">
                Activation link missing. Create one from the terminal with <code>pnpm setup-link</code>.
              </Alert>
            ) : (
              <form onSubmit={submit} className="space-y-4">
                {error ? <Alert tone="error">{error}</Alert> : null}
                <Field
                  label="Your name"
                  value={displayName}
                  onChange={(event) => {
                    setDisplayName(event.target.value);
                  }}
                  maxLength={80}
                  required
                  hint="Shown in your device's passkey list."
                />
                <Field
                  label="Workspace name"
                  value={workspaceName}
                  onChange={(event) => {
                    setWorkspaceName(event.target.value);
                  }}
                  maxLength={80}
                  required
                />
                <Button type="submit" busy={busy} className="w-full py-3">
                  Create passkey
                </Button>
              </form>
            )}
          </Card>
        )}
      </div>
    </main>
  );
}
