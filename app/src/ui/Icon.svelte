<script module lang="ts">
  // The paths of the interface's icons, on a grid of 20 by 20. Straight strokes are at half units.
  // At 20 px that is the middle of a pixel, which makes them as dark as slanted strokes.
  const SIGNS = {
    left: 'M12 4.5 6.5 10l5.5 5.5',
    right: 'M8 4.5l5.5 5.5L8 15.5',
    up: 'M4.5 12.5 10 7l5.5 5.5',
    down: 'M4.5 7.5 10 13l5.5-5.5',
    close: 'M5 5l10 10M15 5 5 15',
    bookmark: 'M6.5 3.5h7v12.5L10 13l-3.5 3z',
    expand: 'M12 3.5h4.5V8M16.5 3.5 11 9M8 16.5H3.5V12M3.5 16.5 9 11',
    shrink: 'M11.5 4v4.5H16M11.5 8.5l5-5M8.5 16v-4.5H4M8.5 11.5l-5 5',
    more: 'M3.75 10a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0zM8.75 10a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0zM13.75 10a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0z',
    contents: 'M7.5 4.5h9M7.5 9.5h9M7.5 14.5h9M3.5 4.5h.01M3.5 9.5h.01M3.5 14.5h.01',
    find: 'M9 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 1 0 0-11M13 13l3.5 3.5',
    type: 'M3 15.5l4-11 4 11M4.5 11.5h5M12.5 15.5l2.5-7 2.5 7M13.4 13.5h3.2',
    help: 'M10 17.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15zM8 8a2 2 0 1 1 2.9 1.8c-.5.3-.9.7-.9 1.4M10 14h.01',
    note: 'M4.5 4.5h11v8h-7l-3 3v-3h-1z',
    copy: 'M9 7.5h5A1.5 1.5 0 0 1 15.5 9v5a1.5 1.5 0 0 1-1.5 1.5H9A1.5 1.5 0 0 1 7.5 14V9A1.5 1.5 0 0 1 9 7.5zM12.5 7.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2',
    remove: 'M4.5 6.5h11M8.5 6.5v-2h3v2M6 6.5l.8 9h6.4l.8-9M8.5 9.5v3M11.5 9.5v3',
  };
  export type Sign = keyof typeof SIGNS;
</script>

<script lang="ts">
  /** `filled` draws an icon as switched on, such as the bookmark of a page that has one. */
  let { sign, size = 20, filled = false }: { sign: Sign; size?: number; filled?: boolean } = $props();
</script>

<svg class={{ points: sign === 'more', filled }} viewBox="0 0 20 20" width={size} height={size} aria-hidden="true">
  <path d={SIGNS[sign]} />
</svg>

<style>
  svg {
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: var(--stroke);
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  /* The three dots are filled shapes, not strokes. */
  .points {
    fill: currentColor;
    stroke: none;
  }
  .filled {
    fill: var(--accent);
    stroke: var(--accent);
  }
</style>
