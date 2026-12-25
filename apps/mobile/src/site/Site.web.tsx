import { useRouter } from 'expo-router';
import { CSSProperties, useEffect, useRef, useState } from 'react';
import { language, switchLanguage, t } from '../i18n';
import { color, fonts } from '../theme';
import './site.css';
import { sports } from './sports';
import { Wheel } from './Wheel.web';

const NAME = 'Titian Academy';
const photo = (id: string, small = false) => `/site/${id}${small ? '-small' : ''}.webp`;
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const paints = [color.court, color.deep, color.night];
const vars = {
  '--night': color.night, '--deep': color.deep, '--court': color.court, '--tint': color.tint, '--ink': color.ink,
  '--regular': fonts.regular, '--strong': fonts.strong, '--heavy': fonts.heavy,
} as CSSProperties;

/** The academy's public page: a wheel of its sports, then a part for each. The system is behind "Sign in". */
export function Site() {
  const router = useRouter();
  const [active, setActive] = useState(0);
  const [entering, setEntering] = useState<{ sport: number; x: number; y: number } | null>(null);
  const page = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  const signIn = () => router.push({ pathname: '/sign-in', params: { academy: process.env.EXPO_PUBLIC_SITE_ACADEMY } });

  useEffect(() => { document.title = NAME; }, []);
  // The wheel shows itself once around, and stops for good as soon as somebody takes over.
  useEffect(() => {
    if (still()) return;
    let turn = 0;
    const timer = setInterval(() => {
      if (touched.current || ++turn > sports.length) return clearInterval(timer);
      setActive(turn % sports.length);
    }, 1900);
    return () => clearInterval(timer);
  }, []);

  const choose = (sport: number) => { touched.current = true; setActive(sport); };
  const show = (sport: number, smooth = false) => {
    const part = document.getElementById(sports[sport]!.id)!;
    // Parts stick to the top and cover each other, so where one is on screen is not where it starts.
    const list = part.parentElement!;
    const top = list.offsetTop + [...list.children].slice(0, sport).reduce((sum, el) => sum + (el as HTMLElement).offsetHeight, 0);
    page.current!.scrollTo({ top, behavior: smooth && !still() ? 'smooth' : 'instant' });
    part.querySelector('h2')!.focus({ preventScroll: true });
  };
  const enter = (sport: number, x: number, y: number) => {
    if (entering) return;
    choose(sport);
    if (still()) return show(sport);
    setEntering({ sport, x, y });
  };

  return (
    <div ref={page} className="site" style={vars}>
      <header className="site-top">
        <strong>{NAME}</strong>
        <nav aria-label={t.site.menu}>
          <button type="button" data-paint="1" className="site-link site-sports-link" onClick={() => show(0, true)}>{t.sports}</button>
          <button type="button" data-paint="1" className="site-link" onClick={switchLanguage}>{t.otherLanguage}</button>
          <button type="button" data-paint="1" className="site-button" onClick={signIn}>{t.signIn}</button>
        </nav>
      </header>
      <main>
        <section className="site-hero">
          <div className="site-behind" aria-hidden="true">
            {sports.map((s, i) => <img key={s.id} src={photo(s.id, true)} alt="" className={i === active ? 'on' : ''} />)}
          </div>
          <h1>{t.site.title}</h1>
          <Wheel active={active} onChoose={choose} onEnter={enter} photo={(id) => photo(id, true)} />
          <div className="site-now">
            <p className="site-now-name">{t.site.sports[sports[active]!.id].name}</p>
            <p>{t.site.sports[sports[active]!.id].line}</p>
            <p className="site-hint"><span className="site-mouse">{t.site.hintMouse}</span><span className="site-finger">{t.site.hintFinger}</span></p>
          </div>
        </section>
        <div className="site-sports">
          {sports.map(({ id, ages }, i) => {
            const words = t.site.sports[id];
            return (
              <section key={id} id={id} className="site-sport" style={{ backgroundColor: paints[i % paints.length] }} aria-labelledby={`${id}-name`}>
                <div className="site-words">
                  <h2 id={`${id}-name`} tabIndex={-1}>{words.name}</h2>
                  <p className="site-line">{words.line}</p>
                  <dl>
                    <div><dt>{t.site.agesLabel}</dt><dd>{t.ages(...ages)}</dd></div>
                    <div><dt>{t.site.placeLabel}</dt><dd>{words.place}</dd></div>
                  </dl>
                </div>
                <img src={photo(id)} alt={words.photo} loading="lazy" />
              </section>
            );
          })}
        </div>
        <section className="site-in">
          <h2>{t.site.membersTitle}</h2>
          <p>{t.site.membersText}</p>
          <button type="button" className="site-button site-button-blue" onClick={signIn}>{t.signIn}</button>
        </section>
      </main>
      <footer className="site-foot"><span>{NAME}</span></footer>
      {entering && (
        <div className="site-enter" aria-hidden="true" style={{ '--x': `${entering.x}px`, '--y': `${entering.y}px`, backgroundColor: paints[entering.sport % paints.length] } as CSSProperties}
          onAnimationEnd={(e) => { if (e.animationName === 'site-open') show(entering.sport); else if (e.animationName === 'site-leave') setEntering(null); }}>
          <img src={photo(sports[entering.sport]!.id)} alt="" />
        </div>
      )}
    </div>
  );
}
