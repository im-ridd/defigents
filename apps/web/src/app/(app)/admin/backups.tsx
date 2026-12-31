'use client';

import type { BackupStatus, OperatorBackup, OperatorBackupsResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Alert, Badge, Button, Section, ShowMore } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatAgo, formatDateTime } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import type { ApiData } from '@/lib/use-api-data.ts';

/** Of the nights kept, those shown before asking for the others. */
const NIGHTS_SHOWN = 3;

const STATUS: Readonly<Record<BackupStatus, { label: string; tone: 'good' | 'warn' | 'bad' | 'neutral' }>> = {
  ok: { label: 'Up to date', tone: 'good' },
  stale: { label: 'Late', tone: 'bad' },
  missing: { label: 'None yet', tone: 'warn' },
  off: { label: 'Server only', tone: 'neutral' },
};

const PART_LABEL: Readonly<Record<OperatorBackup['files'][number]['part'], string>> = {
  db: 'Database',
  roles: 'Roles',
};

function size(bytes: number): string {
  const mb = bytes / 1_048_576;
  if (mb < 1) return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(bytes / 1024)} KB`;
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(mb)} MB`;
}

function statusText(status: BackupStatus, hours: number): string | null {
  if (status === 'missing') return 'No backup on the server yet: set up the nightly job (docs/deploy.md, section 3).';
  if (status === 'stale') return `The newest backup is older than ${String(hours)} hours: the nightly job did not run.`;
  if (status === 'off') return 'Backups exist on the server only.';
  return null;
}

function Run({
  run,
  busy,
  onDownload,
}: Readonly<{ run: OperatorBackup; busy: string | null; onDownload: (name: string) => void }>): JSX.Element {
  const db = run.files.find((f) => f.part === 'db');
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5 text-sm">
      <div className="min-w-0">
        <p className="font-medium text-ink">
          {formatDateTime(run.takenAt)} {run.complete ? null : <Badge tone="warn">incomplete</Badge>}
        </p>
        <p className="text-xs text-mute">
          {formatAgo(run.takenAt)}
          {db ? ` · ${size(db.bytes)}` : ''}
        </p>
      </div>
      <div className="flex gap-2">
        {run.files.map((file) => (
          <Button
            key={file.name}
            variant="secondary"
            className="px-3 py-1.5 text-xs"
            busy={busy === file.name}
            disabled={busy !== null}
            onClick={() => {
              onDownload(file.name);
            }}
          >
            {PART_LABEL[file.part]}
          </Button>
        ))}
      </div>
    </li>
  );
}

/**
 * The nightly database backups (ADR 0013, Agents 4-1). They are encrypted on the server to the
 * operator's age key, so a copy can go anywhere (a phone, a cloud folder); only that key opens it.
 */
export function BackupsPanel({ backups }: Readonly<{ backups: ApiData<OperatorBackupsResponse> }>): JSX.Element {
  const { data } = backups;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const download = (name: string): void => {
    setBusy(name);
    setFailure(null);
    withReauth(() => api.backupDownloadUrl(name))
      .then((url) => {
        // The browser saves it: the answer is an attachment, the page stays.
        globalThis.location.assign(url);
      })
      .catch((reason: unknown) => {
        setFailure(errorMessage(reason));
      })
      .finally(() => {
        setBusy(null);
      });
  };
  const nights = data?.backups ?? [];
  const shown = open ? nights : nights.slice(0, NIGHTS_SHOWN);
  const status = data === undefined ? null : STATUS[data.status];
  const note = data === undefined ? null : statusText(data.status, data.staleAfterHours);
  return (
    <Section
      title="Database backups"
      hint="Taken every night and kept 14 days on the server, encrypted with your age key: the server cannot read them. Download one now and then to keep a copy elsewhere; restoring needs the private key."
      actions={status === null ? null : <Badge tone={status.tone}>{status.label}</Badge>}
    >
      <RefreshError requests={[backups]} />
      {note ? <p className="text-sm text-sub">{note}</p> : null}
      {failure ? <Alert tone="error">{failure}</Alert> : null}
      <ul className="divide-y divide-line">
        {shown.map((run) => (
          <Run key={run.takenAt} run={run} busy={busy} onDownload={download} />
        ))}
      </ul>
      <ShowMore
        hidden={nights.length - shown.length}
        open={open}
        onToggle={() => {
          setOpen(!open);
        }}
      />
    </Section>
  );
}
