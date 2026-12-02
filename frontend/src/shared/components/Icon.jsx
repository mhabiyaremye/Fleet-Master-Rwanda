import "./Icon.css";

// Small original inline outline glyphs. Names are restricted to this local registry.
// Icons accompany visible labels and are deliberately decorative for assistive technology.
const glyphs = {
  back: <path d="M20 12H4m7-7-7 7 7 7"/>,
  menu: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M5.5 8h1m-1 4h1m-1 4h1"/></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></>,
  lock: <><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/></>,
  identity: <><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8" cy="10" r="2"/><path d="M5 16a3 3 0 0 1 6 0m3-6h4m-4 4h4"/></>,
  location: <><path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></>,
  signal: <><circle cx="12" cy="18" r="1.5"/><path d="M8 14a6 6 0 0 1 8 0M5 10a10 10 0 0 1 14 0M2 6a14 14 0 0 1 20 0"/></>,
  overview: <><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="11" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="18" width="7" height="3" rx="1"/></>,
  vehicle: <><path d="m5 11 2-5h10l2 5M4 11h16a1 1 0 0 1 1 1v6H3v-6a1 1 0 0 1 1-1ZM5 18v3m14-3v3M6 15h2m8 0h2"/></>,
  add: <><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></>,
  maintenance: <><path d="M15 3a6 6 0 0 0-6 8l-6 6a2.8 2.8 0 0 0 4 4l6-6a6 6 0 0 0 8-6l-4 4-4-4 4-4Z"/></>,
  fuel: <><rect x="3" y="3" width="11" height="18" rx="1.5"/><path d="M5 21h11M6 6h5v5H6zM14 13h2a2 2 0 0 1 2 2v3a2 2 0 0 0 4 0v-7l-4-4"/></>,
  eye: <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></>,
  "eye-off": <><path d="m3 3 18 18M10 5a11 11 0 0 1 2 0c6 0 10 7 10 7a16 16 0 0 1-3 3M6 6c-3 2-4 6-4 6s4 7 10 7a12 12 0 0 0 5-1"/></>,
  user: <><circle cx="12" cy="7.5" r="3.5"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/></>,
  users: <><circle cx="9" cy="7" r="3"/><path d="M2 20v-2a7 7 0 0 1 14 0v2M16 4a3 3 0 0 1 0 6m2 3a6 6 0 0 1 4 6v1"/></>,
  approved: <><circle cx="9" cy="7" r="3"/><path d="M2 20v-2a7 7 0 0 1 12-5m2 4 2 2 4-5"/></>,
  deactivated: <><circle cx="9" cy="7" r="3"/><path d="M2 20v-2a7 7 0 0 1 12-5m3 2 5 5m0-5-5 5"/></>,
  clock: <><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></>,
  refresh: <><path d="M20 9a8 8 0 0 0-14-3L3 9m0-5v5h5M4 15a8 8 0 0 0 14 3l3-3m0 5v-5h-5"/></>,
  logout: <><path d="M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5M9 12h12m-4-4 4 4-4 4"/></>,
  check: <path d="m5 12 4 4 10-10"/>,
  close: <path d="m6 6 12 12M18 6 6 18"/>,
  route: <><circle cx="5" cy="5" r="2"/><circle cx="19" cy="19" r="2"/><path d="M7 5h9a4 4 0 0 1 0 8H8a3 3 0 0 0 0 6h9"/></>,
  alert: <><circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 4h.01"/></>,
  shield: <><path d="m12 3 8 3v6c0 4-3 7-8 9-5-2-8-5-8-9V6z"/><path d="m8 12 3 3 5-6"/></>,
  wallet: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M21 10h-5a2 2 0 0 0 0 4h5m-5-2h.01"/></>,
  search: <><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></>,
  details: <><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></>,
  electricity: <path d="m13 2-8 12h7l-1 8 8-12h-7z"/>,
};
export default function Icon({ name }) {
  const glyph = Object.hasOwn(glyphs, name) ? glyphs[name] : null;
  if (!glyph) return null;
  return <svg className="fmr-icon" data-icon={name} viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{glyph}</svg>;
}
