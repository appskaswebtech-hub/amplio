/**
 * Settings → Contact support attachments: checked in the dialog and again on the server.
 * 20 MB in total keeps the email under the usual 25 MB SMTP limit once encoded.
 */
export const SUPPORT_LIMITS = {
  files: 10,
  fileBytes: 10 * 1024 * 1024,
  totalBytes: 20 * 1024 * 1024,
} as const;

/** 1536 → "1.5 KB", 3 145 728 → "3.0 MB". */
export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
