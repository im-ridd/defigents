/** Hides connection strings (they may embed passwords) from messages printed to the console. */
export function redactUrls(message: string): string {
  return message.replaceAll(/(?:postgres(?:ql)?|rediss?):\/\/\S+/g, '***');
}
