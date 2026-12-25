import { PointerEvent, useRef } from 'react';
import { t } from '../i18n';
import { sports } from './sports';

const R = 480;
const HUB = 92;
const SLICE = 360 / sports.length;
/** Clockwise from the top, in degrees, to a point `far` from the middle of the 1000 by 1000 drawing. */
const at = (degrees: number, far: number) => {
  const a = ((degrees - 90) * Math.PI) / 180;
  return [500 + far * Math.cos(a), 500 + far * Math.sin(a)] as const;
};
const wedge = (i: number) => {
  const [from, to] = [(i - 0.5) * SLICE, (i + 0.5) * SLICE];
  return `M${at(from, HUB)} L${at(from, R)} A${R} ${R} 0 0 1 ${at(to, R)} L${at(to, HUB)} A${HUB} ${HUB} 0 0 0 ${at(from, HUB)}Z`;
};

interface Props {
  active: number;
  onChoose: (sport: number) => void;
  /** With the point on the screen it was entered from. */
  onEnter: (sport: number, x: number, y: number) => void;
  photo: (id: string) => string;
}

/**
 * Seven sports in a circle. A mouse shows one by moving over it and opens it with a click. A finger goes around the circle, and the
 * sport it is on when it lets go opens; letting go in the middle or outside opens nothing. With the keyboard they are seven buttons.
 */
export function Wheel({ active, onChoose, onEnter, photo }: Props) {
  const wheel = useRef<HTMLDivElement>(null);
  // The needle takes the short way round, also from the last sport to the first.
  const needle = useRef(0);
  needle.current += ((((active * SLICE - needle.current) % 360) + 540) % 360) - 180;

  /** The sport under a point, or null in the middle and outside. */
  const under = (e: PointerEvent) => {
    const box = wheel.current!.getBoundingClientRect();
    const [x, y] = [e.clientX - box.left - box.width / 2, e.clientY - box.top - box.height / 2];
    const far = (Math.hypot(x, y) / box.width) * 1000;
    if (far < HUB || far > R + 40) return null;
    return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 450) / SLICE) % sports.length;
  };
  const move = (e: PointerEvent) => {
    const sport = under(e);
    if (sport === null || sport === active) return;
    if (e.pointerType !== 'mouse') navigator.vibrate?.(8);
    onChoose(sport);
  };

  return (
    <div ref={wheel} className="wheel" onPointerMove={move} onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => { if (e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); move(e); } }}
      onPointerUp={(e) => { const sport = under(e); if (e.button === 0 && sport !== null) onEnter(sport, e.clientX, e.clientY); }}>
      <svg viewBox="0 0 1000 1000" aria-hidden="true">
        <defs>{sports.map(({ id }, i) => <clipPath key={id} id={`wedge-${id}`}><path d={wedge(i)} /></clipPath>)}</defs>
        <circle className="wheel-ring" cx="500" cy="500" r="494" />
        {sports.map(({ id }, i) => {
          const [x, y] = at(i * SLICE, 290);
          const [dx, dy] = at(i * SLICE, 16);
          return (
            <g key={id} className={i === active ? 'wedge on' : 'wedge'} style={i === active ? { transform: `translate(${dx - 500}px, ${dy - 500}px)` } : undefined}>
              <g clipPath={`url(#wedge-${id})`}>
                <image href={photo(id)} x={x - 255} y={y - 255} width="510" height="510" preserveAspectRatio="xMidYMid slice" />
                <path className="wedge-paint" d={wedge(i)} />
              </g>
              <path className="wedge-line" d={wedge(i)} />
            </g>
          );
        })}
        {[210, 330].map((r) => <circle key={r} className="wheel-line" cx="500" cy="500" r={r} />)}
        <circle className="wheel-hub" cx="500" cy="500" r={HUB - 14} />
        <path className="wheel-needle" d="M500 436 L522 480 H478Z" style={{ transform: `rotate(${needle.current}deg)` }} />
      </svg>
      <div role="group" aria-label={t.sports}>
        {sports.map(({ id }, i) => {
          const [x, y] = at(i * SLICE, i === active ? 346 : 330);
          return (
            <button key={id} type="button" data-paint="1" className={i === active ? 'on' : ''} style={{ left: `${x / 10}%`, top: `${y / 10}%` }} onFocus={() => onChoose(i)}
              onClick={(e) => { if (e.detail !== 0) return; // a press is handled by the circle; this is the keyboard
                const box = e.currentTarget.getBoundingClientRect(); onEnter(i, box.left + box.width / 2, box.top + box.height / 2); }}>
              {t.site.sports[id].name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
