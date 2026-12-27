/**
 * The targets menu: a map of the star system (or the galaxy chart) beside the
 * list of every place the ship can head for, with its distance and what it
 * offers.  Choosing a place makes it the target.
 */

import { currentStep } from '../game/missions';
import { listPlaces, type PlaceEntry } from '../game/places';
import type { Run } from '../game/run';
import { sameTarget, type Target } from '../game/targets';
import { SystemMap, drawGalaxyChart, fitCanvas } from '../render/maps';
import { fmtDist } from '../render/style';
import { button, el } from './dom';
import type { Host, Screen } from './screens';

const GROUP_TITLES: Record<PlaceEntry['group'], string> = {
  mission: 'MISSIONS',
  port: 'PORTS',
  body: 'WORLDS',
  gate: 'GATES TO OTHER SYSTEMS',
};

export class MapScreen implements Screen {
  readonly closable = true;
  private chart: 'system' | 'galaxy' = 'system';
  private canvas: HTMLCanvasElement | null = null;
  private readonly map = new SystemMap();
  private places: PlaceEntry[] = [];

  render(host: Host, redraw: () => void): HTMLElement {
    const run = host.run;
    const system = run.system;
    this.places = listPlaces(run);

    const choose = (p: PlaceEntry): void => {
      const mission = run.missions.find((m) => m.id === p.mission);
      if (mission) {
        run.follow(mission);
        run.signals.push('target');
      } else {
        run.setTarget(p.target, p.name);
      }
      redraw();
    };

    const list = el('div', { class: 'places', 'data-scroll': '1' });
    let group = '';
    this.places.forEach((p, i) => {
      if (p.group !== group) {
        group = p.group;
        list.append(el('h2', { text: GROUP_TITLES[p.group] }));
      }
      list.append(
        el(
          'button',
          { type: 'button', class: p.current ? 'place current' : 'place', 'data-key': `place-${i}`, 'data-autofocus': p.current ? '1' : undefined, onclick: () => choose(p) },
          el('span', { class: 'name', text: p.current ? `${p.name}  ▸ TARGET` : p.name }),
          el('span', { class: 'dist', text: fmtDist(p.distance) }),
          el('span', { class: 'detail', text: p.detail }),
          p.caution ? el('span', { class: 'caution', text: p.caution }) : null,
        ),
      );
    });

    const canvas = el('canvas');
    this.canvas = canvas;
    canvas.addEventListener('click', (ev) => {
      if (this.chart !== 'system') return;
      const rect = canvas.getBoundingClientRect();
      const picked = this.map.pick(ev.clientX - rect.left, ev.clientY - rect.top);
      if (!picked) return;
      const entry = this.entryFor(picked);
      if (entry) choose(entry);
    });

    const tab = (id: 'system' | 'galaxy', text: string): HTMLButtonElement =>
      button(
        text,
        () => {
          this.chart = id;
          redraw();
        },
        { 'aria-selected': String(this.chart === id), 'data-key': `chart-${id}` },
      );

    const depth = system.depth;
    return el(
      'div',
      { class: 'sheet' },
      el(
        'div',
        { class: 'sheet-head' },
        el('div', null, el('h1', { text: 'TARGETS' }), el('div', { class: 'sub', text: `${system.name} system · ${depth === 0 ? 'home' : `${depth} ${depth === 1 ? 'jump' : 'jumps'} from home`}` })),
        button('CLOSE', () => host.resume(), { class: 'primary', 'data-key': 'close' }),
      ),
      el(
        'div',
        { class: 'map-layout' },
        el('div', null, el('div', { class: 'tabs' }, tab('system', 'SYSTEM MAP'), tab('galaxy', 'GALAXY CHART')), canvas),
        list,
      ),
      el('p', { class: 'dim', text: host.touch ? 'Tap a place to make it the target.' : 'Click a place, or use the arrow keys and Enter, to make it the target. T or Esc closes.' }),
    );
  }

  /** The list row that stands for a place picked on the map. */
  private entryFor(t: Target): PlaceEntry | null {
    const rows = this.places.filter((p) => p.group !== 'mission' && sameTarget(p.target, t));
    return rows.find((p) => p.group === 'port') ?? rows[0] ?? null;
  }

  paint(host: Host): void {
    const canvas = this.canvas;
    if (!canvas) return;
    const run: Run = host.run;
    const { ctx, w, h } = fitCanvas(canvas);
    if (this.chart === 'system') {
      this.map.draw(ctx, w, h, {
        system: run.system,
        eph: run.world.eph,
        routeNames: run.routeNames(),
        ship: run.ship,
        target: run.target,
        sites: run.sites(),
      });
    } else {
      const marks: string[] = [];
      for (const m of run.missions) {
        const s = currentStep(m).system;
        if (s !== null && s !== run.system.id && !marks.includes(s)) marks.push(s);
      }
      drawGalaxyChart(ctx, w, h, { galaxy: run.galaxy, current: run.system.id, visited: run.visited, marks });
    }
  }

  key(key: string, host: Host, redraw: () => void): boolean {
    if (key === 't') {
      host.resume();
      return true;
    }
    if (key === 'tab') {
      host.run.nextMissionTarget();
      redraw();
      return true;
    }
    return false;
  }
}
