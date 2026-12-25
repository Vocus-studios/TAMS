/** In the order they stand around the wheel, starting at the top. Their words are in the translations, their photos in public/site. */
export const sports: { id: 'swimming' | 'running' | 'football' | 'basketball' | 'volleyball' | 'tennis' | 'fitness'; ages: [number, number] }[] = [
  { id: 'swimming', ages: [6, 16] }, { id: 'running', ages: [7, 17] }, { id: 'football', ages: [6, 17] }, { id: 'basketball', ages: [8, 17] },
  { id: 'volleyball', ages: [9, 17] }, { id: 'tennis', ages: [7, 17] }, { id: 'fitness', ages: [14, 17] },
];
export type SportId = (typeof sports)[number]['id'];
