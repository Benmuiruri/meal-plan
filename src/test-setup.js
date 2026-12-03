// jsdom has no matchMedia; Svelte's reduced-motion check reads it as soon as it is imported
window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
