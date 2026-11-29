const dateTime = new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short' });

export function formatDateTime(iso: string | null): string {
  return iso === null ? '—' : dateTime.format(new Date(iso));
}

const BROWSERS: [RegExp, string][] = [
  [/Edg\//, 'Edge'],
  [/OPR\//, 'Opera'],
  [/Firefox\//, 'Firefox'],
  [/Chrome\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];
const SYSTEMS: [RegExp, string][] = [
  [/Windows/, 'Windows'],
  [/Android/, 'Android'],
  [/iPhone|iPad/, 'iOS'],
  [/Mac OS X/, 'macOS'],
  [/Linux/, 'Linux'],
];

/** Short, human description of a User-Agent ("Chrome su Windows"). */
export function describeDevice(userAgent: string | null): string {
  if (!userAgent) return 'Dispositivo sconosciuto';
  const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1] ?? 'Browser';
  const system = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1];
  return system ? `${browser} su ${system}` : browser;
}

const EVENT_LABELS: Readonly<Record<string, string>> = {
  'account.created': 'Account creato',
  'login.passkey': 'Accesso con passkey',
  'login.recovery': 'Accesso con codice di recupero',
  reauth: 'Identità confermata',
  'passkey.added': 'Passkey aggiunta',
  'passkey.removed': 'Passkey rimossa',
  'recovery_codes.regenerated': 'Nuovi codici di recupero',
  'session.revoked': 'Sessione terminata',
  logout: 'Uscita',
  'workspace.created': 'Workspace creato',
};

export function eventLabel(type: string): string {
  return EVENT_LABELS[type] ?? type;
}

export function sessionMethodLabel(method: string): string {
  switch (method) {
    case 'passkey':
      return 'passkey';
    case 'recovery':
      return 'codice di recupero';
    case 'setup':
      return 'primo accesso';
    default:
      return method;
  }
}
