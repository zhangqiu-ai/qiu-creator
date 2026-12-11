import type { SFSymbol } from 'expo-symbols';
import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useTheme } from '../theme/theme';
import { SymbolIcon } from './SymbolIcon';

export interface InsetFooterProps {
  children: React.ReactNode;
  style?: StyleProp<TextStyle>;
}

/**
 * Footnote caption rendered outside and below an `InsetSection` card, matching
 * Apple `UITableView.Style.insetGrouped` / Shadowrocket section footers.
 */
export function InsetFooter({ children, style }: InsetFooterProps): React.JSX.Element {
  const { theme } = useTheme();
  return <Text style={[styles.footerText, { color: theme.colors.ink3 }, style]}>{children}</Text>;
}

export interface InsetSectionProps {
  /** Optional muted section header rendered above the card (`13pt`, `paddingLeft: 18`). */
  title?: string;
  /** Optional muted section footer rendered below the card (`12.5pt`, `paddingHorizontal: 18`). */
  footer?: string;
  style?: StyleProp<ViewStyle>;
  cardStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * Shadowrocket / Apple `UITableView.Style.insetGrouped` card section:
 * borderless continuous-corner (`22pt`) surface card (`#FFFFFF` light / `#1C1C1E` dark)
 * with optional muted header and outside footer.
 */
export function InsetSection({
  title,
  footer,
  style,
  cardStyle,
  children,
}: InsetSectionProps): React.JSX.Element {
  const { theme } = useTheme();
  return (
    <View style={[styles.section, style]}>
      {title !== undefined && title !== '' ? (
        <Text style={[styles.sectionTitle, { color: theme.colors.ink2 }]} numberOfLines={1}>
          {title}
        </Text>
      ) : null}
      <View
        style={[
          styles.card,
          {
            backgroundColor: theme.colors.surface,
          },
          cardStyle,
        ]}
      >
        {children}
      </View>
      {footer !== undefined && footer !== '' ? <InsetFooter>{footer}</InsetFooter> : null}
    </View>
  );
}

export interface InsetRowProps {
  /** Optional SF Symbol rendered inside a fixed `28pt` left slot (default `20pt`, `colors.accent`). */
  icon?: SFSymbol;
  /** Override tint color for the left SF Symbol icon. */
  iconColor?: string;
  /** Override size for the left SF Symbol icon. Defaults to `20`. */
  iconSize?: number;
  /** Primary single-line row title (`16.5pt`). */
  title: string;
  /** Optional single-line muted subtitle beneath the title. */
  subtitle?: string;
  /** Right-aligned muted value rendered with `tabular-nums`. */
  value?: string;
  /** Optional custom trailing accessory (e.g. `Switch`, badge, spinner). */
  right?: React.ReactNode;
  /** Renders a subtle `13pt` `chevron.right` disclosure indicator at the trailing edge. */
  chevron?: boolean;
  /** Renders title and icon in destructive semantic red (`colors.bad`). */
  destructive?: boolean;
  /** Disables row interaction and dims content slightly. */
  disabled?: boolean;
  /** Omits the bottom hairline separator when `true`. */
  isLast?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
  testID?: string;
}

/**
 * Shadowrocket / Apple `UITableView.Style.insetGrouped` row:
 * - `minHeight: 48`, `paddingHorizontal: 16`
 * - Optional fixed `28pt` left SF Symbol icon slot
 * - Divider inset `marginLeft: 56` (with icon) or `16` (without icon) so hairlines never cross icons
 * - Instant native `systemFill` highlight on press (never Web-style opacity fade)
 */
export function InsetRow({
  icon,
  iconColor,
  iconSize = 20,
  title,
  subtitle,
  value,
  right,
  chevron = false,
  destructive = false,
  disabled = false,
  isLast = false,
  onPress,
  accessibilityLabel,
  testID,
}: InsetRowProps): React.JSX.Element {
  const { theme } = useTheme();
  const { colors, hairline } = theme;

  const resolvedIconColor = destructive ? colors.bad : (iconColor ?? colors.accent);
  const resolvedTitleColor = destructive ? colors.bad : colors.ink;
  const dividerMarginLeft = icon !== undefined ? 56 : 16;

  const content = (
    <View style={[styles.rowInner, disabled && styles.rowDisabled]}>
      {icon !== undefined ? (
        <View style={styles.iconSlot}>
          <SymbolIcon name={icon} size={iconSize} color={resolvedIconColor} weight="regular" />
        </View>
      ) : null}

      <View style={styles.titleBlock}>
        <Text style={[styles.title, { color: resolvedTitleColor }]} numberOfLines={1}>
          {title}
        </Text>
        {subtitle !== undefined && subtitle !== '' ? (
          <Text style={[styles.subtitle, { color: colors.ink3 }]} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>

      <View style={styles.trailing}>
        {value !== undefined && value !== '' ? (
          <Text style={[styles.value, { color: colors.ink2 }]} numberOfLines={1}>
            {value}
          </Text>
        ) : null}
        {right}
        {chevron ? (
          <SymbolIcon
            name="chevron.right"
            size={13}
            color={colors.ink3}
            weight="semibold"
            style={styles.chevron}
          />
        ) : null}
      </View>
    </View>
  );

  return (
    <View>
      {onPress !== undefined ? (
        <Pressable
          onPress={onPress}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel ?? title}
          accessibilityState={{ disabled }}
          testID={testID}
          style={({ pressed }) => [
            styles.rowContainer,
            {
              backgroundColor: pressed && !disabled ? colors.fill : 'transparent',
            },
          ]}
        >
          {content}
        </Pressable>
      ) : (
        <View style={styles.rowContainer} testID={testID}>
          {content}
        </View>
      )}

      {!isLast ? (
        <View
          style={[
            styles.divider,
            {
              height: hairline,
              marginLeft: dividerMarginLeft,
              backgroundColor: colors.border,
            },
          ]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    width: '100%',
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '400',
    letterSpacing: 0.15,
    paddingLeft: 18,
    paddingBottom: 7,
    textTransform: 'uppercase',
  },
  card: {
    borderRadius: 22,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  footerText: {
    fontSize: 12.5,
    lineHeight: 17,
    paddingHorizontal: 18,
    paddingTop: 7,
  },
  rowContainer: {
    minHeight: 48,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  rowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
  },
  rowDisabled: {
    opacity: 0.45,
  },
  iconSlot: {
    width: 28,
    marginRight: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleBlock: {
    flex: 1,
    justifyContent: 'center',
    paddingRight: 10,
  },
  title: {
    fontSize: 16.5,
    fontWeight: '400',
    letterSpacing: -0.2,
  },
  subtitle: {
    fontSize: 12.5,
    marginTop: 2,
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '52%',
  },
  value: {
    fontSize: 15.5,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    flexShrink: 1,
  },
  chevron: {
    marginLeft: 2,
  },
  divider: {
    width: 'auto',
  },
});
