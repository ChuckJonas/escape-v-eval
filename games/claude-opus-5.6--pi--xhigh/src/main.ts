import './ui/styles.css';
import { App } from './ui/app.ts';

const app = new App(
  document.querySelector<HTMLCanvasElement>('#view')!,
  document.querySelector<HTMLElement>('#hud')!,
  document.querySelector<HTMLElement>('#screens')!,
);
app.start();

// Lets the tests look inside.
(window as unknown as { app: App }).app = app;
