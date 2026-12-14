import { useMemo, useRef, useState, type ReactNode } from 'react'
import { validPriceBounds } from '@friends-trivia/shared/price-slider'
import type { Clue } from '../../data/types'
import { Button } from '../common'
import { QuestionGif } from '../common/QuestionGif'
import { FreeTextAnswer } from './FreeTextAnswer'
import { MultipleChoiceAnswer } from './MultipleChoiceAnswer'
import { PriceSliderAnswer } from './PriceSliderAnswer'
import styles from './AnswerPanel.module.css'

export interface AnswerSubmission {
  clueId: string
  /**
   * The exact value sent to the server's `player:answer` event: the
   * selected option's label text for multiple choice (the server matches
   * against `config.correctAnswer` by string, not an id), the free-text
   * string as typed, or the numeric price for price-slider clues.
   */
  answer: string | number
}

export interface AnswerPanelProps {
  clue: Clue
  /** True while answers are closed, the round is paused, or the connection is down. */
  disabled?: boolean
  submitted?: boolean
  /** Rejections retain the draft; success locks the answer. */
  onSubmit?: (submission: AnswerSubmission) => void | Promise<void>
  children?: ReactNode
}

type Phase = 'answering' | 'submitting' | 'submitted'

/**
 * Renders the correct control for a clue's type and drives the shared
 * single-submit flow: one accepted answer per player and clue attempt.
 */
export function AnswerPanel({ clue, disabled = false, submitted = false, onSubmit, children }: AnswerPanelProps) {
  const [phase, setPhase] = useState<Phase>('answering')
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null)
  const [freeText, setFreeText] = useState('')
  const [priceValue, setPriceValue] = useState(() => (clue.type === 'price-slider' ? clue.min : 0))
  const [submitError, setSubmitError] = useState<string | null>(null)
  const pending = useRef(false)

  const hasAnswer = useMemo(() => {
    if (clue.type === 'music-multiple-choice') return selectedOptionId !== null
    if (clue.type === 'music-free-text') return freeText.trim().length > 0
    return validPriceBounds(clue.min, clue.max) && Number.isFinite(priceValue) &&
      priceValue >= clue.min && priceValue <= clue.max
  }, [clue, selectedOptionId, freeText, priceValue])

  async function handleSubmitClick() {
    if (pending.current || disabled || submitted || phase === 'submitted' || !hasAnswer) return
    pending.current = true
    setSubmitError(null)
    setPhase('submitting')
    const answer: string | number =
      clue.type === 'music-multiple-choice'
        ? clue.options.find((option) => option.id === selectedOptionId)?.label ?? ''
        : clue.type === 'music-free-text'
          ? freeText
          : priceValue
    try {
      await onSubmit?.({ clueId: clue.id, answer })
      setPhase('submitted')
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Could not submit that answer.')
      setPhase('answering')
    } finally { pending.current = false }
  }

  const isSubmitted = submitted || phase === 'submitted'
  const controlsDisabled = disabled || phase === 'submitting'
  return (
    <form className={styles.panel} onSubmit={(event) => {
      event.preventDefault()
      void handleSubmitClick()
    }}>
      <div className={styles.content}>
      {children}
      {!isSubmitted || clue.questionGif || clue.link ?
        <p className={styles.prompt} aria-live={clue.link ? 'polite' : undefined}>{clue.prompt}</p> : null}
      {clue.questionGif ? <QuestionGif key={`${clue.id}-${clue.questionGif.url}`} gif={clue.questionGif} /> : null}

      {isSubmitted ? <p className={styles.submittedState} role="status">Submitted</p> : <>
      {clue.type === 'music-multiple-choice' ? (
        <MultipleChoiceAnswer
          options={clue.options}
          selectedOptionId={selectedOptionId}
          onSelect={setSelectedOptionId}
          disabled={controlsDisabled}
        />
      ) : null}

      {clue.type === 'music-free-text' ? (
        <FreeTextAnswer value={freeText} onChange={setFreeText} disabled={controlsDisabled} />
      ) : null}

      {clue.type === 'price-slider' ? (
        <>
          <p>{clue.special === 'forced_player'
            ? 'Guess the exact price.'
            : clue.allowOverbid !== false
              ? 'Get closest to the correct price. Guesses above or below it count.'
              : 'Get closest without going over. Guesses above the correct price do not count.'}</p>
          <PriceSliderAnswer
            min={clue.min}
            max={clue.max}
            step={clue.step}
            value={priceValue}
            onChange={setPriceValue}
            unitPrefix={clue.unitPrefix}
            disabled={controlsDisabled}
          />
        </>
      ) : null}

      </>}
      </div>
      {!isSubmitted ? <div className={styles.footer}>
      {submitError ? <p role="alert" className={styles.submitError}>{submitError}</p> : null}
      <div className={styles.actions}>
        <Button type="submit" variant="primary" size="lg" fullWidth disabled={controlsDisabled || !hasAnswer}>
          {phase === 'submitting' ? 'Submitting...' : 'Submit answer'}
        </Button>
      </div>
      </div> : null}
    </form>
  )
}
