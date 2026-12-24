import { describe, expect, it } from 'vitest';
import { LANGUAGES, languageName, languagesOf, overrides } from './languages';

const text = (field: string, locale: string, value: string) => ({ field, locale, value });

describe('theme languages', () => {
  it('names every language it offers', () => {
    for (const code of LANGUAGES) expect(languageName(code)).toMatch(/^[A-Z].* \(.+\)$/);
    expect(languageName('zh_CN')).toBe('Chinese (China)');
    expect(languageName('in_ID')).toBe('Indonesian (Indonesia)');
    expect(languageName('not a code')).toBe('not a code');
  });

  it('lists the languages of a theme once, English first', () => {
    expect(languagesOf([text('title', 'zh_CN', 'a'), text('title', 'en_US', 'b'), text('author', 'zh_CN', 'c')])).toEqual(['en_US', 'zh_CN']);
    expect(languagesOf([])).toEqual([]);
  });

  it('says where a language shows something else', () => {
    const texts = [text('title', 'en_US', 'Lantern'), text('title', 'zh_CN', '灯'), text('title', 'zh_TW', '灯 '), text('author', 'en_US', 'Jx')];
    expect(overrides(texts, 'title', 'Lantern')).toEqual([{ text: '灯', locales: ['zh_CN', 'zh_TW'] }]);
    expect(overrides(texts, 'title', '')).toHaveLength(2);
    expect(overrides(texts, 'description', '')).toEqual([]);
  });
});
