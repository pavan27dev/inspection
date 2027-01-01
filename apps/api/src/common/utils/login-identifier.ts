export type LoginIdentifier =
  | { kind: 'email'; value: string }
  | { kind: 'phone'; value: string }
  | { kind: 'invalid' };

const E164 = /^\+\d{8,15}$/;

/** Normalises a mobile number to E.164. Returns null when it cannot be a phone number. */
export function normalizePhone(raw: string, defaultCountryCode: string): string | null {
  const trimmed = raw.trim();
  if (!/^[+\d][\d\s().-]*$/.test(trimmed)) return null;

  const digits = trimmed.replace(/\D/g, '');
  let candidate: string;
  if (trimmed.startsWith('+')) {
    candidate = `+${digits}`;
  } else if (digits.startsWith('00')) {
    candidate = `+${digits.slice(2)}`;
  } else if (digits.length === 11 && digits.startsWith('0')) {
    candidate = `${defaultCountryCode}${digits.slice(1)}`; // national trunk prefix
  } else if (digits.length === 10) {
    candidate = `${defaultCountryCode}${digits}`;
  } else {
    candidate = `+${digits}`;
  }
  return E164.test(candidate) ? candidate : null;
}

/** Decides whether a login identifier is an email address or a mobile number. */
export function parseLoginIdentifier(raw: string, defaultCountryCode: string): LoginIdentifier {
  const value = raw.trim();
  if (value.includes('@')) {
    return { kind: 'email', value: value.toLowerCase() };
  }
  const phone = normalizePhone(value, defaultCountryCode);
  return phone ? { kind: 'phone', value: phone } : { kind: 'invalid' };
}
