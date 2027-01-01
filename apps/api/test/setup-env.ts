/**
 * Runs before every API test file. Points the app at the test database and
 * refuses to run against anything that does not look like one.
 */
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error(
    'TEST_DATABASE_URL is not set. Example: postgresql://inspection:inspection@localhost:5432/home_inspection_test',
  );
}

const databaseName = new URL(testDatabaseUrl).pathname.replace(/^\//, '');
if (!/test/i.test(databaseName)) {
  throw new Error(`Refusing to run tests against "${databaseName}": the database name must contain "test".`);
}

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = testDatabaseUrl;
process.env.JWT_ACCESS_SECRET = 'test-only-secret-test-only-secret-test-only';
process.env.APP_TIMEZONE = 'Asia/Kolkata';
process.env.DEFAULT_PHONE_COUNTRY_CODE = '+91';
process.env.BCRYPT_COST = '4';
process.env.COOKIE_SECURE = 'false';
process.env.COOKIE_SAMESITE = 'lax';
process.env.WEB_ORIGIN = 'http://localhost:5173';
process.env.SWAGGER_ENABLED = 'false';
// High enough that ordinary tests never trip it. rate-limit.e2e-spec.ts lowers it.
process.env.LOGIN_RATE_LIMIT_PER_MINUTE = '1000';
process.env.AI_REQUESTS_PER_MINUTE = '1000';
// Reports are asked for explicitly in tests, so no test has a browser printing behind its back.
process.env.REPORT_AUTO_CREATE = 'off';
// Off by default; switched on here so the tests cover it.
process.env.REPORT_FULL_CHECKLIST = 'on';

// Uploads go to a throwaway folder, with a small limit so the "too large" path is cheap to test.
process.env.STORAGE_DRIVER = 'local';
process.env.STORAGE_LOCAL_DIR = `${process.env.TMPDIR ?? '/tmp'}/hi-test-storage`;
process.env.MAX_UPLOAD_MB = '1';
