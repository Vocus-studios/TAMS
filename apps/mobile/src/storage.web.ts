/** Without "Remember me" the session lives only as long as the browser tab. */
export const storage = {
  get: async (key: string) => sessionStorage.getItem(key) ?? localStorage.getItem(key),
  set: async (key: string, value: string, keep: boolean) => {
    (keep ? sessionStorage : localStorage).removeItem(key);
    (keep ? localStorage : sessionStorage).setItem(key, value);
  },
  remove: async (key: string) => {
    sessionStorage.removeItem(key);
    localStorage.removeItem(key);
  },
};
