import {
  ANSWER_CHOICE_LABELS,
  SEVERITY_LABELS,
  type AnswerChoice,
  type AnswerInput,
  type QuestionView,
  type Severity,
} from '@hi/contracts';
import { ArrowLeft, CheckCheck, Search } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Stars } from '@/components/stars';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { toast } from '@/components/ui/toast';
import type { ApiError } from '@/lib/api-client';
import { clearRemarkDraft, readPlace, readRemarkDraft, savePlace, saveRemarkDraft, type SpaceFilter } from '@/lib/resume';
import { APP_NAME, cn } from '@/lib/utils';
import { useAreaPath } from '../shell/area';
import { useSaveAnswers, useSpace } from './checklist-api';
import { PreviousFinding, QuestionPhotos } from './question-photos';
import { SpaceDetailsCard } from './space-details-card';

type Filter = SpaceFilter;

/** How long after the last keystroke a remark is saved without waiting for the box to be left. */
const REMARK_SAVE_DELAY_MS = 800;
/**
 * A question counts as the one being looked at when it reaches below this line. It must stay
 * larger than the questions' scroll margin (the scroll-mt classes, 176px at most), or returning
 * to a question would land on the one before it.
 */
const TOP_OFFSET_PX = 190;

const SEVERITY_STYLE: Record<Severity, string> = {
  SIGNIFICANT: 'bg-danger-tint text-danger-strong',
  MODERATE: 'bg-amber-tint text-amber-strong',
  AESTHETIC: 'bg-idle-tint text-ink-soft',
};

const isDefect = (question: QuestionView) => question.answer?.choice === 'DEFECT' || question.answer?.choice === 'OTHERS';
const matches = (question: QuestionView, filter: Filter) =>
  filter === 'all' ||
  (filter === 'unanswered' ? question.answer === null : filter === 'recheck' ? Boolean(question.previous) : isDefect(question));

/** A value for the radio group: the choice, or the defect level for a defect. */
const optionValue = (choice: AnswerChoice, level?: number | null) => (choice === 'DEFECT' ? `DEFECT:${level}` : choice);

function answerText(question: QuestionView): string {
  const { answer } = question;
  if (!answer) return 'Not answered';
  if (answer.choice === 'DEFECT') return question.levels[(answer.defectLevel ?? 1) - 1] ?? 'Defect';
  return ANSWER_CHOICE_LABELS[answer.choice];
}

interface QuestionCardProps {
  question: QuestionView;
  spaceId: string;
  inspectionId: string;
  editable: boolean;
  onAnswer: (input: AnswerInput) => void;
}

/** One question. Memoised: answering one question must not redraw the other two hundred. */
const QuestionCard = memo(function QuestionCard({ question, spaceId, inspectionId, editable, onAnswer }: QuestionCardProps) {
  const { answer } = question;
  const selected = answer ? optionValue(answer.choice, answer.defectLevel) : '';
  // A remark that was being typed when the page reloaded comes back into the box.
  const [draft] = useState(() => {
    const kept = editable ? readRemarkDraft(spaceId, question.id) : null;
    if (kept !== null && !answer) clearRemarkDraft(spaceId, question.id);
    return answer ? kept : null;
  });
  const [remarks, setRemarks] = useState(draft ?? answer?.remarks ?? '');
  const [remarksOpen, setRemarksOpen] = useState(draft !== null || Boolean(answer?.remarks));

  // The latest values, for the timer and for leaving the page, which run outside a render.
  const latest = useRef({ remarks, answer, onAnswer });
  latest.current = { remarks, answer, onAnswer };
  const focused = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  const saveRemarks = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const { remarks: text, answer: current, onAnswer: send } = latest.current;
    clearRemarkDraft(spaceId, question.id);
    if (!current) return;
    const next = text.trim() === '' ? null : text.trim();
    if (next === (current.remarks ?? null)) return;
    send({ questionId: question.id, choice: current.choice, defectLevel: current.defectLevel, remarks: next });
  }, [spaceId, question.id]);

  function typeRemarks(text: string) {
    setRemarks(text);
    // Written to the device on every keystroke and sent shortly after typing stops,
    // so a reload never costs more than the screen position.
    saveRemarkDraft(spaceId, question.id, text);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(saveRemarks, REMARK_SAVE_DELAY_MS);
  }

  // After a reload: send the remark that was recovered. On leaving the question: send what is pending.
  useEffect(() => {
    if (draft !== null) saveRemarks();
    return () => {
      if (timer.current !== undefined) saveRemarks();
    };
  }, [draft, saveRemarks]);

  // Follow the saved remark when it changes underneath (for example after a failed save is
  // undone), but never while the box is being typed in.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (!focused.current) setRemarks(answer?.remarks ?? '');
  }, [answer?.remarks]);

  const options: Array<{ value: string; label: string; choice: AnswerChoice; level?: number; tone: string }> = [
    { value: 'SATISFACTORY', label: 'Satisfactory', choice: 'SATISFACTORY', tone: 'border-leaf bg-leaf-tint' },
    ...question.levels.map((label, index) => ({
      value: `DEFECT:${index + 1}`,
      label,
      choice: 'DEFECT' as const,
      level: index + 1,
      tone: 'border-amber bg-amber-tint',
    })),
    { value: 'OTHERS', label: 'Others (describe in the remark)', choice: 'OTHERS', tone: 'border-amber bg-amber-tint' },
    { value: 'NOT_APPLICABLE', label: 'Not applicable', choice: 'NOT_APPLICABLE', tone: 'border-line-strong bg-idle-tint' },
  ];

  function choose(option: (typeof options)[number]) {
    onAnswer({ questionId: question.id, choice: option.choice, defectLevel: option.level ?? null });
    if (option.choice === 'DEFECT' || option.choice === 'OTHERS') setRemarksOpen(true);
  }

  const showRemarks = answer !== null && (remarksOpen || isDefect(question));

  return (
    <li className="scroll-mt-44 px-4 py-4 sm:px-5 lg:scroll-mt-32" data-question={question.id} data-no={question.no}>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="tabular font-medium text-muted">Q{question.no}</span>
        <span className={cn('rounded px-1.5 py-px font-medium', SEVERITY_STYLE[question.severity])}>
          {SEVERITY_LABELS[question.severity]}
        </span>
        {question.defectCategory && <span className="text-muted">{question.defectCategory}</span>}
        {answer && answer.choice !== 'NOT_APPLICABLE' && answer.score === null && (
          <span className="ml-auto text-muted">Score after saving</span>
        )}
        {answer?.score != null && answer.maxScore != null && (
          <span className="tabular ml-auto text-muted">
            {Number(answer.score.toFixed(3))} of {answer.maxScore}
          </span>
        )}
      </div>
      <p id={`q-${question.id}`} className="mt-1.5 text-sm text-ink">
        {question.text}
      </p>
      {question.previous && <PreviousFinding previous={question.previous} questionNo={question.no} />}

      {editable ? (
        <div role="radiogroup" aria-labelledby={`q-${question.id}`} className="mt-3 grid gap-1.5">
          {options.map((option) => {
            const checked = selected === option.value;
            return (
              <label
                key={option.value}
                className={cn(
                  'flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm transition-colors',
                  checked ? cn(option.tone, 'font-medium text-ink') : 'border-line text-ink-soft hover:border-line-strong hover:bg-sunken',
                )}
              >
                <input
                  type="radio"
                  name={`answer-${question.id}`}
                  className="size-4 shrink-0 accent-brand"
                  checked={checked}
                  onChange={() => choose(option)}
                />
                {option.label}
              </label>
            );
          })}
        </div>
      ) : (
        <p
          className={cn(
            'mt-2 inline-block rounded-lg px-3 py-1.5 text-sm',
            !answer ? 'bg-idle-tint text-muted' : isDefect(question) ? 'bg-amber-tint text-amber-strong' : answer.choice === 'SATISFACTORY' ? 'bg-leaf-tint text-leaf-strong' : 'bg-idle-tint text-ink-soft',
          )}
        >
          {answerText(question)}
        </p>
      )}

      {editable && answer !== null && !showRemarks && (
        <div className="mt-2 flex gap-1">
          <Button variant="ghost" size="sm" className="-ml-2 h-8 px-2 text-[13px]" onClick={() => setRemarksOpen(true)}>
            Add a remark
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 px-2 text-[13px]"
            onClick={() => onAnswer({ questionId: question.id, choice: null })}
          >
            Clear answer<span className="sr-only"> to question {question.no}</span>
          </Button>
        </div>
      )}
      {editable && showRemarks && (
        <div className="mt-3">
          <label htmlFor={`remark-${question.id}`} className="block text-xs font-medium text-ink-soft">
            Remark
          </label>
          <textarea
            id={`remark-${question.id}`}
            rows={2}
            maxLength={1000}
            value={remarks}
            onChange={(event) => typeRemarks(event.target.value)}
            onFocus={() => {
              focused.current = true;
            }}
            onBlur={() => {
              focused.current = false;
              saveRemarks();
            }}
            placeholder="Where it is, and what you saw"
            className="mt-1 w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-base text-ink placeholder:text-muted hover:border-muted sm:text-sm"
          />
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2 h-8 px-2 text-[13px]"
            onClick={() => onAnswer({ questionId: question.id, choice: null })}
          >
            Clear answer<span className="sr-only"> to question {question.no}</span>
          </Button>
        </div>
      )}
      {!editable && answer?.remarks && (
        <p className="mt-2 border-l-2 border-line-strong pl-3 text-sm text-ink-soft">{answer.remarks}</p>
      )}
      <QuestionPhotos
        spaceId={spaceId}
        inspectionId={inspectionId}
        questionId={question.id}
        questionNo={question.no}
        levels={question.levels}
        photos={question.photos}
        editable={editable}
      />
    </li>
  );
});

export function SpacePage() {
  const { inspectionId = '', spaceId = '' } = useParams();
  const area = useAreaPath();
  const { data: space, error, isPending, isFetching, refetch } = useSpace(spaceId);
  const save = useSaveAnswers(spaceId, inspectionId);
  // Where this person was the last time they had this space open, if they did.
  const [resume] = useState(() => {
    const place = readPlace(inspectionId);
    return place?.spaceId === spaceId ? place : null;
  });
  const [filter, setFilter] = useState<Filter>(resume?.filter ?? 'all');

  useEffect(() => {
    document.title = `${space?.name ?? 'Space'} | ${APP_NAME}`;
  }, [space?.name]);

  // The place is remembered as the person moves, so a reload returns to it.
  const here = useRef({ questionId: resume?.questionId ?? null, questionNo: resume?.questionNo ?? null });
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const restored = useRef(false);
  const spaceName = space?.name;
  const inspectionCode = space?.inspectionCode;
  const remember = useCallback(
    (question?: { questionId: string; questionNo: number }, nextFilter?: Filter) => {
      if (!spaceName || !inspectionCode) return;
      if (question) here.current = question;
      savePlace({ inspectionId, inspectionCode, spaceId, spaceName, ...here.current, filter: nextFilter ?? filterRef.current });
    },
    [inspectionId, inspectionCode, spaceId, spaceName],
  );

  // Once the questions are on screen: go back to the remembered question, then start following.
  const loaded = Boolean(space);
  useEffect(() => {
    if (!loaded) return;
    let following = false;
    const frame = requestAnimationFrame(() => {
      if (resume?.questionId && !restored.current) {
        const items = [...document.querySelectorAll<HTMLElement>('[data-question]')];
        // The same question, or if the filter no longer shows it, the next one after it.
        const target =
          items.find((item) => item.dataset.question === resume.questionId) ??
          items.find((item) => Number(item.dataset.no) >= (resume.questionNo ?? 0));
        target?.scrollIntoView({ block: 'start' });
      }
      restored.current = true;
      following = true;
      remember();
    });

    let waiting = false;
    const onScroll = () => {
      if (!following || waiting) return;
      waiting = true;
      window.setTimeout(() => {
        waiting = false;
        const top = [...document.querySelectorAll<HTMLElement>('[data-question]')].find(
          (item) => item.getBoundingClientRect().bottom > TOP_OFFSET_PX,
        );
        if (top?.dataset.question) remember({ questionId: top.dataset.question, questionNo: Number(top.dataset.no) });
      }, 250);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
    };
  }, [loaded, resume, remember]);

  const { mutate } = save;
  const onAnswer = useCallback(
    (input: AnswerInput) => mutate([input], { onError: (caught: ApiError) => toast.error(`Not saved: ${caught.message}`) }),
    [mutate],
  );

  const sections = useMemo(
    () =>
      (space?.parameters ?? []).map((parameter) => ({
        name: parameter.name,
        total: parameter.questions.length,
        answered: parameter.questions.filter((question) => question.answer !== null).length,
        unanswered: parameter.questions.filter((question) => question.answer === null),
        shown: parameter.questions.filter((question) => matches(question, filter)),
      })),
    [space?.parameters, filter],
  );

  const back = (
    <Link
      to={`${area}/inspections/${inspectionId}`}
      className="inline-flex items-center gap-1.5 rounded text-sm font-medium text-ink-soft hover:text-ink"
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      {space?.inspectionCode ?? 'Inspection'}
    </Link>
  );

  if (isPending) {
    return (
      <div role="status" aria-label="Loading space">
        {back}
        <Skeleton className="mt-4 h-8 w-56" />
        <Skeleton className="mt-6 h-40 w-full rounded-card" />
        <Skeleton className="mt-4 h-40 w-full rounded-card" />
      </div>
    );
  }
  if (!space) {
    const missing = (error as ApiError | null)?.status === 404;
    return (
      <div>
        {back}
        <ErrorNotice
          className="mt-4 max-w-xl"
          title={missing ? 'This space is not available' : 'The space could not be loaded'}
          message={missing ? 'It may have been removed, or the inspection is not one of yours.' : (error?.message ?? 'Try again in a moment.')}
          action={
            !missing && (
              <Button variant="secondary" size="sm" onClick={() => void refetch()} loading={isFetching}>
                Try again
              </Button>
            )
          }
        />
      </div>
    );
  }

  function markSatisfactory(section: (typeof sections)[number]) {
    const answers = section.unanswered.map((question) => ({ questionId: question.id, choice: 'SATISFACTORY' as const }));
    mutate(answers, {
      onSuccess: (outcome) =>
        toast.success(
          outcome.queued
            ? `${answers.length} in ${section.name} kept on this phone until you are back online`
            : `${answers.length} in ${section.name} marked Satisfactory`,
        ),
      onError: (caught: ApiError) => toast.error(`Not saved: ${caught.message}`),
    });
  }

  const filters: Array<{ value: Filter; label: string; count: number }> = [
    { value: 'all', label: 'All', count: space.questionCount },
    { value: 'unanswered', label: 'Unanswered', count: space.questionCount - space.answeredCount },
    { value: 'defects', label: 'Defects', count: space.defectCount },
    // In a re-inspection: the questions that had a defect last time, whatever they are answered now.
    ...(space.recheckCount > 0 ? [{ value: 'recheck' as const, label: 'To re-check', count: space.recheckCount }] : []),
  ];
  const nothingShown = sections.every((section) => section.shown.length === 0);

  return (
    <div className="mx-auto max-w-3xl">
      {back}
      <h1 className="mt-3 text-2xl font-semibold break-words text-ink">{space.name}</h1>
      <p className="mt-1 text-sm text-muted">
        {space.templateName} checklist
        {!space.editable && space.inspectionStatus !== 'IN_PROGRESS' ? ', read only' : ''}
      </p>

      {/* Stays in view while scrolling through the questions. */}
      <div className="sticky top-14 z-20 -mx-4 mt-4 border-y border-line bg-surface/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-card sm:border lg:top-0">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <p className="tabular text-sm text-ink-soft" aria-live="polite">
            <span className="font-semibold text-ink">{space.answeredCount}</span> of {space.questionCount} answered
            {save.isPending && <span className="ml-2 text-muted">Saving</span>}
          </p>
          <Stars rating={space.rating} />
        </div>
        <div role="radiogroup" aria-label="Show" className="mt-3 flex gap-1 rounded-lg border border-line p-1">
          {filters.map((option) => {
            const active = filter === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  setFilter(option.value);
                  remember(undefined, option.value);
                }}
                className={cn(
                  'tabular h-8 flex-1 rounded-md px-2 text-sm whitespace-nowrap transition-colors',
                  active ? 'bg-brand font-medium text-white' : 'text-ink-soft hover:bg-idle-tint',
                )}
              >
                {option.label} ({option.count})
              </button>
            );
          })}
        </div>
      </div>

      <SpaceDetailsCard spaceId={spaceId} />

      {nothingShown ? (
        <div className="mt-4 rounded-card border border-line bg-surface">
          <EmptyState
            icon={filter === 'unanswered' ? CheckCheck : Search}
            title={filter === 'unanswered' ? 'Every question is answered' : filter === 'recheck' ? 'Nothing to re-check in this space' : 'No defects recorded'}
            description={
              filter === 'unanswered'
                ? 'Go back to the inspection to check the other spaces.'
                : 'Questions answered with a defect level or Others are listed here.'
            }
          />
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {sections
            .filter((section) => section.shown.length > 0)
            .map((section) => (
              <section key={section.name} className="rounded-card border border-line bg-surface" aria-label={section.name}>
                <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
                  <div>
                    <h2 className="text-base font-semibold text-ink">{section.name}</h2>
                    <p className="tabular text-xs text-muted">
                      {section.answered} of {section.total} answered
                    </p>
                  </div>
                  {space.editable && section.unanswered.length > 0 && (
                    <Button variant="secondary" size="sm" onClick={() => markSatisfactory(section)} disabled={save.isPending}>
                      <CheckCheck className="size-4" aria-hidden="true" />
                      Mark the {section.unanswered.length} unanswered as Satisfactory
                    </Button>
                  )}
                </header>
                <ul className="divide-y divide-line">
                  {section.shown.map((question) => (
                    <QuestionCard
                      key={question.id}
                      question={question}
                      spaceId={space.id}
                      inspectionId={space.inspectionId}
                      editable={space.editable}
                      onAnswer={onAnswer}
                    />
                  ))}
                </ul>
              </section>
            ))}
        </div>
      )}

      <div className="mt-6">{back}</div>
    </div>
  );
}
