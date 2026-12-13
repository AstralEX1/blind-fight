// Original practice pictograms. The card skin supplies the ink colour and size.
const paths: Record<string, string> = {
  upg_double_shot: 'M6 42 32 16q11-10 23-9-1 13-10 22L19 55zM3 46l12 12-4 4L0 51zM27 51l22-22q6-5 12-4 0 8-6 15L37 58zM23 55l9 7h-9l-4-4z',
  mis_bouncer: 'M6 51h23v8H6zM7 41l7-17 7 6 8-15 12 5 7-14 10 16-7 15-10-7-7 14-13-6-5 7zM40 54l8-14 12 6-5 13z',
  mis_extremes: 'M31 5h2v54h-2zM3 32l17-17v11h7v12h-7v11zM61 32L44 15v11h-7v12h7v11zM4 8h13v5H9v8H4zM60 56H47v-5h8v-8h5z',
  mis_reversal: 'M31 6l24 8v10l-8 3v-7l-16-5-16 5v14q2 11 16 18l9-7h11Q46 54 31 61 7 50 7 33V14zM19 30l16-12v8q27-3 24 20-6-15-24-11v8z',
  mis_clean_cut: 'M29 52Q6 37 6 23C6 6 22 5 30 17 41 4 55 9 54 24l-8 8-4-9-4 10-10 4 8 4zM45 28l4 12 12 4-12 4-4 12-4-12-11-4 11-4z',
  vul_wrong_foot: 'M5 55h54v5H5zM4 19l7-6 19 25 13-19-9-5 22-7 1 24-7-6-19 27zM6 38l10 7-4 5zM57 39l-7 11-5-5z',
  vul_crossfire: 'M5 6l15 4-4 4 13 13-5 5-13-13-4 4zM59 6l-15 4 4 4-13 13 5 5 13-13 4 4zM4 58l5-16 4 4 11-11 5 5-11 11 4 4zM60 58l-5-16-4 4-11-11-5 5 11 11-4 4zM32 25l7 7-7 7-7-7z',
  vul_ledge: 'M5 29h27v8l-6 4v17H5zM40 8a7 7 0 1 0 .01 0zM33 24l7 2 6 11-5 4-5-9-6-6-11-7 5-5zM52 30h5v16h5L54 58 44 46h8z',
  vul_counter: 'M31 5a27 27 0 1 1-26 33h8a19 19 0 1 0 8-22l6 8H5V3l9 7A27 27 0 0 1 31 5zM28 16h8v14l10 7-5 7-13-10z',
  int_double_match: 'M22 10a22 22 0 1 0 0 44c3 0 5-.6 7-1.2l-7-7a14 14 0 1 1 0-27.6l7-7Q26 10 22 10zM42 10a22 22 0 1 1 0 44q-4 0-7-1.2l7-7a14 14 0 1 0 0-27.6l-7-7Q38 10 42 10zM32 13l10 19-10 19-10-19z',
  int_shutout: 'M32 4L57 13v17Q56 48 32 61 8 48 7 30V13zM32 13L15 19v10q0 12 17 22 17-10 17-22V19zM32 19a12 12 0 1 1-.01 0zM32 26a5 5 0 1 0 .01 0z',
};

export function practiceArt(id: string): string {
  const path = paths[id];
  return path ? `<svg class="cv-art" aria-hidden="true" focusable="false" viewBox="0 0 64 64"><path fill="currentColor" fill-rule="evenodd" d="${path}"/></svg>` : '';
}
