import {
  AI_CONFIDENCE_LABELS,
  type AiSuggestionView,
  type AnswerChoice,
  type PhotoView,
  type QuestionView,
} from '@hi/contracts';
import { Sparkles } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/fields';
import { toast } from '@/components/ui/toast';
import { PENDING_PHOTO_PREFIX, useOfflineState } from '@/lib/offline/outbox';
import { cn } from '@/lib/utils';
import { useAiEnabled, useAskAi, useDecideSuggestion } from '../followup/followup-api';

const DECIDED: Record<string, string> = {
  ACCEPTED: 'Accepted by the engineer',
  EDITED: 'Changed by the engineer before saving',
  REJECTED: 'Rejected by the engineer',
};

interface AiSuggestionProps {
  spaceId: string;
  inspectionId: string;
  question: Pick<QuestionView, 'id' | 'no' | 'levels'>;
  photos: PhotoView[];
  editable: boolean;
}

/**
 * The AI's reading of a question's photo. It is a suggestion beside the question: nothing
 * is answered until the engineer accepts it or saves their own version of it.
 */
export function AiSuggestion({ spaceId, inspectionId, question, photos, editable }: AiSuggestionProps) {
  const id = useId();
  const enabled = useAiEnabled();
  const { online } = useOfflineState();
  const ask = useAskAi(spaceId);
  const decide = useDecideSuggestion(spaceId, inspectionId);
  const [editing, setEditing] = useState(false);
  const [option, setOption] = useState('');
  const [remarks, setRemarks] = useState('');

  // Only photos the server already has can be shown to the AI.
  const uploaded = photos.filter((photo) => !photo.id.startsWith(PENDING_PHOTO_PREFIX));
  const newest = uploaded[uploaded.length - 1];
  // The suggestion shown is the most recent one made for any photo of this question.
  const suggestion = uploaded
    .map((photo) => photo.suggestion)
    .filter((item): item is AiSuggestionView => Boolean(item))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

  const canAsk = enabled && editable && newest !== undefined;
  if (!suggestion && !canAsk) return null;

  const options: Array<{ value: string; label: string }> = [
    { value: 'SATISFACTORY', label: 'Satisfactory' },
    ...question.levels.map((label, index) => ({ value: `DEFECT:${index + 1}`, label })),
    { value: 'OTHERS', label: 'Others (describe in the remark)' },
    { value: 'NOT_APPLICABLE', label: 'Not applicable' },
  ];

  async function handleAsk() {
    if (!newest) return;
    try {
      await ask.mutateAsync(newest.id);
      setEditing(false);
    } catch (caught) {
      toast.error((caught as Error).message);
    }
  }

  function startEditing(current: AiSuggestionView) {
    setOption(current.choice === 'DEFECT' ? `DEFECT:${current.defectLevel}` : (current.choice ?? ''));
    setRemarks(current.description);
    setEditing(true);
  }

  async function handleDecision(current: AiSuggestionView, decision: 'ACCEPTED' | 'EDITED' | 'REJECTED') {
    const [choice, level] = option.split(':');
    try {
      await decide.mutateAsync({
        suggestionId: current.id,
        input:
          decision === 'EDITED'
            ? { decision, choice: choice as AnswerChoice, defectLevel: level ? Number(level) : null, remarks: remarks.trim() || null }
            : { decision },
      });
      setEditing(false);
      toast.success(decision === 'REJECTED' ? 'Suggestion rejected. Nothing was changed.' : `Question ${question.no} answered`);
    } catch (caught) {
      toast.error((caught as Error).message);
    }
  }

  const pending = suggestion?.decision === 'PENDING';

  return (
    <div className="mt-3">
      {suggestion && (
        <div className={cn('rounded-lg border px-3 py-3', pending ? 'border-violet/40 bg-violet-tint' : 'border-line bg-sunken')} role="group" aria-label={`AI suggestion for question ${question.no}`}>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-violet-strong">
            <Sparkles className="size-3.5" aria-hidden="true" />
            AI suggestion
            <span className="font-normal text-ink-soft">Confidence: {AI_CONFIDENCE_LABELS[suggestion.confidence].toLowerCase()}</span>
          </p>
          <p className="mt-1.5 text-sm font-medium text-ink">{suggestion.label}</p>
          <p className="mt-0.5 text-sm text-ink-soft">{suggestion.description}</p>
          {suggestion.imageNote && <p className="mt-1 text-sm text-amber-strong">{suggestion.imageNote}</p>}

          {!pending && <p className="mt-2 text-xs text-muted">{DECIDED[suggestion.decision]}</p>}

          {pending && editable && !editing && (
            <div className="mt-3 flex flex-wrap gap-2">
              {suggestion.choice && (
                <Button size="sm" onClick={() => void handleDecision(suggestion, 'ACCEPTED')} loading={decide.isPending}>
                  Accept
                </Button>
              )}
              <Button variant="secondary" size="sm" onClick={() => startEditing(suggestion)} disabled={decide.isPending}>
                Edit
              </Button>
              <Button variant="ghost" size="sm" onClick={() => void handleDecision(suggestion, 'REJECTED')} disabled={decide.isPending}>
                Reject
              </Button>
            </div>
          )}
          {pending && !editable && <p className="mt-2 text-xs text-muted">Waiting for the engineer to accept, edit or reject it.</p>}

          {pending && editable && editing && (
            <div className="mt-3 space-y-2">
              <div>
                <label htmlFor={`${id}-answer`} className="block text-xs font-medium text-ink-soft">
                  Answer
                </label>
                <Select id={`${id}-answer`} className="mt-1" value={option} onChange={(event) => setOption(event.target.value)}>
                  <option value="" disabled>
                    Choose an answer
                  </option>
                  {options.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label htmlFor={`${id}-remark`} className="block text-xs font-medium text-ink-soft">
                  Remark
                </label>
                <textarea
                  id={`${id}-remark`}
                  rows={2}
                  maxLength={1000}
                  value={remarks}
                  onChange={(event) => setRemarks(event.target.value)}
                  className="mt-1 w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-base text-ink sm:text-sm"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void handleDecision(suggestion, 'EDITED')} disabled={option === ''} loading={decide.isPending}>
                  Save my answer
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setEditing(false)} disabled={decide.isPending}>
                  Back
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {canAsk && !pending && (
        <div className={cn('flex flex-wrap items-center gap-2', suggestion && 'mt-2')}>
          <Button variant="ghost" size="sm" className="-ml-2 text-violet-strong" onClick={() => void handleAsk()} loading={ask.isPending} disabled={!online}>
            {!ask.isPending && <Sparkles className="size-4" aria-hidden="true" />}
            {ask.isPending ? 'Looking at the photo' : suggestion ? 'Ask AI again' : 'Suggest from photo'}
            <span className="sr-only"> for question {question.no}</span>
          </Button>
          {!online && <span className="text-xs text-muted">Needs a connection.</span>}
          {online && uploaded.length > 1 && !ask.isPending && <span className="text-xs text-muted">Uses the newest photo.</span>}
        </div>
      )}
    </div>
  );
}
