import { loadConfig } from './app-config.js';

const SECRET = 'q7Zr2mXv9LpT4wYb8NcJ6hKd3FgS5aQe1UiO0xMnBvCz';
const production = (overrides: Record<string, string | undefined> = {}) => ({
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://inspection_app:Jm4-long-own-password@db:5432/home_inspection',
  JWT_ACCESS_SECRET: SECRET,
  WEB_ORIGIN: 'https://app.example.com',
  TRUST_PROXY: '1',
  ...overrides,
});

describe('configuration checks before a production start', () => {
  it('accepts a safe configuration and turns on secure cookies and the request log', () => {
    const config = loadConfig(production());
    expect(config.cookieSecure).toBe(true);
    expect(config.swaggerEnabled).toBe(false);
    expect(config.requestLog).toBe(true);
    expect(config.trustProxy).toBe(1);
  });

  it('refuses to start with a placeholder signing key', () => {
    expect(() => loadConfig(production({ JWT_ACCESS_SECRET: 'change-me-change-me-change-me-change-me' }))).toThrow(/JWT_ACCESS_SECRET looks like a placeholder/);
    expect(() => loadConfig(production({ JWT_ACCESS_SECRET: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }))).toThrow(/placeholder/);
  });

  it('refuses plain HTTP, insecure cookies and a missing proxy setting on a public address', () => {
    expect(() => loadConfig(production({ WEB_ORIGIN: 'http://app.example.com' }))).toThrow(/must start with https/);
    expect(() => loadConfig(production({ COOKIE_SECURE: 'false' }))).toThrow(/COOKIE_SECURE=false/);
    expect(() => loadConfig(production({ TRUST_PROXY: '0' }))).toThrow(/TRUST_PROXY=0/);
  });

  it('refuses a well-known database password', () => {
    expect(() => loadConfig(production({ DATABASE_URL: 'postgresql://inspection:inspection@db:5432/home_inspection' }))).toThrow(/well-known database password/);
  });

  it('lists every problem at once, so they can be fixed in one go', () => {
    let message = '';
    try {
      loadConfig(production({ WEB_ORIGIN: 'http://app.example.com', TRUST_PROXY: '0', JWT_ACCESS_SECRET: 'secret-secret-secret-secret-secret-secret' }));
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message.split('\n  - ')).toHaveLength(4);
  });

  it('lets a production build be tried on the same machine over http://localhost', () => {
    const config = loadConfig(production({ WEB_ORIGIN: 'http://localhost:4173', TRUST_PROXY: '0', COOKIE_SECURE: 'false' }));
    expect(config.cookieSecure).toBe(false);
  });

  it('does not apply these checks in development', () => {
    expect(() => loadConfig({ NODE_ENV: 'development', DATABASE_URL: 'postgresql://inspection:inspection@localhost:5432/x', JWT_ACCESS_SECRET: 'secret-secret-secret-secret-secret-secret' })).not.toThrow();
  });
});
