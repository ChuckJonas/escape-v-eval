import { SeededRandom } from './random.js';
import * as math from './math.js';
const STAR_NAMES = [
    'Sirius', 'Canopus', 'Rigil', 'Vega', 'Arcturus', 'Altair', 'Aldebaran', 'Spica',
    'Antares', 'Polaris', 'Deneb', 'Betelgeuse', 'Regulus', 'Castor', 'Pollux', 'Fomalhaut',
];
const PLANET_NAMES = [
    'Terra', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune',
    'Kepler', 'Proxima', 'Tau', 'Epsilon', 'Zeta', 'Eta', 'Theta', 'Iota',
];
const MOON_NAMES = [
    'Luna', 'Io', 'Europa', 'Ganymede', 'Titan', 'Enceladus', 'Mimas',
    'Phobos', 'Deimos', 'Miranda', 'Triton', 'Charon',
];
const COLORS = [
    '#FF6B6B', // Red dwarf
    '#FDB813', // Yellow
    '#4ECDC4', // Cyan
    '#95E1D3', // Teal
    '#F38181', // Pink
    '#AA96DA', // Purple
    '#FCBAD3', // Light pink
    '#A8D8EA', // Light blue
];
function getSectorSeed(sectorX, sectorY) {
    // Deterministic seed from sector coordinates
    return Math.abs((sectorX * 73856093) ^ (sectorY * 19349663)) >>> 0;
}
function generateStarName(rng) {
    const name = rng.choice(STAR_NAMES);
    const suffix = String.fromCharCode(65 + rng.range(0, 26)); // A-Z
    const number = rng.range(1, 1000);
    return `${name} ${suffix}-${number}`;
}
function generatePlanetName(rng, index) {
    return `${rng.choice(PLANET_NAMES)} ${index + 1}`;
}
function generateMoonName(rng) {
    return rng.choice(MOON_NAMES);
}
export function generateStar(rng, x, y) {
    const starType = rng.range(0, 100);
    let mass;
    let radius;
    let color;
    if (starType < 70) {
        // Red dwarf
        mass = rng.range(2, 6) * 1e29;
        radius = rng.range(5, 10) * 1e7;
        color = '#FF6B6B';
    }
    else if (starType < 95) {
        // Yellow/Sun-like
        mass = rng.range(8, 15) * 1e29;
        radius = rng.range(10, 15) * 1e7;
        color = '#FDB813';
    }
    else {
        // Blue/massive
        mass = rng.range(20, 40) * 1e29;
        radius = rng.range(15, 25) * 1e7;
        color = '#4ECDC4';
    }
    return {
        id: `star_${x}_${y}`,
        type: 'star',
        name: generateStarName(rng),
        position: math.vec(x, y),
        velocity: math.vec(0, 0),
        radius,
        mass,
        color,
        hasAtmosphere: false,
        hasStation: false,
    };
}
export function generatePlanets(rng, star, systemX, systemY) {
    const planets = [];
    const planetCount = rng.range(2, 5);
    for (let i = 0; i < planetCount; i++) {
        // Orbit radius from star: exponential distribution
        // First planet: 20-50x star radius, outer planets further out
        const baseOrbit = star.radius * (20 + i * 15);
        const orbitRadius = baseOrbit * (1 + rng.range(0, 3));
        const angle = rng.range(0, 360) * Math.PI / 180;
        const planetType = rng.range(0, 100);
        let radius;
        let mass;
        let color;
        let hasAtmosphere;
        if (planetType < 40) {
            // Rocky
            radius = rng.range(5, 10) * 1e6;
            mass = rng.range(2, 8) * 1e23;
            color = rng.choice(['#A0826D', '#8B7765', '#CD853F']);
            hasAtmosphere = rng.boolean(0.4);
        }
        else if (planetType < 70) {
            // Water world
            radius = rng.range(8, 12) * 1e6;
            mass = rng.range(5, 12) * 1e23;
            color = '#4ECDC4';
            hasAtmosphere = true;
        }
        else {
            // Gas giant
            radius = rng.range(20, 40) * 1e6;
            mass = rng.range(100, 500) * 1e23;
            color = rng.choice(['#FFD700', '#FFA500', '#FF8C00']);
            hasAtmosphere = true;
        }
        // Position relative to star
        const posX = star.position.x + Math.cos(angle) * orbitRadius;
        const posY = star.position.y + Math.sin(angle) * orbitRadius;
        const planet = {
            id: `planet_${systemX}_${systemY}_${i}`,
            type: 'planet',
            name: generatePlanetName(rng, i),
            position: math.vec(posX, posY),
            velocity: math.vec(0, 0),
            radius,
            mass,
            color,
            hasAtmosphere,
            hasStation: rng.boolean(0.3),
            orbitParent: star,
            orbitRadius,
            orbitPeriod: 2 * Math.PI * Math.sqrt(orbitRadius ** 3 / star.mass),
            orbitPhase: angle,
            rotation: rng.range(0, 360),
        };
        planets.push(planet);
        // Add moons
        const moonCount = rng.range(0, 3);
        for (let m = 0; m < moonCount; m++) {
            const moonOrbitRadius = planet.radius * rng.range(5, 20);
            const moonAngle = rng.range(0, 360) * Math.PI / 180;
            const moonX = planet.position.x + Math.cos(moonAngle) * moonOrbitRadius;
            const moonY = planet.position.y + Math.sin(moonAngle) * moonOrbitRadius;
            const moon = {
                id: `moon_${systemX}_${systemY}_${i}_${m}`,
                type: 'moon',
                name: generateMoonName(rng),
                position: math.vec(moonX, moonY),
                velocity: math.vec(0, 0),
                radius: rng.range(2, 6) * 1e6,
                mass: rng.range(2, 30) * 1e21,
                color: rng.choice(['#B0B0B0', '#808080', '#A9A9A9']),
                hasAtmosphere: false,
                hasStation: rng.boolean(0.1),
                orbitParent: planet,
                orbitRadius: moonOrbitRadius,
                orbitPeriod: 2 * Math.PI * Math.sqrt(moonOrbitRadius ** 3 / planet.mass),
                orbitPhase: moonAngle,
            };
            planets.push(moon);
        }
    }
    return planets;
}
export function generateStarSystem(sectorX, sectorY, systemIndex) {
    const seed = getSectorSeed(sectorX, sectorY) ^ systemIndex;
    const rng = new SeededRandom(seed);
    const systemLocalX = rng.range(0, 1000) * 1e9;
    const systemLocalY = rng.range(0, 1000) * 1e9;
    const star = generateStar(rng, systemLocalX, systemLocalY);
    const planets = generatePlanets(rng, star, sectorX, sectorY);
    return {
        id: `sys_${sectorX}_${sectorY}_${systemIndex}`,
        x: sectorX,
        y: sectorY,
        seed,
        primaryStar: star,
        bodies: [star, ...planets],
        missions: generateMissions(rng, [star, ...planets]),
        discovered: false,
        lastVisit: 0,
    };
}
function generateMissions(rng, bodies) {
    const missions = [];
    const planetBodies = bodies.filter(b => b.type === 'planet' && b.hasStation);
    if (planetBodies.length < 2)
        return missions;
    const missionCount = rng.range(1, 3);
    for (let i = 0; i < missionCount; i++) {
        const origin = rng.choice(planetBodies);
        const destination = rng.choice(planetBodies.filter(b => b !== origin));
        const mission = {
            id: `mission_${origin.id}_${destination.id}_${i}`,
            type: rng.choice(['cargo', 'rescue', 'exploration']),
            origin,
            destination,
            reward: rng.range(100, 500),
            difficulty: rng.range(1, 5),
            completed: false,
        };
        missions.push(mission);
    }
    return missions;
}
export function generateSector(sectorX, sectorY) {
    const systemCount = new SeededRandom(getSectorSeed(sectorX, sectorY)).range(1, 3);
    const systems = [];
    for (let i = 0; i < systemCount; i++) {
        systems.push(generateStarSystem(sectorX, sectorY, i));
    }
    return systems;
}
