import { describe, expect, it } from 'vitest';
import { AppException } from '../../common/app.exception.js';
import { AnthropicVisionProvider, type SuggestionRequest } from './vision.provider.js';

const settings = {
  provider: 'anthropic' as const,
  apiKey: 'test-key-not-real',
  model: 'model-under-test',
  url: 'https://ai.invalid/v1/messages',
  version: '2023-06-01',
  timeoutMs: 5_000,
};

const request: SuggestionRequest = {
  image: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
  contentType: 'image/jpeg',
  spaceName: 'Kitchen',
  question: {
    parameter: 'Flooring',
    text: 'Floor (Tiles): Are the tiles free of cracks?',
    defectCategory: 'Tile Crack',
    severity: 'SIGNIFICANT',
    levels: ['Up to 2 tiles cracked.', 'More than 2 tiles cracked.'],
  },
};

/** A stand-in for fetch that records the call and answers with the given tool input. */
function answering(input: unknown, init: { status?: number; body?: unknown } = {}) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const send = (async (url: string, options: RequestInit) => {
    calls.push({ url, init: options });
    const body = init.body ?? { model: 'model-under-test-2026', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'record_suggestion', input }] };
    return new Response(JSON.stringify(body), { status: init.status ?? 200 });
  }) as unknown as typeof fetch;
  return { calls, provider: new AnthropicVisionProvider(settings, send) };
}

const failure = async (run: Promise<unknown>) => {
  try {
    await run;
  } catch (error) {
    return error as AppException;
  }
  throw new Error('Expected the call to fail');
};

describe('AnthropicVisionProvider', () => {
  it('sends the photo, the question and the allowed answers, and forces one structured reply', async () => {
    const { calls, provider } = answering({ option: 'LEVEL_2', description: 'Three tiles show cracks.', confidence: 'HIGH', image_problem: 'NONE' });
    await provider.suggest(request);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(settings.url);
    expect(calls[0]!.init.headers).toEqual({ 'content-type': 'application/json', 'x-api-key': 'test-key-not-real', 'anthropic-version': '2023-06-01' });
    const body = JSON.parse(calls[0]!.init.body as string);
    expect(body.model).toBe('model-under-test');
    expect(body.tool_choice).toEqual({ type: 'tool', name: 'record_suggestion' });
    expect(body.tools[0].input_schema.properties.option.enum).toEqual(['SATISFACTORY', 'LEVEL_1', 'LEVEL_2', 'OTHER_DEFECT', 'CANNOT_TELL']);
    const [image, text] = body.messages[0].content;
    expect(image).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: request.image.toString('base64') } });
    expect(text.text).toContain('Question: Floor (Tiles): Are the tiles free of cracks?');
    expect(text.text).toContain('- LEVEL_2: More than 2 tiles cracked.');
    expect(body.system).toContain('suggestion only');
  });

  it('turns the reply into a checklist answer', async () => {
    const level = await answering({ option: 'LEVEL_2', description: 'Three tiles show cracks.', confidence: 'HIGH', image_problem: 'NONE' }).provider.suggest(request);
    expect(level).toEqual({ choice: 'DEFECT', defectLevel: 2, description: 'Three tiles show cracks.', confidence: 'HIGH', imageNote: null, model: 'model-under-test-2026' });

    const fine = await answering({ option: 'SATISFACTORY', description: 'No cracks visible.', confidence: 'MEDIUM', image_problem: 'NONE' }).provider.suggest(request);
    expect(fine).toMatchObject({ choice: 'SATISFACTORY', defectLevel: null });

    const other = await answering({ option: 'OTHER_DEFECT', description: 'A tile is stained.', confidence: 'LOW', image_problem: 'TOO_DARK' }).provider.suggest(request);
    expect(other).toMatchObject({ choice: 'OTHERS', defectLevel: null, imageNote: 'The photo is too dark.' });
  });

  it('treats "cannot tell" and a level the question does not have as no suggestion', async () => {
    const unsure = await answering({ option: 'CANNOT_TELL', description: 'The floor is not in the photo.', confidence: 'LOW', image_problem: 'SHOWS_SOMETHING_ELSE' }).provider.suggest(request);
    expect(unsure).toMatchObject({ choice: null, defectLevel: null, imageNote: 'The photo does not show what the question asks about.' });
    const invented = await answering({ option: 'LEVEL_7', description: 'Severe.', confidence: 'HIGH', image_problem: 'NONE' }).provider.suggest(request);
    expect(invented).toMatchObject({ choice: null, defectLevel: null });
  });

  it('reports failures as temporary, in words for the engineer, without passing on the provider’s text', async () => {
    const wrongKey = await failure(answering(null, { status: 401, body: { error: { message: 'invalid x-api-key sk-secret' } } }).provider.suggest(request));
    expect(wrongKey).toBeInstanceOf(AppException);
    expect(wrongKey.getStatus()).toBe(503);
    expect(wrongKey.message).toBe('AI suggestions are not set up correctly. Tell your administrator.');

    const busy = await failure(answering(null, { status: 529, body: { error: { type: 'overloaded_error' } } }).provider.suggest(request));
    expect(busy.message).toBe('The AI service is busy. Try again in a moment.');
    const limited = await failure(answering(null, { status: 429, body: {} }).provider.suggest(request));
    expect(limited.message).toBe('The AI service is busy. Try again in a moment.');

    const prose = await failure(answering(null, { body: { content: [{ type: 'text', text: 'It looks fine.' }], stop_reason: 'end_turn' } }).provider.suggest(request));
    expect(prose.message).toContain('did not give a usable suggestion');

    const offline = new AnthropicVisionProvider(settings, (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch);
    expect((await failure(offline.suggest(request))).message).toBe('The AI service did not answer. Check the connection and try again.');
  });

  it('does not send a photo larger than the provider accepts', async () => {
    const { calls, provider } = answering({});
    const error = await failure(provider.suggest({ ...request, image: Buffer.alloc(7 * 1024 * 1024 + 1) }));
    expect(error.getStatus()).toBe(409);
    expect(calls).toHaveLength(0);
  });
});
