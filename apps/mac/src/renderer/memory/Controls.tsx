import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select';
import { useContext, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Dialog } from '../Dialog.js';
import { Icon } from '../Icon.js';
import { ProjectsContext } from '../ProjectTags.js';
import { t } from '../i18n.js';
import './memory.css';

export function useProjects() {
  const store = useContext(ProjectsContext);
  return (
    useSyncExternalStore(
      store?.subscribe ?? (() => () => undefined),
      store?.getSnapshot ?? (() => null),
    )?.projects ?? []
  );
}

export function Choice<T extends string>({
  label,
  value,
  items,
  onChange,
  disabled,
}: {
  label: string;
  value: T;
  items: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        const item = items.find(([key]) => key === next);
        if (item) onChange(item[0]);
      }}
    >
      <SelectTrigger className="btn btn--small mem-choice" aria-label={label}>
        <SelectValue />
        <Icon name="chevronDown" size={12} />
      </SelectTrigger>
      <SelectContent className="pop mem-options" align="start" sideOffset={4}>
        {items.map(([key, title]) => (
          <SelectItem key={key} value={key} label={title} className="pop__item">
            <span>{title}</span>
            <SelectItemIndicator>
              <Icon name="check" size={14} />
            </SelectItemIndicator>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function Details({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Collapsible className="mem-details">
      <CollapsibleTrigger className="btn btn--ghost btn--small">
        <Icon name="chevronRight" size={12} />
        {label}
      </CollapsibleTrigger>
      <CollapsiblePanel>{children}</CollapsiblePanel>
    </Collapsible>
  );
}

export function Confirm({
  label,
  title,
  confirmLabel,
  text,
  run,
  disabled,
  triggerClass = 'btn btn--small btn--danger',
}: {
  label: string;
  title?: string;
  confirmLabel?: string;
  text: ReactNode;
  run: () => Promise<boolean>;
  disabled: boolean;
  triggerClass?: string;
}) {
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
  };
  return (
    <>
      <Button
        className={triggerClass}
        disabled={disabled}
        onClick={() => {
          setOpen(true);
        }}
      >
        {label}
      </Button>
      {open && (
        <Dialog
          title={title ?? label}
          onClose={close}
          closable={!disabled}
          footer={
            <>
              <Button className="btn" disabled={disabled} onClick={close}>
                {t('common.cancel')}
              </Button>
              <Button
                className="btn btn--danger-solid"
                disabled={disabled}
                onClick={async () => {
                  close();
                  await run();
                }}
              >
                {confirmLabel ?? t('common.confirm')}
              </Button>
            </>
          }
        >
          {text}
        </Dialog>
      )}
    </>
  );
}
