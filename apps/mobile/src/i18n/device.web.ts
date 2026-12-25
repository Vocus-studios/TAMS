const LANGUAGE = 'tams.language';

export const device = {
  stored: () => localStorage.getItem(LANGUAGE),
  apply(language: string, rtl: boolean) {
    document.documentElement.lang = language;
    document.documentElement.dir = rtl ? 'rtl' : 'ltr';
  },
  choose(language: string) {
    localStorage.setItem(LANGUAGE, language);
    window.location.reload();
  },
};
