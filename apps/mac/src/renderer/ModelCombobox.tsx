import { ownName } from './ui-sdk-fixes.js';
import {
  Autocomplete,
  AutocompleteContent,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompleteTrigger,
} from '@ui-sdk/react/autocomplete';
import {
  isVerifiedMemoryModel,
  type AiProvider,
  type AiProviderModelsResponse,
} from '@qiu-creator/contracts';
import { useRef, useState } from 'react';
import { Chip } from './Chip.js';
import { ExitFade } from './motion.js';
import { formatWhen, t } from './i18n.js';
import { Icon } from './Icon.js';
import {
  describeModelListError,
  findModel,
  visibleModels,
  type ModelListProblem,
} from './model-list.js';
import { TechnicalDetails } from './TechnicalDetails.js';

type ListState =
  | { status: 'idle' }
  | { status: 'loading'; previous: AiProviderModelsResponse | null }
  | { status: 'ready'; data: AiProviderModelsResponse }
  | { status: 'error'; problem: ModelListProblem };

const KIND_LABEL = {
  chat: 'modelPicker.kindChat',
  image: 'modelPicker.kindImage',
  unknown: 'modelPicker.kindUnknown',
} as const;

/**
 * A searchable model picker with a typed fallback (QC-054), reusable by the
 * settings redesign (QC-057): the list is fetched only when it is opened or
 * 重新整理 is pressed (it goes to the user's relay), chat models by default
 * with 顯示全部模型, and any ID can still be typed and saved. A model the
 * relay does not list is marked 不在中轉站清單中; one without a price,
 * 費用無法預估. The WAI-ARIA combobox pattern: ↓ opens, ↑↓ move, ↩ picks,
 * esc closes, and ↩ while the IME composes only picks the candidate.
 */
export function ModelCombobox({
  id,
  label,
  hint,
  saved,
  busy,
  load,
  onSave,
  validate,
  invalidMessage,
  builtin = false,
  provider,
}: {
  id: string;
  label: string;
  hint: string;
  /** The model in use. */
  saved: string;
  busy: boolean;
  load: (refresh: boolean) => Promise<AiProviderModelsResponse>;
  onSave: (model: string) => Promise<boolean>;
  validate: (model: string) => boolean;
  invalidMessage: string;
  /**
   * A built-in reference list (Gemini, Claude, GPT; QC-057): nothing to fetch
   * or refresh and every model is a chat model, so the relay controls go.
   */
  builtin?: boolean;
  provider?: AiProvider;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [list, setList] = useState<ListState>({ status: 'idle' });
  /** What filters the list: what was typed since it opened, not the value it opened with. */
  const [query, setQuery] = useState('');
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const request = useRef(0);
  const value = draft ?? saved;

  const fetchList = (refresh: boolean) => {
    const n = ++request.current;
    setList((prev) => ({
      status: 'loading',
      previous:
        prev.status === 'ready' ? prev.data : prev.status === 'loading' ? prev.previous : null,
    }));
    load(refresh)
      .then((data) => {
        if (n === request.current) setList({ status: 'ready', data });
      })
      .catch((err: unknown) => {
        if (n === request.current)
          setList({ status: 'error', problem: describeModelListError(err) });
      });
  };

  const openList = () => {
    if (open) return;
    setOpen(true);
    setQuery('');
    // Only now does anything go to the relay; a list already fetched is reused.
    if (list.status === 'idle' || list.status === 'error') fetchList(false);
  };
  const models =
    list.status === 'ready'
      ? list.data.models
      : list.status === 'loading'
        ? (list.previous?.models ?? [])
        : [];
  const shown = visibleModels(models, { query, showAll: showAll || builtin, current: saved });
  const known = list.status === 'ready' ? findModel(models, value) : null;
  const notInList = !builtin && list.status === 'ready' && value.trim() !== '' && known === null;
  const unpriced = known !== null && !known.priced;

  return (
    <form
      className="ai-set__model-form field mcombo"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        const next = value.trim();
        if (!validate(next)) {
          setInvalid(true);
          return;
        }
        void onSave(next).then((ok) => {
          if (ok) setDraft(null);
        });
      }}
    >
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <div className="ai-set__model-controls">
        {/*
          The WAI-ARIA combobox (↓ opens, ↑↓ move, ↩ picks, esc closes, ↩ while the IME
          composes only picks the candidate) is UI SDK's Autocomplete (QC-124). The text
          stays free: any ID can be typed and saved, and ↩ with nothing highlighted saves.
        */}
        <Autocomplete
          value={value}
          open={open}
          filter={false}
          modal={false}
          disabled={busy}
          onValueChange={(next, details) => {
            setDraft(next);
            setInvalid(false);
            if (details.reason === 'input-change') {
              setQuery(next);
              if (list.status === 'ready' && !open) setOpen(true);
            }
          }}
          onOpenChange={(next) => {
            if (next) openList();
            else setOpen(false);
          }}
        >
          <div className="mcombo__box" ref={setBox}>
            <AutocompleteInput
              id={id}
              className="input mcombo__input"
              aria-describedby={`${id}-hint${invalid ? ` ${id}-error` : ''}`}
              aria-invalid={invalid}
              autoComplete="off"
              spellCheck={false}
            />
            <AutocompleteTrigger
              className="mcombo__toggle"
              tabIndex={-1}
              aria-label={t('modelPicker.showList')}
            >
              <Icon name="chevronDown" size={14} />
            </AutocompleteTrigger>
          </div>
          {open && (
            <ExitFade>
              <AutocompleteContent
                anchor={box}
                side="bottom"
                align="start"
                sideOffset={4}
                className="pop mcombo__pop"
              >
                {!builtin && (
                  <div className="mcombo__bar">
                    <label className="mcombo__all">
                      <input
                        type="checkbox"
                        checked={showAll}
                        onChange={(e) => {
                          setShowAll(e.target.checked);
                        }}
                      />
                      {t('modelPicker.showAll')}
                    </label>
                    {list.status === 'ready' && (
                      <span className="faint mcombo__count">
                        {t('modelPicker.count', { shown: shown.length, total: models.length })}
                      </span>
                    )}
                    <button
                      type="button"
                      className="btn btn--ghost btn--small mcombo__refresh"
                      disabled={list.status === 'loading'}
                      onClick={() => {
                        fetchList(true);
                      }}
                    >
                      <Icon name="refresh" size={14} />
                      {t('modelPicker.refresh')}
                    </button>
                  </div>
                )}
                {list.status === 'error' ? (
                  <div className="mcombo__error" role="alert">
                    <span className="mcombo__error-title">
                      <Icon name="alert" size={14} />
                      {t('modelPicker.errorTitle')}
                    </span>
                    <span>{list.problem.message}</span>
                    <TechnicalDetails text={list.problem.technical} />
                    <span className="faint">{t('modelPicker.manualHint')}</span>
                  </div>
                ) : (
                  <>
                    {list.status === 'loading' && (
                      <span className="mcombo__status faint" role="status">
                        {t('modelPicker.refreshing')}
                      </span>
                    )}
                    <AutocompleteList
                      // Named for what it lists, not after the field (ui-sdk-fixes).
                      ref={ownName(t('modelPicker.listLabel'))}
                      className="mcombo__list"
                      aria-busy={list.status === 'loading'}
                    >
                      {shown.map((m) => (
                        <AutocompleteItem
                          key={m.id}
                          value={m.id}
                          label={m.id}
                          className="mcombo__opt"
                        >
                          <span className="mono mcombo__id">{m.id}</span>
                          {m.id === saved && <Chip tone="accent">{t('modelPicker.current')}</Chip>}
                          {provider !== undefined &&
                            m.kind !== 'image' &&
                            !isVerifiedMemoryModel(provider, m.id) && (
                              <span className="faint mx-model-cap">
                                {t('memory.modelUntested')}
                              </span>
                            )}
                          <span className="faint mcombo__kind">{t(KIND_LABEL[m.kind])}</span>
                        </AutocompleteItem>
                      ))}
                    </AutocompleteList>
                    {list.status === 'ready' && shown.length === 0 && (
                      <span className="mcombo__status faint">
                        {models.length === 0 ? t('modelPicker.empty') : t('modelPicker.noMatch')}
                      </span>
                    )}
                  </>
                )}
                <span className="mcombo__foot faint">
                  {builtin
                    ? t('aiServices.builtinHint')
                    : list.status === 'ready'
                      ? `${t('modelPicker.fetchedAt', { when: formatWhen(list.data.fetched_at) })} · ${
                          showAll ? t('modelPicker.loadHint') : t('modelPicker.chatOnlyHint')
                        }`
                      : t('modelPicker.loadHint')}
                </span>
              </AutocompleteContent>
            </ExitFade>
          )}
        </Autocomplete>
        <button type="submit" className="btn btn--small" disabled={busy || value.trim() === saved}>
          {t('serviceSettings.aiSaveModel')}
        </button>
      </div>
      {(notInList || unpriced) && (
        <span className="mcombo__flags">
          {notInList && (
            <span className="mcombo__flag" title={t('modelPicker.notInListHint')}>
              <Chip tone="warn">{t('modelPicker.notInList')}</Chip>
              <span className="faint">{t('modelPicker.notInListHint')}</span>
            </span>
          )}
          {unpriced && (
            <span className="mcombo__flag">
              <Chip tone="warn">{t('modelPicker.unpriced')}</Chip>
              <span className="faint">{t('modelPicker.unpricedHint')}</span>
            </span>
          )}
        </span>
      )}
      <span className="ai-set__hint faint" id={`${id}-hint`}>
        {hint}
      </span>
      {invalid && (
        <span className="ln__err" id={`${id}-error`} role="alert">
          {invalidMessage}
        </span>
      )}
    </form>
  );
}
