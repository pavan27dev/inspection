import { EventEmitter } from 'node:events';
import { Logger } from '@nestjs/common';
import type { Response } from 'express';
import type { AppRequest } from '../request.types.js';
import { requestLogMiddleware } from './request-log.middleware.js';

function run(url: string, status: number, user?: { id: string }): void {
  const response = Object.assign(new EventEmitter(), { statusCode: status }) as unknown as Response;
  const request = { method: 'GET', originalUrl: url, ip: '203.0.113.9', requestId: 'req-12345678', user } as unknown as AppRequest;
  requestLogMiddleware(request, response, () => undefined);
  (response as unknown as EventEmitter).emit('finish');
}

describe('request log', () => {
  const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  beforeEach(() => vi.clearAllMocks());

  it('writes who asked for what and how it ended, without the search text in the address', () => {
    run('/api/v1/inspections?q=Priya%20Nair&page=2', 200, { id: 'user-1' });
    expect(log).toHaveBeenCalledTimes(1);
    const line = log.mock.calls[0]![0] as string;
    expect(line).toMatch(/^GET \/api\/v1\/inspections 200 \d+ms user=user-1 ip=203\.0\.113\.9 id=req-12345678$/);
    expect(line).not.toContain('Priya');
  });

  it('marks refusals as warnings and failures as errors', () => {
    run('/api/v1/settings', 403);
    run('/api/v1/reports', 500);
    expect((warn.mock.calls[0]![0] as string).includes(' 403 ')).toBe(true);
    expect((warn.mock.calls[0]![0] as string).includes('user=-')).toBe(true);
    expect((error.mock.calls[0]![0] as string).includes(' 500 ')).toBe(true);
  });

  it('leaves health checks out', () => {
    run('/api/v1/health', 200);
    run('/api/v1/health/live', 200);
    expect(log).not.toHaveBeenCalled();
  });
});
