import { Href, Link, useLocalSearchParams, usePathname, useRouter } from 'expo-router';
import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Page } from './api';
import { rtl, t } from './i18n';
import { color, end as ending, fonts, measure, paintOf, pill, radius, space, type } from './theme';
import { Button, Choice, Field, Problem, Tag, Title, Tone } from './ui';

/**
 * Loads when the key changes. An answer to an earlier question never replaces a later one.
 * `live` also loads when the person comes back to the app, for what goes out of date by itself. Not for a form that is open:
 * it would take over the newer version, and its save could then erase that change unseen.
 */
export function useLoad<T>(load: () => Promise<T>, key = '', live = false) {
  const [data, setData] = useState<T | null>(null);
  const [problem, setProblem] = useState('');
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const turn = ++latest.current;
    try {
      const found = await load();
      if (turn === latest.current) { setData(found); setProblem(''); }
    } catch (error) {
      if (turn === latest.current) setProblem((error as Error).message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => { void reload(); return () => { latest.current++; }; }, [reload]);
  useEffect(() => {
    if (!live) return;
    const back = AppState.addEventListener('change', (state) => { if (state === 'active') void reload(); });
    return () => back.remove();
  }, [live, reload]);
  return { data, problem, reload };
}

/** A long list, newest first, that grows by a page at a time. Coming back to the app starts it again from the newest. */
export function usePages<T extends { id: string }>(load: (before?: string) => Promise<Page<T>>) {
  const first = useLoad(() => load(), '', true);
  const [older, setOlder] = useState<Page<T>>({ items: [], more: false });
  const adding = useAction();
  const { data } = first;
  useEffect(() => { if (data) setOlder({ items: [], more: data.more }); }, [data]);
  const items = data && [...data.items, ...older.items];
  const showOlder = () => void adding.run(async () => {
    const next = await load(items!.at(-1)!.id);
    setOlder((now) => ({ items: [...now.items, ...next.items], more: next.more }));
  });
  const end = <>{adding.problem ? <Problem>{adding.problem}</Problem> : null}{older.more && <Button quiet busy={adding.busy} label={t.older} onPress={showOlder} />}</>;
  return { ...first, items, end };
}

/** Runs one change at a time and keeps the reason when it is refused. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const running = useRef(false);
  const run = async (work: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setProblem('');
    try { await work(); } catch (error) { setProblem((error as Error).message); }
    running.current = false;
    setBusy(false);
  };
  return { busy, problem, setProblem, run };
}

/** The column that inner pages keep to, the width from which `Nav` stands beside them, and how wide it is. */
export const PAGE = measure + space.l * 2;
export const BAR = 1100;
export const RAIL = 272;

/** `back` is where to go when there is no history, or what to do instead of leaving, such as closing an open form. */
export function PageTitle({ title, detail, back }: { title: string; detail?: string; back: Href | (() => void) }) {
  const router = useRouter();
  const path = usePathname();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // The paint runs from edge to edge, while its words line up with the column under it.
  const railed = width >= BAR;
  const side = Math.max(space.l, ((railed ? width - RAIL : width) - PAGE) / 2 + space.l);
  return (
    <View style={[styles.band, { backgroundColor: paintOf(path), marginHorizontal: -side, paddingHorizontal: side, paddingTop: railed ? space.l : insets.top + space.s }]}>
      <Button quiet light label={t.back} onPress={() => (typeof back === 'function' ? back() : router.canGoBack() ? router.back() : router.replace(back))} />
      <Title light>{title}</Title>
      {detail ? <Text style={styles.bandDetail}>{detail}</Text> : null}
    </View>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={type.heading}>{title}</Text>
      {children}
    </View>
  );
}

interface RowProps { title: string; detail?: string | null; side?: string; /** Shows `side` as a coloured label. */ tone?: Tone; href?: Href; onPress?: () => void; actions?: ReactNode; end?: ReactNode }

export function Row({ title, detail, side, tone, href, onPress, actions, end }: RowProps) {
  const [lit, setLit] = useState(false);
  const light = { onHoverIn: () => setLit(true), onHoverOut: () => setLit(false), onPressIn: () => setLit(true), onPressOut: () => setLit(false) };
  // Link drops a style that is a function, so this one is plain.
  const style = StyleSheet.flatten([styles.row, lit && styles.lit]);
  const inside = (
    <>
      <View style={styles.grow}>
        <Text style={[type.body, (href || onPress) && styles.strong]}>{title}</Text>
        {detail ? <Text style={type.small}>{detail}</Text> : null}
      </View>
      {side ? tone ? <Tag label={side} tone={tone} /> : <Text style={type.small}>{side}</Text> : null}
      {end || null}
      {href ? <View style={styles.chevron} /> : null}
    </>
  );
  return (
    <View style={styles.line}>
      {href ? <Link href={href} asChild><Pressable {...light} style={style}>{inside}</Pressable></Link>
        : onPress ? <Pressable accessibilityRole="button" onPress={onPress} {...light} style={style}>{inside}</Pressable>
          : <View style={styles.row}>{inside}</View>}
      {actions ? <View style={styles.actions}>{actions}</View> : null}
    </View>
  );
}

export function Fact({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <View>
      <Text style={type.small}>{label}</Text>
      <Text style={type.body}>{value || t.none}</Text>
    </View>
  );
}

/** Asks once more before something that takes access away. */
export function Confirm({ label, help, yes, no = t.cancel, onYes }: { label: string; help: string; yes: string; no?: string; onYes: () => Promise<unknown> }) {
  const [asking, setAsking] = useState(false);
  const { busy, problem, run } = useAction();
  if (!asking) return <Button quiet label={label} onPress={() => setAsking(true)} />;
  return (
    <View style={styles.asking}>
      <Text style={type.body}>{help}</Text>
      <Problem>{problem}</Problem>
      <View style={styles.actions}>
        <Button quiet label={yes} busy={busy} onPress={() => void run(async () => { await onYes(); setAsking(false); })} />
        <Button quiet label={no} onPress={() => setAsking(false)} />
      </View>
    </View>
  );
}

export interface Option { value: string; label: string; detail?: string }

/** Shows the current choice; opens in place, so it works the same on a phone and in a browser. */
export function Select({ label, value, options, onChange, empty = '' }: { label: string; value: string; options: Option[]; onChange: (value: string) => void; empty?: string }) {
  const [open, setOpen] = useState(false);
  const chosen = options.find((o) => o.value === value);
  const current = chosen?.label ?? empty;
  return (
    <View style={styles.select}>
      <Text style={type.small}>{label}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${chosen?.detail ? t.teamOf(current, chosen.detail) : current}`} accessibilityState={{ expanded: open }} aria-expanded={open}
        onPress={() => setOpen(!open)} style={styles.box}>
        <View style={styles.grow}>
          <Text style={type.body}>{current}</Text>
          {chosen?.detail ? <Text style={type.small}>{chosen.detail}</Text> : null}
        </View>
        <Text style={type.small}>{open ? '−' : '+'}</Text>
      </Pressable>
      {open && (
        <View accessibilityRole="radiogroup" accessibilityLabel={label}>
          {options.map((o) => <Choice key={o.value} role="radio" label={o.label} detail={o.detail} selected={o.value === value} onPress={() => { onChange(o.value); setOpen(false); }} />)}
        </View>
      )}
    </View>
  );
}

/** Two to four short choices side by side, all visible. */
export function Tabs({ label, value, options, onChange }: { label: string; value: string; options: Option[]; onChange: (value: string) => void }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.tabs}>
      {options.map((o) => (
        <Pressable key={o.value} accessibilityRole="radio" accessibilityState={{ checked: o.value === value }} aria-checked={o.value === value} onPress={() => onChange(o.value)}
          style={[styles.tab, o.value === value && styles.tabChosen]}>
          <Text style={[type.body, styles.tabLabel, o.value === value && styles.tabOn]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** A search or filter kept in the address, so coming back to a list finds it as it was left. */
export function useFilter(name: string): [string, (value: string) => void] {
  const router = useRouter();
  const params = useLocalSearchParams<Record<string, string>>();
  return [params[name] ?? '', (value) => router.setParams({ [name]: value || undefined })];
}

interface FinderProps<T> {
  label: string;
  /** Changes when a filter outside the search box changes. */
  filterKey?: string;
  load: (search: string) => Promise<T[]>;
  row: (item: T) => RowProps;
  empty?: string;
  /** Already chosen, so not offered again. */
  skip?: (item: T) => boolean;
  initial?: string;
  onSearch?: (term: string) => void;
}

/** A search box over a list that the server searches. Used for lists and for picking someone to add. */
export function Finder<T extends { id: string }>({ label, filterKey = '', load, row, empty, skip, initial = '', onSearch }: FinderProps<T>) {
  const [typed, setTyped] = useState(initial);
  const [term, setTerm] = useState(initial);
  useEffect(() => {
    if (typed.trim() === term) return;
    const timer = setTimeout(() => { setTerm(typed.trim()); onSearch?.(typed.trim()); }, 250);
    return () => clearTimeout(timer);
  }, [typed]); // eslint-disable-line react-hooks/exhaustive-deps
  const { data, problem } = useLoad(() => load(term), `${filterKey}|${term}`);
  return (
    <View style={styles.section}>
      <Field label={label} value={typed} onChangeText={setTyped} autoCapitalize="none" autoCorrect={false} autoComplete="off" />
      <Problem>{problem}</Problem>
      {!data && !problem && <ActivityIndicator color={color.court} />}
      {data?.every((item) => skip?.(item)) && <Text style={type.body}>{term || filterKey ? t.noMatch : empty ?? t.nothing}</Text>}
      <View>{data?.filter((item) => !skip?.(item)).map((item) => <Row key={item.id} {...row(item)} />)}</View>
      {data?.length === 200 && <Text style={type.small}>{t.first200}</Text>}
    </View>
  );
}

/** Fields, one main button, and the reason when saving is refused. `check` returns what is missing. */
export function Form({ children, submit, cancel = t.cancel, check, onSubmit, onCancel }: {
  children: ReactNode; submit: string; cancel?: string; check: () => string; onSubmit: () => Promise<unknown>; onCancel?: () => void;
}) {
  const { busy, problem, setProblem, run } = useAction();
  const send = () => {
    const missing = check();
    if (missing) return setProblem(missing);
    void run(onSubmit);
  };
  return (
    <View style={styles.section}>
      {children}
      <Problem>{problem}</Problem>
      <View style={styles.pair}>
        <View style={styles.grow}><Button label={submit} busy={busy} onPress={send} /></View>
        {onCancel && <Button quiet label={cancel} onPress={onCancel} />}
      </View>
    </View>
  );
}

/** Above details that could not be refreshed, so nobody takes old ones for new. */
export function Outdated({ problem, retry }: { problem: string; retry: () => void }) {
  return problem ? <Loading problem={problem} retry={retry} /> : null;
}

export function Loading({ problem, retry }: { problem: string; retry: () => void }) {
  if (!problem) return <ActivityIndicator color={color.court} />;
  return <View style={styles.section}><Problem>{problem}</Problem><Button quiet label={t.tryAgain} onPress={retry} /></View>;
}

const styles = StyleSheet.create({
  section: { gap: space.m },
  line: { borderTopWidth: 1, borderTopColor: color.hairline },
  row: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: space.m, paddingVertical: space.s, marginHorizontal: -12, paddingHorizontal: 12, borderRadius: radius },
  // The highlight sticks out on both sides, so the words in it stay on the edge of the column.
  lit: { backgroundColor: color.wash },
  grow: { flex: 1, minWidth: 0 },
  strong: { fontFamily: fonts.strong },
  chevron: { width: 9, height: 9, borderTopWidth: 2, [`border${ending}Width`]: 2, borderColor: color.line, marginHorizontal: 3, transform: [{ rotate: rtl ? '-45deg' : '45deg' }] },
  band: { paddingBottom: space.l, overflow: 'hidden' },
  bandDetail: { ...type.body, color: color.white, paddingTop: space.s },
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.l },
  pair: { flexDirection: 'row', alignItems: 'center', gap: space.l },
  asking: { gap: space.s, padding: space.m, borderRadius: 20, backgroundColor: color.wash, maxWidth: measure },
  select: { gap: space.s, width: '100%', maxWidth: measure },
  tabs: { flexDirection: 'row', borderRadius: pill, padding: 4, backgroundColor: color.wash, width: '100%', maxWidth: measure },
  tab: { flex: 1, minHeight: 48, justifyContent: 'center', borderRadius: pill },
  tabChosen: { backgroundColor: color.court },
  tabOn: { color: color.white },
  tabLabel: { textAlign: 'center', fontFamily: fonts.strong, color: color.dim },
  box: { minHeight: 52, flexDirection: 'row', alignItems: 'center', borderRadius: radius, borderWidth: 1, borderColor: color.line, backgroundColor: color.page, paddingHorizontal: space.m },
});
