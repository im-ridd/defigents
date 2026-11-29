/** Reads a required variable; the error names the variable, never its value. */
export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`variabile d'ambiente mancante: ${name} (vedi .env.example)`);
  return value;
}

export function runCli(main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    // Driver errors can echo the connection string: print only the message class and text.
    const message =
      error instanceof Error ? error.message.replace(/postgres(ql)?:\/\/\S+/g, 'postgres://***') : 'errore';
    console.error(`Errore: ${message}`);
    process.exitCode = 1;
  });
}
