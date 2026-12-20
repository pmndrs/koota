import { mount } from 'svelte';
import '../react/styles.css';
import App from './app.svelte';

mount(App, { target: document.getElementById('root')! });
