<script>
  import { state as app } from './store.svelte.js';

  const tabs = [
    { key: 'pick', label: 'Choose meals', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></svg>' },
    { key: 'week', label: 'Menu', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 2.5V6M16 2.5V6"/></svg>' },
    { key: 'budget', label: 'Budget', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M16.5 13.5h.01M3 7l13-3.6L17.5 7"/></svg>' },
    { key: 'summary', label: 'Summary', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 3.5h12V21l-2.4-1.7L13.2 21l-2.4-1.7L8.4 21 6 19.3z"/><path d="M9.5 8.5h5M9.5 12.5h5"/></svg>' },
    { key: 'history', label: 'History', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>' },
  ];
</script>

<nav class="tabbar">
  {#each tabs as tab}
    <a href="#/{tab.key}" class:is-active={app.route === tab.key}>{@html tab.icon}<span>{tab.label}</span></a>
  {/each}
</nav>
