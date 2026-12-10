import en from './en.json' with { type: 'json' };
import tr from './tr.json' with { type: 'json' };
import type { PublicLocale } from '../types.js';

export type PublicDictionary = typeof en;

export const publicDictionaries: Record<PublicLocale, PublicDictionary> = {
  en,
  tr,
};

export function getPublicDictionary(locale: PublicLocale | string | undefined): PublicDictionary {
  if (locale === 'tr') {
    return publicDictionaries.tr;
  }
  return publicDictionaries.en;
}
