'use client';

import { useState, type JSX } from 'react';
import { Alert, Button } from './ui.tsx';

/** Shows freshly generated recovery codes once, and asks the user to confirm they saved them. */
export function RecoveryCodesPanel({ codes, onDone }: Readonly<{ codes: string[]; onDone: () => void }>): JSX.Element {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = codes.join('\n');

  const copy = async (): Promise<void> => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
  };

  const download = (): void => {
    const url = URL.createObjectURL(new Blob([`DeFiGents — codici di recupero\n\n${text}\n`], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'defigents-codici-recupero.txt';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <Alert tone="warning">
        Salva questi codici in un posto sicuro (password manager o stampati). Ognuno vale per un solo accesso, se perdi
        tutte le passkey. <strong>Non verranno mostrati di nuovo.</strong>
      </Alert>
      <ol className="grid grid-cols-1 gap-2 font-mono text-sm sm:grid-cols-2">
        {codes.map((code) => (
          <li key={code} className="rounded-md bg-zinc-950 px-3 py-2 text-center tracking-wider text-zinc-100">
            {code}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => void copy()}>
          {copied ? 'Copiati' : 'Copia'}
        </Button>
        <Button variant="secondary" onClick={download}>
          Scarica .txt
        </Button>
      </div>
      <label className="flex items-center gap-2 text-sm text-zinc-300">
        <input
          type="checkbox"
          checked={saved}
          onChange={(event) => {
            setSaved(event.target.checked);
          }}
        />
        Ho salvato i codici in un posto sicuro
      </label>
      <Button disabled={!saved} onClick={onDone}>
        Continua
      </Button>
    </div>
  );
}
