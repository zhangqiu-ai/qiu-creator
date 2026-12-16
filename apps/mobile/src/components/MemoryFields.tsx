import { t } from '../i18n';
import { mt, MemoryInputError, validationLabel, registrationErrorLabel } from '../i18n/memory.ts';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ApiError, formatApiError } from '../lib/client';
import { hapticSelection } from '../lib/haptics';
import { useReducedMotion } from '../lib/useReducedMotion';
import { useTheme } from '../theme/theme';
import { useSession } from '../state/session';
import { InsetRow } from './InsetGroup';
import { OptionPickerSheet } from './OptionPickerSheet';

export function confirmAction(
  title: string,
  message: string,
  accept: () => void,
  destructive = false,
) {
  Alert.alert(title, message, [
    { text: mt('cancel'), style: 'cancel' },
    { text: title, style: destructive ? 'destructive' : 'default', onPress: accept },
  ]);
}

export function Sheet({
  title,
  onClose,
  children,
  busy,
  error,
  refresh,
}: React.PropsWithChildren<{
  title: string;
  onClose: () => void;
  busy?: boolean;
  error?: string;
  refresh?: () => void;
}>) {
  const {
    theme: { colors, hairline },
  } = useTheme();
  const reduced = useReducedMotion();
  return (
    <Modal
      visible
      presentationStyle="pageSheet"
      animationType={reduced ? 'fade' : 'slide'}
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: colors.bg }}>
        <View
          style={{
            backgroundColor: colors.surface,
            borderBottomColor: colors.line,
            borderBottomWidth: hairline,
            paddingHorizontal: 16,
          }}
        >
          <View
            style={{
              alignSelf: 'center',
              marginTop: 8,
              width: 36,
              height: 5,
              borderRadius: 9999,
              borderCurve: 'continuous',
              backgroundColor: colors.border,
            }}
          />
          <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 52 }}>
            <View style={{ width: 60 }}>
              {busy ? (
                <ActivityIndicator />
              ) : refresh ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={refresh}
                  style={{ minHeight: 44, justifyContent: 'center' }}
                >
                  <Text style={{ color: colors.accent, fontSize: 16 }}>{mt('refresh')}</Text>
                </Pressable>
              ) : null}
            </View>
            <Text
              accessibilityRole="header"
              style={{
                flex: 1,
                textAlign: 'center',
                color: colors.ink,
                fontSize: 17,
                fontWeight: '600',
              }}
            >
              {title}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={onClose}
              style={{ minHeight: 44, width: 60, alignItems: 'flex-end', justifyContent: 'center' }}
            >
              <Text style={{ color: colors.accent, fontSize: 16, fontWeight: '600' }}>
                {mt('done')}
              </Text>
            </Pressable>
          </View>
          {error ? (
            <Text accessibilityRole="alert" style={{ color: colors.bad, paddingBottom: 12 }}>
              {error}
            </Text>
          ) : null}
        </View>
        <ScrollView
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            gap: 20,
            padding: 16,
            paddingBottom: 64,
            maxWidth: 680,
            width: '100%',
            alignSelf: 'center',
          }}
        >
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function Note({ children, strong = false }: React.PropsWithChildren<{ strong?: boolean }>) {
  const {
    theme: { colors },
  } = useTheme();
  return (
    <Text
      selectable
      style={{
        paddingHorizontal: 16,
        paddingVertical: 8,
        fontSize: strong ? 16 : 14,
        color: strong ? colors.ink : colors.ink2,
        fontVariant: ['tabular-nums'],
      }}
    >
      {children}
    </Text>
  );
}

export function Field({
  label,
  value,
  onChange,
  placeholder,
  multiline = false,
  limit = 2000,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  multiline?: boolean;
  limit?: number;
}) {
  const {
    theme: { colors, hairline },
  } = useTheme();
  return (
    <View
      style={{
        paddingHorizontal: 16,
        paddingTop: 12,
        borderBottomWidth: hairline,
        borderBottomColor: colors.line,
      }}
    >
      <Text style={{ fontSize: 13, color: colors.ink2 }}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholder={placeholder}
        value={value}
        onChangeText={onChange}
        multiline={multiline}
        maxLength={limit}
        autoCapitalize="none"
        autoCorrect={false}
        placeholderTextColor={colors.ink3}
        style={{
          minHeight: 44,
          maxHeight: 180,
          fontSize: 16,
          color: colors.ink,
          fontVariant: ['tabular-nums'],
        }}
      />
    </View>
  );
}

export function Choices<T extends string>({
  title,
  options,
  value,
  onChange,
}: {
  title: string;
  options: Partial<Record<T, string>>;
  value: T | T[];
  onChange: (v: T) => void;
}) {
  const {
    theme: { colors },
  } = useTheme();
  return (
    <View style={{ gap: 4, paddingHorizontal: 12, paddingVertical: 8 }}>
      <Text style={{ fontSize: 13, color: colors.ink2, paddingLeft: 4 }}>{title}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
        {(Object.keys(options) as T[]).map((k) => {
          const selected = Array.isArray(value) ? value.includes(k) : value === k;
          return (
            <Pressable
              key={k}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => {
                hapticSelection();
                onChange(k);
              }}
              style={{ minHeight: 44, minWidth: 44, justifyContent: 'center' }}
            >
              <Text
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 9999,
                  borderCurve: 'continuous',
                  overflow: 'hidden',
                  fontSize: 15,
                  fontWeight: '500',
                  textAlign: 'center',
                  color: selected ? colors.surface : colors.ink,
                  backgroundColor: selected ? colors.ink : colors.fill,
                }}
              >
                {options[k]}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function PickOne({
  title,
  items,
  selected,
  onChange,
  empty = mt('unspecified'),
}: {
  title: string;
  items: { id: string; name: string }[];
  selected?: string;
  onChange: (id?: string) => void;
  empty?: string;
}) {
  const [open, setOpen] = useState(false);
  const name = items.find((i) => i.id === selected)?.name;
  const subtitle = selected ? (name ?? mt('reselect')) : empty;
  return (
    <>
      <InsetRow
        title={title}
        subtitle={subtitle}
        accessibilityLabel={title + ' · ' + subtitle}
        chevron
        isLast
        onPress={() => {
          setOpen(true);
        }}
      />
      {open && (
        <OptionPickerSheet
          visible
          title={title}
          options={[
            { value: '', label: empty },
            ...items.map((i) => ({ value: i.id, label: i.name })),
          ]}
          value={selected ?? ''}
          onSelect={(id) => {
            onChange(id || undefined);
          }}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

export function ProjectChoice({
  selected,
  onChange,
  workId,
}: {
  selected?: string;
  onChange: (id?: string) => void;
  workId?: string;
}) {
  const { client } = useSession();
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    setProjects([]);
    setError(false);
    void Promise.all([client.projects.list(), workId ? client.works.get(workId) : null])
      .then(([list, work]) => {
        if (live)
          setProjects(
            list.items.filter((p) => !p.archived && (!work || work.project_ids?.includes(p.id))),
          );
      })
      .catch(() => {
        if (live) setError(true);
      });
    return () => {
      live = false;
    };
  }, [client, workId, retry]);
  return (
    <>
      <PickOne
        title={mt('memoryProject')}
        items={projects}
        selected={selected}
        onChange={onChange}
      />
      {error && (
        <InsetRow
          title={mt('projectError')}
          onPress={() => {
            setRetry((x) => x + 1);
          }}
          isLast
        />
      )}
    </>
  );
}

function failureText(error: unknown) {
  if (error instanceof MemoryInputError) return mt(error.key);
  if (error instanceof ApiError) {
    if (error.status === 409) return mt('conflict');
    if (error.code === 'validation_error') {
      return (
        validationLabel(error.body?.error.message ?? error.message) ?? t('errors.validation_error')
      );
    }
    if (error.status >= 500) return t('common.unknownError');
    return formatApiError(error);
  }
  const registration = registrationErrorLabel(error);
  if (registration) return registration;
  const message = formatApiError(error);
  return error instanceof Error && error.message === message ? t('common.unknownError') : message;
}

export function useMacState<State, Action>(api: {
  list: () => Promise<State>;
  apply: (a: Action) => Promise<State>;
}) {
  const [data, setData] = useState<State>();
  const [failure, setFailure] = useState<{ error: unknown }>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const run = useCallback(
    async (operation: () => Promise<State>) => {
      if (pending.current) return false;
      pending.current = true;
      setBusy(true);
      setFailure(undefined);
      try {
        setData(await operation());
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          setData(undefined);
          try {
            setData(await api.list());
          } catch {
            /* Keep stale data hidden. */
          }
        }
        setFailure({ error: err });
        return false;
      } finally {
        pending.current = false;
        setBusy(false);
      }
    },
    [api],
  );
  const refresh = useCallback(() => {
    void run(api.list);
  }, [api, run]);
  useEffect(refresh, [refresh]);
  const error = failure ? failureText(failure.error) : '';
  return {
    data,
    run,
    apply: (a: Action) => run(() => api.apply(a)),
    sheet: { error, busy, refresh },
  };
}

export function WorkChoice({
  selected,
  onChange,
}: {
  selected?: string;
  onChange: (id?: string) => void;
}) {
  const { client } = useSession();
  const [query, setQuery] = useState('');
  const [works, setWorks] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      void client.works
        .list({ q: query.trim() || undefined, limit: 40 })
        .then(({ items }) => {
          if (live) {
            setError(false);
            setWorks(items.map((w) => ({ id: w.id, name: w.title })));
          }
        })
        .catch(() => {
          if (live) setError(true);
        });
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, client]);
  return (
    <>
      <Field
        label={mt('search')}
        placeholder={mt('searchHint')}
        value={query}
        onChange={(s) => {
          setQuery(s);
          onChange();
        }}
      />
      {error ? (
        <Note>{mt('workError')}</Note>
      ) : (
        <PickOne
          title={mt('work')}
          items={works.map((w) => ({ ...w, name: w.name || mt('untitled') }))}
          selected={selected}
          onChange={onChange}
        />
      )}
    </>
  );
}
