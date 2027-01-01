import { Logger } from '@nestjs/common';
import type { AiConfidence, AnswerChoice } from '@hi/contracts';
import { z } from 'zod';
import { AppException } from '../../common/app.exception.js';
import type { AppConfig } from '../../config/app-config.js';

/** What the model is shown: one photo and the checklist question it was taken for. */
export interface SuggestionRequest {
  image: Buffer;
  contentType: string;
  spaceName: string;
  question: {
    parameter: string;
    text: string;
    defectCategory: string | null;
    severity: string;
    /** Defect descriptions, mildest first. */
    levels: string[];
  };
}

export interface RawSuggestion {
  /** Null when the model could not tell from the photo. */
  choice: AnswerChoice | null;
  defectLevel: number | null;
  description: string;
  confidence: AiConfidence;
  imageNote: string | null;
  model: string;
}

/**
 * Looks at a photo and proposes an answer. Implementations only propose: nothing here
 * can read or write an inspection.
 */
export abstract class VisionProvider {
  abstract readonly name: string;
  abstract suggest(request: SuggestionRequest): Promise<RawSuggestion>;
}

// ---------------------------------------------------------------------------
// Anthropic (Claude)
// ---------------------------------------------------------------------------

const TOOL_NAME = 'record_suggestion';
/** The API accepts images up to 10 MB once base64-encoded, which is about 7.5 MB of file. */
const MAX_IMAGE_BYTES = 7 * 1024 * 1024;

const IMAGE_PROBLEMS = {
  NONE: null,
  BLURRED: 'The photo is blurred.',
  TOO_DARK: 'The photo is too dark.',
  TOO_FAR: 'The photo was taken from too far away to see the detail.',
  SHOWS_SOMETHING_ELSE: 'The photo does not show what the question asks about.',
} as const;

const SYSTEM_PROMPT = [
  'You help a home inspection engineer who is filling in a checklist on site.',
  'You are shown one photo taken for one checklist question, with the answers the checklist allows.',
  'Choose the answer the photo supports and describe, in one or two plain sentences, what you see that supports it.',
  'Judge only what is visible in the photo. Do not guess at what is outside the frame, and do not estimate measurements you cannot see.',
  'If the photo does not show enough to answer, choose CANNOT_TELL and say what is missing.',
  'If you see a defect that none of the listed descriptions fits, choose OTHER_DEFECT and describe it.',
  'Your answer is a suggestion only. The engineer decides and is responsible for the final answer.',
  `Reply by calling the ${TOOL_NAME} tool exactly once.`,
].join(' ');

const toolInputSchema = z.object({
  option: z.string(),
  description: z.string().trim().min(1).max(600),
  confidence: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  image_problem: z.enum(['NONE', 'BLURRED', 'TOO_DARK', 'TOO_FAR', 'SHOWS_SOMETHING_ELSE']).default('NONE'),
});

const responseSchema = z.object({
  model: z.string().optional(),
  stop_reason: z.string().nullable().optional(),
  content: z.array(z.object({ type: z.string(), name: z.string().optional(), input: z.unknown().optional() }).loose()),
});

type Fetch = typeof fetch;

export class AnthropicVisionProvider extends VisionProvider {
  readonly name = 'anthropic';
  private readonly logger = new Logger('AnthropicVisionProvider');

  constructor(
    private readonly settings: NonNullable<AppConfig['ai']>,
    /** Replaced in tests. */
    private readonly send: Fetch = fetch,
  ) {
    super();
  }

  /** The request body, built separately so its shape can be checked without calling anything. */
  buildBody(request: SuggestionRequest): Record<string, unknown> {
    const { question } = request;
    const options = [
      'SATISFACTORY: no defect is visible for this question.',
      ...question.levels.map((level, index) => `LEVEL_${index + 1}: ${level}`),
      'OTHER_DEFECT: a defect is visible that none of the descriptions above fits.',
      'CANNOT_TELL: the photo does not show enough to answer this question.',
    ];
    const text = [
      `Space: ${request.spaceName}`,
      `Checked item: ${question.parameter}${question.defectCategory ? ` (${question.defectCategory})` : ''}`,
      `Question: ${question.text}`,
      'Allowed answers:',
      ...options.map((option) => `- ${option}`),
    ].join('\n');

    return {
      model: this.settings.model,
      max_tokens: 500,
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: request.contentType, data: request.image.toString('base64') } },
            { type: 'text', text },
          ],
        },
      ],
      tools: [
        {
          name: TOOL_NAME,
          description: 'Records the suggested checklist answer for the photo.',
          input_schema: {
            type: 'object',
            properties: {
              option: {
                type: 'string',
                enum: ['SATISFACTORY', ...question.levels.map((_, index) => `LEVEL_${index + 1}`), 'OTHER_DEFECT', 'CANNOT_TELL'],
                description: 'The allowed answer the photo supports.',
              },
              description: {
                type: 'string',
                description: 'One or two plain sentences on what is visible in the photo that supports the answer. No more than 60 words.',
              },
              confidence: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH'], description: 'How sure the photo makes you.' },
              image_problem: {
                type: 'string',
                enum: Object.keys(IMAGE_PROBLEMS),
                description: 'A problem with the photo itself, or NONE.',
              },
            },
            required: ['option', 'description', 'confidence', 'image_problem'],
          },
        },
      ],
      tool_choice: { type: 'tool', name: TOOL_NAME },
    };
  }

  async suggest(request: SuggestionRequest): Promise<RawSuggestion> {
    if (request.image.length > MAX_IMAGE_BYTES) {
      throw AppException.conflict('This photo is too large for an AI suggestion. Take it again; the app sends a smaller copy.');
    }
    let response: Response;
    try {
      response = await this.send(this.settings.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': this.settings.apiKey,
          'anthropic-version': this.settings.version,
        },
        body: JSON.stringify(this.buildBody(request)),
        signal: AbortSignal.timeout(this.settings.timeoutMs),
      });
    } catch (error) {
      this.logger.warn(`No answer from the AI service: ${(error as Error).name}: ${(error as Error).message}`);
      throw AppException.unavailable('The AI service did not answer. Check the connection and try again.');
    }

    if (!response.ok) {
      // The provider's message is logged for the administrator and never shown to the engineer.
      const detail = (await response.text().catch(() => '')).slice(0, 500);
      this.logger.warn(`AI service answered ${response.status}: ${detail}`);
      if (response.status === 401 || response.status === 403) {
        throw AppException.unavailable('AI suggestions are not set up correctly. Tell your administrator.');
      }
      if (response.status === 429 || response.status >= 500) {
        throw AppException.unavailable('The AI service is busy. Try again in a moment.');
      }
      throw AppException.unavailable('The AI service could not read this photo. Try another photo.');
    }

    const parsed = responseSchema.safeParse(await response.json().catch(() => null));
    const block = parsed.success ? parsed.data.content.find((item) => item.type === 'tool_use' && item.name === TOOL_NAME) : undefined;
    const input = toolInputSchema.safeParse(block?.input);
    if (!parsed.success || !input.success) {
      this.logger.warn(`AI service gave an answer in an unexpected shape (stop_reason ${parsed.success ? parsed.data.stop_reason : 'unknown'})`);
      throw AppException.unavailable('The AI service did not give a usable suggestion for this photo. Try again, or answer it yourself.');
    }

    const { option } = input.data;
    const level = /^LEVEL_(\d+)$/.exec(option);
    let choice: AnswerChoice | null = null;
    let defectLevel: number | null = null;
    if (option === 'SATISFACTORY') choice = 'SATISFACTORY';
    else if (option === 'OTHER_DEFECT') choice = 'OTHERS';
    else if (level && Number(level[1]) >= 1 && Number(level[1]) <= request.question.levels.length) {
      choice = 'DEFECT';
      defectLevel = Number(level[1]);
    }
    // Anything else, including a level the question does not have, counts as "could not tell".

    return {
      choice,
      defectLevel,
      description: input.data.description,
      confidence: input.data.confidence,
      imageNote: IMAGE_PROBLEMS[input.data.image_problem],
      model: parsed.data.model ?? this.settings.model,
    };
  }
}
