import raw from './seal.svg?raw';
import './seal.css';

/** The one privacy symbol: a violet wax seal over a blindfolded eye. Decorative; the caller names the state in text. */
export const sealSvg = (cls = ''): string => cls ? raw.replace('class="bf-seal"', `class="bf-seal ${cls}"`) : raw;
