import type { CSSProperties } from 'react'

interface Style {
  colors: CSSProperties & { '--series': string; '--symbol': string }
  /** Stroke path on a 24 by 24 grid. */
  icon: string
}

const STYLES: Record<string, Style> = {
  Food: {
    colors: { '--series': '#f5ae37', '--symbol': '#a2590d' },
    icon: 'M3 11h18c0 4-2.4 7-6 8.4V21H9v-1.6C5.4 18 3 15 3 11zM9.5 7.5c-1.5-1.5 1.5-2.5 0-4.5M14.5 7.5c-1.5-1.5 1.5-2.5 0-4.5',
  },
  Transportation: {
    colors: { '--series': '#77afe2', '--symbol': '#265e98' },
    icon: 'M5 4h14v13H5zM5 11h14M8 17v3M16 17v3M8.5 14h.01M15.5 14h.01',
  },
  Clothes: {
    colors: { '--series': '#e3a1c9', '--symbol': '#943661' },
    icon: 'M8 4L3 7.5l2.5 4L8 10v10h8V10l2.5 1.5 2.5-4L16 4c-.8 1.7-2.2 2.5-4 2.5S8.8 5.7 8 4z',
  },
  Electronics: {
    colors: { '--series': '#8e9ad6', '--symbol': '#404f9c' },
    icon: 'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4',
  },
  Housing: {
    colors: { '--series': '#58a0aa', '--symbol': '#20626b' },
    icon: 'M4 11l8-7 8 7v9H4zM10 20v-6h4v6',
  },
  Utilities: {
    colors: { '--series': '#f38b77', '--symbol': '#ad4633' },
    icon: 'M13 3L5 14h6l-1 7 8-11h-6z',
  },
  Health: {
    colors: { '--series': '#d88591', '--symbol': '#8c3441' },
    icon: 'M9 4h6v5h5v6h-5v5H9v-5H4V9h5z',
  },
  Education: {
    colors: { '--series': '#acc66a', '--symbol': '#526a20' },
    icon: 'M12 6.5C10 5 7 4.5 3 4.5V18c4 0 7 .5 9 2 2-1.5 5-2 9-2V4.5c-4 0-7 .5-9 2zM12 6.5V20',
  },
  Shopping: {
    colors: { '--series': '#63b59a', '--symbol': '#20694f' },
    icon: 'M5.5 8h13L20 21H4zM9 11V7a3 3 0 0 1 6 0v4',
  },
  Entertainment: {
    colors: { '--series': '#ac93dc', '--symbol': '#65429d' },
    icon: 'M3 7h18v3.2a1.9 1.9 0 0 0 0 3.6V17H3v-3.2a1.9 1.9 0 0 0 0-3.6zM14.5 10v.01M14.5 14v.01',
  },
  Other: {
    colors: { '--series': '#c19a74', '--symbol': '#704520' },
    icon: 'M4 4h8l8.5 8.5-8 8L4 12zM8.5 8.5h.01',
  },
}

/** Categories are editable on the server, so a name that is not listed here gets a plain tile. */
export function categoryStyle(category: string | null): Style | undefined {
  return category !== null && Object.hasOwn(STYLES, category) ? STYLES[category] : undefined
}
