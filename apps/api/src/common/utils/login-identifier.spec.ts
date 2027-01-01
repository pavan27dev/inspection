import { normalizePhone, parseLoginIdentifier } from './login-identifier.js';

describe('parseLoginIdentifier', () => {
  it('lower-cases email addresses', () => {
    expect(parseLoginIdentifier('  Asha.Rao@Example.COM ', '+91')).toEqual({
      kind: 'email',
      value: 'asha.rao@example.com',
    });
  });

  it.each([
    ['9876543210', '+919876543210'],
    ['98765 43210', '+919876543210'],
    ['09876543210', '+919876543210'],
    ['+91 98765-43210', '+919876543210'],
    ['00919876543210', '+919876543210'],
    ['+1 (704) 555-0100', '+17045550100'],
  ])('normalises %s', (input, expected) => {
    expect(parseLoginIdentifier(input, '+91')).toEqual({ kind: 'phone', value: expected });
  });

  it.each(['12345', 'not a phone', '98765abc10', ''])('rejects %j', (input) => {
    expect(parseLoginIdentifier(input, '+91')).toEqual({ kind: 'invalid' });
  });
});

describe('normalizePhone', () => {
  it('uses the configured country code for 10-digit numbers', () => {
    expect(normalizePhone('7045550100', '+1')).toBe('+17045550100');
  });
});
