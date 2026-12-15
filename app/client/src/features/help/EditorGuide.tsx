import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Brandmark, ThemeToggle } from '../../components/ui';
import { EXPORT_APPS, faqById } from '../../lib/faq';
import { FaqBody } from './Answers';

/**
 * How to export a timeline, for the editor it is sent to: no account and no
 * sign-in, and nothing from the library on it. `?app=` opens it at one app.
 */
export function EditorGuide() {
  const [params, setParams] = useSearchParams();
  const [app, setApp] = useState(() => faqById(params.get('app')) ?? EXPORT_APPS[0]);
  const general = faqById('export-timeline');
  const rules = faqById('export-rules');
  useEffect(() => {
    const before = document.title;
    document.title = 'How to export your timeline';
    return () => { document.title = before; };
  }, []);

  return (
    <div className="plain-page">
      <div className="theme-toggle-float"><ThemeToggle /></div>
      <div className="editor-guide stack-4">
        <Brandmark size="lg" />
        <div>
          <h1 className="t-display">How to export your timeline</h1>
          <p className="t-body">
            Along with the finished video, please send the timeline it was made from. It is a small file your editing
            app makes in a few clicks, and it tells us which clips you used.
          </p>
        </div>

        <section className="panel">
          <div className="panel-head"><h2 className="t-h3">Your editing app</h2></div>
          <div className="panel-body stack-3">
            <div className="wrap-gap" role="tablist" aria-label="Editing app">
              {EXPORT_APPS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  role="tab"
                  aria-selected={a.id === app.id}
                  className={`chip ${a.id === app.id ? 'on' : ''}`}
                  onClick={() => { setApp(a); setParams({ app: a.id }, { replace: true }); }}
                >
                  {a.app}
                </button>
              ))}
            </div>
            <FaqBody item={app} />
          </div>
        </section>

        {general && (
          <section className="panel">
            <div className="panel-head"><h2 className="t-h3">Sending it back</h2></div>
            <div className="panel-body"><FaqBody item={{ ...general, steps: general.steps?.map((s) => s.replace(' are below', ' are above')) }} /></div>
          </section>
        )}
        {rules && (
          <section className="panel">
            <div className="panel-head"><h2 className="t-h3">So every clip is counted</h2></div>
            <div className="panel-body"><FaqBody item={rules} /></div>
          </section>
        )}
      </div>
    </div>
  );
}
