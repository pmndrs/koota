import { mount } from 'svelte';
import '../styles.css';
import App from './app.svelte';

mount(App, { target: document.getElementById('root')! });
