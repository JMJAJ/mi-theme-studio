import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { LANGUAGES, languageName, languagesOf, PER_LANGUAGE } from '../../lib/languages';
import type { LocalizedText } from '../../lib/types';
import * as A from '../../state/actions';

const LABELS: Record<(typeof PER_LANGUAGE)[number], string> = { title: 'Title', designer: 'Designer', author: 'Author', description: 'Description' };

function Text({ field, locale, value: initial, plain }: { field: (typeof PER_LANGUAGE)[number]; locale: string; value: string; plain: string }) {
  const [value, setValue] = useState(initial);
  useEffect(() => setValue(initial), [initial]);
  const commit = () => {
    if (value !== initial) void A.updateMetadata([], `${LABELS[field]} in ${languageName(locale)}`, [{ field, locale, value }]);
  };
  const id = `lang-${locale}-${field}`;
  const shared = { id, value, placeholder: plain, onBlur: commit };
  const long = field === 'description';
  return (
    <div className={`field ${long ? 'wide' : ''}`}>
      <label htmlFor={id}>{LABELS[field]}</label>
      {long ? (
        <textarea {...shared} className="textarea" rows={3} onChange={(e) => setValue(e.target.value)} />
      ) : (
        <input
          {...shared}
          className="input"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') setValue(initial);
          }}
        />
      )}
      {!value.trim() && <span className="field-hint">{plain ? 'Empty: the text above is shown.' : 'Empty, and so is the text above.'}</span>}
    </div>
  );
}

/** Names and descriptions for phones set to one language. */
export function ThemeLanguages({ texts, plain }: { texts: LocalizedText[]; plain: Map<string, string> }) {
  const present = languagesOf(texts);
  const [picked, setPicked] = useState<string | null>(null);
  // A language just added has no text yet, so the file does not know it.
  const [added, setAdded] = useState<string[]>([]);
  const all = [...present, ...added.filter((l) => !present.includes(l))];
  const locale = picked && all.includes(picked) ? picked : (all[0] ?? null);
  const own = (field: string) => texts.find((t) => t.locale === locale && t.field === field)?.value ?? '';
  const rest = LANGUAGES.filter((l) => !all.includes(l));

  const remove = async (gone: string) => {
    const filled = texts.filter((t) => t.locale === gone);
    if (filled.length && !(await A.updateMetadata([], `Remove ${languageName(gone)}`, filled.map((t) => ({ ...t, value: '' }))))) return;
    setAdded((list) => list.filter((l) => l !== gone));
    setPicked(null);
  };

  return (
    <div className="section" id="theme-languages">
      <div className="section-head">
        <h2>Languages</h2>
        <span className="muted">Shown instead of the texts above on phones set to that language</span>
      </div>
      <div className="lang-bar">
        {all.map((l) => (
          <button key={l} className="chip" aria-pressed={l === locale} title={l} onClick={() => setPicked(l)}>
            {languageName(l)}
          </button>
        ))}
        <label className="lang-add">
          <Plus />
          <select
            className="select"
            aria-label="Add a language"
            value=""
            onChange={(e) => {
              const l = e.target.value;
              setAdded((list) => [...list, l]);
              setPicked(l);
            }}
          >
            <option value="" disabled>
              Add a language
            </option>
            {rest.map((l) => (
              <option key={l} value={l}>
                {languageName(l)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {locale && (
        <>
          <div className="form-grid">
            {PER_LANGUAGE.map((field) => (
              <Text key={`${locale}-${field}`} field={field} locale={locale} value={own(field)} plain={plain.get(field) ?? ''} />
            ))}
          </div>
          <button className="btn btn-sm lang-remove" onClick={() => void remove(locale)}>
            <Trash2 /> Remove {languageName(locale)}
          </button>
        </>
      )}
    </div>
  );
}
