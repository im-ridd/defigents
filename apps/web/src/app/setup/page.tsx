'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore, type JSX, type SubmitEvent } from 'react';
import { FrontDoor } from '@/components/front-door.tsx';
import { RecoveryCodesPanel } from '@/components/recovery-codes.tsx';
import { Alert, Button, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { createPasskey, errorMessage } from '@/lib/passkeys.ts';
import { useApiData } from '@/lib/use-api-data.ts';

/** Without a link: whether an account can be made is up to the operator. */
function NoLink({ open, error }: Readonly<{ open: boolean | undefined; error: unknown }>): JSX.Element {
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (open === undefined) return <p className="text-sm text-mute">Loading…</p>;
  return <Alert tone="info">Sign-up is closed right now: ask for an invite link.</Alert>;
}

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
  const signup = useApiData(api.signupStatus);
  const [displayName, setDisplayName] = useState('');
  const [workspaceName, setWorkspaceName] = useState('Personal');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);

  const create = async (): Promise<void> => {
    const start = await api.setupOptions({ ...(token !== '' && { token }), displayName, workspaceName });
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

  if (codes) {
    return (
      <FrontDoor title="Recovery codes" description="You only need them if you lose access to all your passkeys.">
        <RecoveryCodesPanel
          codes={codes}
          onDone={() => {
            router.replace('/');
          }}
        />
      </FrontDoor>
    );
  }
  return (
    <FrontDoor
      title="Create your sign-in"
      description="No passwords: you will use a passkey protected by your fingerprint, face or device PIN."
    >
      {token === '' && signup.data?.open !== true ? (
        <NoLink open={signup.data?.open} error={signup.error} />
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
      <p className="mt-4 text-center text-sm text-sub">
        Already have an account?{' '}
        <Link href="/login" className="font-medium text-accent hover:text-ink">
          Sign in
        </Link>
      </p>
    </FrontDoor>
  );
}
