import { mount } from 'svelte';
import { createClient } from '@supabase/supabase-js';
import App from './App.svelte';
import './app.css';
import { CONFIG } from './config.js';
import { start } from './startup.js';

mount(App, { target: document.querySelector('#app') });

const configured = CONFIG.SUPABASE_URL.startsWith('https://') && !CONFIG.SUPABASE_ANON_KEY.startsWith('PASTE');
start(configured && (() => createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
  auth: { persistSession: true, detectSessionInUrl: true },
})));
