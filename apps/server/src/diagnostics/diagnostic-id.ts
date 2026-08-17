const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function createDiagnosticId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let suffix = "";
  for (const byte of bytes) suffix += alphabet[byte % alphabet.length];
  return `MC-${suffix}`;
}
