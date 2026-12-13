import { defineMessages, formatMessage, type MessageParams } from '@qiu-creator/i18n';
import { currentLocale } from '../i18n.js';
import catalog from './messages.json';

const messages = defineMessages(catalog);

export function m(key: keyof typeof catalog.en, params?: MessageParams) {
  const locale = currentLocale();
  return formatMessage(locale, messages[locale][key], params);
}

export function term(value: string) {
  if (value === 'cooldown') return m('cooling');
  return Object.hasOwn(catalog.en, value) ? m(value as keyof typeof catalog.en) : m('other');
}

export function displayText(value: string) {
  return value.replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/giu, '').trim();
}
