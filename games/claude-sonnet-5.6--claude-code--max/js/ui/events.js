// Turns what happens in the game into messages, sounds, effects and radio
// chatter. The game itself knows nothing about any of them.

import { fmtMoney, fmtLightYears } from '../core/format.js';

const PITCH = { juniper: 1.2, tink: 1.6, gus: 0.7, ada: 1, station: 1.35 };

export function bindEvents(app, game) {
  const { hud, audio, dialogue, renderer } = app;
  const { effects, camera } = renderer;
  const say = (text, tone) => hud.toast(text, tone);
  const on = (type, fn) => game.events.on(type, (payload) => app.game === game && fn(payload));

  on('dialogue', ({ lines }) => dialogue.say(lines));
  on('target', () => camera.auto());
  on('missionNew', ({ mission, distress }) => {
    if (distress) audio.play('alert');
    say(distress ? mission.title.replace('Mayday:', 'Distress call:') : `New ${mission.main ? 'objective' : 'job'}: ${mission.title}`, distress ? 'amber' : '');
  });
  on('missionStage', ({ mission }) => {
    audio.play('chime');
    say(mission.stages[mission.stage].text, 'green');
  });
  on('missionComplete', ({ mission, total, bonuses }) => {
    audio.play('chime');
    if (mission.kind === 'story') audio.play('call');
    say(`${mission.title} complete · +${fmtMoney(total)}`, 'green');
    for (const b of bonuses) say(`${b.label} bonus ${fmtMoney(b.amount)}`, 'green');
  });
  on('missionDropped', ({ mission }) => say(`Dropped: ${mission.title}`));
  on('liftoff', () => effects.dust(game));
  on('landed', ({ body, grade, damage, speed }) => {
    camera.auto();
    effects.dust(game);
    audio.play(grade === 'safe' ? 'thud' : 'crunch');
    const where = body.kind === 'station' ? `Docked at ${body.station.name}` : `Landed on ${body.name}`;
    if (grade === 'safe') say(`${where} · ${speed.toFixed(0)} m/s`);
    else say(`Rough landing on ${body.name} · −${damage} hull`, 'red');
  });
  on('damage', ({ amount }) => {
    if (amount < 3) return;
    audio.play('crunch');
    effects.burst(game, 10, { speed: 25, colour: '#ffb454' });
  });
  on('debris', () => {
    audio.play('debris');
    effects.burst(game, 8, { speed: 30, colour: '#b0a28c' });
  });
  on('destroyed', () => {
    audio.play('boom');
    effects.explode(game);
    dialogue.clear();
  });
  on('runover', (summary) => app.showRunOver(summary));
  on('jumpStart', ({ name, cost, aligned }) => {
    audio.play('jump');
    say(`Jumping to ${name} · ${cost} fuel${aligned ? ' (gold arc)' : ''}`, 'gold');
  });
  on('arrived', ({ system, from }) => {
    camera.auto();
    camera.snap = true;
    effects.clear();
    effects.arrival = 1;
    audio.play('arrive');
    const ly = game.galaxy.distance(from, system.id);
    const sector = system.tier === 0 ? 'home' : `sector ${system.tier}`;
    say(`${system.name} · ${sector} · ${fmtLightYears(ly)} travelled`, 'gold');
    if (system.hazards.length) say(`Hazards here: ${system.hazards.join(', ')}`, 'amber');
  });
  on('reached', ({ name }) => say(`Reached ${name}`));
  on('reference', ({ body }) => {
    if (body.kind !== 'star' && body.kind !== 'barycenter') say(`Now measuring from ${body.kind === 'station' ? body.station.name : body.name}`, 'violet');
  });
  on('assist', ({ gain, bonus, body }) => {
    audio.play('coin');
    say(`Gravity assist from ${body.name}: +${Math.round(gain)} m/s · bonus ${fmtMoney(bonus)} with your next job`, 'green');
  });
  on('scoop', ({ body }) => say(`Scooping fuel from ${body.name}`, 'green'));
  on('bought', () => audio.play('coin'));
  on('sold', ({ value }) => {
    audio.play('coin');
    say(`Sold for ${fmtMoney(value)}`);
  });
  on('towed', ({ fee, booster }) => {
    audio.play('coin');
    say(`Gus ${booster ? 'fitted a booster' : 'delivered fuel'} · fee ${fmtMoney(fee)}`, 'amber');
  });
  on('flareWarning', () => {
    audio.play('alert');
    dialogue.say([{ who: 'tink', text: 'Flare building on the star. Get a world between us and it.' }]);
  });
  on('flare', ({ safe, body }) => say(safe ? `Flare blocked by ${body.name}` : 'Flare hit the ship', safe ? 'green' : 'red'));
  on('jumpCharge', ({ name }) => say(`Jump drive spooling: ${name}`, 'gold'));
  on('aidOn', ({ kind }) => say(`${AIDS[kind]} engaged`, 'green'));
  on('aidOff', ({ kind, reason }) => say(`${AIDS[kind]} off · ${reason}`));
  on('aidDone', ({ kind, status }) => {
    audio.play('chime');
    say(`${AIDS[kind]}: ${status}`, 'green');
  });
  on('aidRefused', ({ text }) => say(text, 'amber'));

  dialogue.onBlip = (who) => audio.play('radio', PITCH[who] ?? 1);
}

const AIDS = { orbit: 'Orbit computer', land: 'Landing computer', approach: 'Rendezvous computer' };
