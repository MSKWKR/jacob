import type { Ref } from 'react'

const paths = {
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2c5.5 5.5 5.5 14.5 0 20-5.5-5.5-5.5-14.5 0-20Z',
  moon: 'M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4M19 5l-1.4 1.4M5 19l1.4-1.4M19 19l-1.4-1.4',
  calendar: 'M6 5h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3ZM7.5 3v4m9-4v4M3 10h18',
  camera: 'M9 4h6l2 3h2a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3h2ZM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z',
  mic: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 10v1a7 7 0 0 0 14 0v-1m-7 8v4',
  cash: 'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM5.5 12h.1m12.8 0h.1',
  card: 'M5 4.5h14q3 0 3 3v9q0 3-3 3H5q-3 0-3-3v-9q0-3 3-3ZM2 9h20M6 15h4',
  cod: 'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
  check: 'M5 12l4.5 4.5L19 7',
  plus: 'M12 4v16M4 12h16',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5',
  filter: 'M3 7h10m4 0h4M3 17h4m4 0h10M17 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM11 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  close: 'M6 6l12 12M6 18 18 6',
  next: 'm9 6 6 6-6 6',
  down: 'm6 9 6 6 6-6',
  previous: 'm15 6-6 6 6 6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  trendUp: 'M6.5 17.5 17.5 6.5M9 6.5h8.5V15',
  trendDown: 'M6.5 6.5l11 11M17.5 9v8.5H9',
}

export function Icon({ name, ref }: { name: keyof typeof paths; ref?: Ref<SVGSVGElement> }) {
  return <svg ref={ref} className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name]} /></svg>
}
