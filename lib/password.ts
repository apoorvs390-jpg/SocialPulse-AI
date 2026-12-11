// Mirrors the Supabase dashboard password policy (set minimum length to 8 there). 72 = bcrypt limit.
export function checkPassword(p: string, current?: string): string | null {
  if (p.length < 8) return 'Use at least 8 characters.';
  if (p.length > 72) return 'Use at most 72 characters.';
  if (!/[A-Za-z]/.test(p) || !/[0-9]/.test(p)) return 'Include at least one letter and one number.';
  if (current && p === current) return 'The new password must differ from the current one.';
  return null;
}
