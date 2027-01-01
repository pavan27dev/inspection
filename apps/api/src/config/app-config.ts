import { z } from 'zod';

const booleanString = z.enum(['true', 'false']).transform((value) => value === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DB_POOL_MAX: z.coerce.number().int().positive().max(100).default(10),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  COOKIE_SECURE: booleanString.optional(),
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  APP_TIMEZONE: z.string().default('Asia/Kolkata'),
  DEFAULT_PHONE_COUNTRY_CODE: z
    .string()
    .regex(/^\+\d{1,4}$/, 'Use a country code such as +91')
    .default('+91'),
  BCRYPT_COST: z.coerce.number().int().min(4).max(15).default(12),
  SWAGGER_ENABLED: booleanString.optional(),
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_DIR: z.string().min(1).default('./storage'),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().optional(),
  S3_ENDPOINT: z.string().url().optional(),
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(25).default(8),
  REPORT_BROWSER_PATH: z.string().optional(),
  REPORT_WORKER: z.enum(['on', 'off']).default('on'),
  REPORT_COMPANY_NAME: z.string().trim().min(1).max(80).default('Home Inspection'),
  REPORT_FULL_CHECKLIST: z.enum(['on', 'off']).default('off'),
  REPORT_AUTO_CREATE: z.enum(['on', 'off']).default('on'),
  REPORT_TAGGED_PDF: z.enum(['on', 'off']).default('off'),
  AI_PROVIDER: z.enum(['none', 'anthropic']).default('none'),
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_MODEL: z.string().optional(),
  ANTHROPIC_API_URL: z.string().url().default('https://api.anthropic.com/v1/messages'),
  ANTHROPIC_API_VERSION: z.string().default('2023-06-01'),
  AI_TIMEOUT_SECONDS: z.coerce.number().int().min(5).max(120).default(45),
  AI_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).max(1000).default(10),
  EMAIL_PROVIDER: z.enum(['none', 'smtp']).default('none'),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: booleanString.optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  MAIL_MAX_ATTACHMENT_MB: z.coerce.number().int().min(1).max(40).default(15),
  SMS_PROVIDER: z.enum(['none']).default('none'),
  MESSAGE_WORKER: z.enum(['on', 'off']).default('on'),
  REMINDER_WORKER: z.enum(['on', 'off']).default('on'),
  WEB_PUBLIC_URL: z.string().url().optional(),
  REQUEST_LOG: z.enum(['on', 'off']).optional(),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(60).max(100_000).default(600),
}).refine((env) => env.EMAIL_PROVIDER !== 'smtp' || (env.SMTP_HOST && env.MAIL_FROM), {
  path: ['SMTP_HOST'],
  message: 'SMTP_HOST and MAIL_FROM are required when EMAIL_PROVIDER is smtp',
}).refine((env) => env.STORAGE_DRIVER !== 's3' || (env.S3_BUCKET && env.S3_REGION), {
  path: ['S3_BUCKET'],
  message: 'S3_BUCKET and S3_REGION are required when STORAGE_DRIVER is s3',
}).refine((env) => env.AI_PROVIDER !== 'anthropic' || (env.ANTHROPIC_API_KEY && env.AI_MODEL), {
  path: ['ANTHROPIC_API_KEY'],
  message: 'ANTHROPIC_API_KEY and AI_MODEL are required when AI_PROVIDER is anthropic',
});

export class AppConfig {
  readonly nodeEnv: 'development' | 'test' | 'production';
  readonly port: number;
  readonly databaseUrl: string;
  readonly dbPoolMax: number;
  readonly jwtAccessSecret: string;
  readonly accessTokenTtlSeconds: number;
  readonly refreshTokenTtlDays: number;
  readonly webOrigins: string[];
  readonly cookieSecure: boolean;
  readonly cookieSameSite: 'lax' | 'strict' | 'none';
  readonly timezone: string;
  readonly defaultPhoneCountryCode: string;
  readonly bcryptCost: number;
  readonly swaggerEnabled: boolean;
  readonly trustProxy: number;
  readonly storage:
    | { driver: 'local'; directory: string }
    | { driver: 's3'; bucket: string; region: string; endpoint?: string };
  readonly maxUploadBytes: number;
  readonly reports: { browserPath: string | undefined; worker: boolean; companyName: string; fullChecklist: boolean; taggedPdf: boolean; autoCreate: boolean };
  /** Null while no AI provider is set up: suggestions are then switched off everywhere. */
  readonly ai: { provider: 'anthropic'; apiKey: string; model: string; url: string; version: string; timeoutMs: number } | null;
  /** Null while no email service is set up: nothing is emailed and the screens say so. */
  readonly mail: { host: string; port: number; secure: boolean; user: string | undefined; password: string | undefined; from: string } | null;
  readonly mailMaxAttachmentBytes: number;
  readonly messageWorker: boolean;
  readonly reminderWorker: boolean;
  /** Where people open the app, for links in emails. */
  readonly webPublicUrl: string;
  /** One log line per request: who, what, how long. Never the request's contents. */
  readonly requestLog: boolean;
  /** The most requests one client address may make in a minute. Sign-in has its own, much lower limit. */
  readonly rateLimitPerMinute: number;

  constructor(env: z.infer<typeof envSchema>) {
    this.nodeEnv = env.NODE_ENV;
    this.port = env.PORT;
    this.databaseUrl = env.DATABASE_URL;
    this.dbPoolMax = env.DB_POOL_MAX;
    this.jwtAccessSecret = env.JWT_ACCESS_SECRET;
    this.accessTokenTtlSeconds = env.ACCESS_TOKEN_TTL_SECONDS;
    this.refreshTokenTtlDays = env.REFRESH_TOKEN_TTL_DAYS;
    this.webOrigins = env.WEB_ORIGIN.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
    this.cookieSecure = env.COOKIE_SECURE ?? env.NODE_ENV === 'production';
    this.cookieSameSite = env.COOKIE_SAMESITE;
    this.timezone = env.APP_TIMEZONE;
    this.defaultPhoneCountryCode = env.DEFAULT_PHONE_COUNTRY_CODE;
    this.bcryptCost = env.BCRYPT_COST;
    this.swaggerEnabled = env.SWAGGER_ENABLED ?? env.NODE_ENV !== 'production';
    this.trustProxy = env.TRUST_PROXY;
    this.storage =
      env.STORAGE_DRIVER === 's3'
        ? { driver: 's3', bucket: env.S3_BUCKET as string, region: env.S3_REGION as string, endpoint: env.S3_ENDPOINT }
        : { driver: 'local', directory: env.STORAGE_LOCAL_DIR };
    this.maxUploadBytes = env.MAX_UPLOAD_MB * 1024 * 1024;
    this.reports = {
      browserPath: env.REPORT_BROWSER_PATH || undefined,
      worker: env.REPORT_WORKER === 'on',
      companyName: env.REPORT_COMPANY_NAME,
      fullChecklist: env.REPORT_FULL_CHECKLIST === 'on',
      taggedPdf: env.REPORT_TAGGED_PDF === 'on',
      autoCreate: env.REPORT_AUTO_CREATE === 'on',
    };
    this.ai =
      env.AI_PROVIDER === 'anthropic'
        ? {
            provider: 'anthropic',
            apiKey: env.ANTHROPIC_API_KEY as string,
            model: env.AI_MODEL as string,
            url: env.ANTHROPIC_API_URL,
            version: env.ANTHROPIC_API_VERSION,
            timeoutMs: env.AI_TIMEOUT_SECONDS * 1000,
          }
        : null;
    this.mail =
      env.EMAIL_PROVIDER === 'smtp'
        ? {
            host: env.SMTP_HOST as string,
            port: env.SMTP_PORT,
            secure: env.SMTP_SECURE ?? env.SMTP_PORT === 465,
            user: env.SMTP_USER || undefined,
            password: env.SMTP_PASSWORD || undefined,
            from: env.MAIL_FROM as string,
          }
        : null;
    this.mailMaxAttachmentBytes = env.MAIL_MAX_ATTACHMENT_MB * 1024 * 1024;
    this.messageWorker = env.MESSAGE_WORKER === 'on';
    this.reminderWorker = env.REMINDER_WORKER === 'on';
    this.webPublicUrl = (env.WEB_PUBLIC_URL ?? this.webOrigins[0] ?? 'http://localhost:5173').replace(/\/+$/, '');
    this.requestLog = env.REQUEST_LOG ? env.REQUEST_LOG === 'on' : env.NODE_ENV !== 'test';
    this.rateLimitPerMinute = env.RATE_LIMIT_PER_MINUTE;
  }

  get isProduction(): boolean {
    return this.nodeEnv === 'production';
  }
}

/** Reads and validates the environment once at start-up. Fails fast with a readable message. */
export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }

  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: parsed.data.APP_TIMEZONE });
  } catch {
    throw new Error(`Invalid environment configuration:\n  - APP_TIMEZONE: "${parsed.data.APP_TIMEZONE}" is not an IANA timezone`);
  }

  if (parsed.data.COOKIE_SAMESITE === 'none' && parsed.data.COOKIE_SECURE === false) {
    throw new Error('Invalid environment configuration:\n  - COOKIE_SAMESITE=none requires COOKIE_SECURE=true');
  }

  if (parsed.data.NODE_ENV === 'production') {
    const problems = productionProblems(parsed.data);
    if (problems.length > 0) {
      throw new Error(`This configuration is not safe for production:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
    }
  }

  return new AppConfig(parsed.data);
}

const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

/**
 * Mistakes that would leave a live installation open: checked once at start-up, so the
 * API refuses to start instead of running unsafely. A copy on the same machine as its
 * browser (http://localhost) is allowed, for trying a production build before going live.
 */
function productionProblems(env: z.infer<typeof envSchema>): string[] {
  const problems: string[] = [];
  const origins = env.WEB_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean);
  const local = origins.length > 0 && origins.every((origin) => LOCAL_ORIGIN.test(origin));
  const secret = env.JWT_ACCESS_SECRET;
  if (new Set(secret).size < 12 || /secret|change|example|password|test-only/i.test(secret)) {
    problems.push('JWT_ACCESS_SECRET looks like a placeholder. Use a long random value, for example from "openssl rand -base64 48".');
  }
  if (!local) {
    for (const origin of origins) {
      if (!origin.startsWith('https://')) problems.push(`WEB_ORIGIN "${origin}" must start with https://. Sign-in cookies are only safe over HTTPS.`);
    }
    if (env.COOKIE_SECURE === false) problems.push('COOKIE_SECURE=false sends the sign-in cookie over plain HTTP. Remove it or set it to true.');
    if (env.TRUST_PROXY === 0) {
      problems.push('TRUST_PROXY=0: behind the HTTPS proxy every visitor would share one address and one rate limit. Set TRUST_PROXY=1 (one proxy in front of the API).');
    }
  }
  if (/:\/\/[^:/@]+:(inspection|postgres|password|changeme)@/i.test(env.DATABASE_URL)) {
    problems.push('DATABASE_URL uses a well-known database password. Choose your own.');
  }
  return problems;
}
