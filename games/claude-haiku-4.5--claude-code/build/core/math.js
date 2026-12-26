const EPSILON = 1e-10;
export function vec(x, y) {
    return { x, y };
}
export function add(a, b) {
    return { x: a.x + b.x, y: a.y + b.y };
}
export function sub(a, b) {
    return { x: a.x - b.x, y: a.y - b.y };
}
export function mul(v, s) {
    return { x: v.x * s, y: v.y * s };
}
export function div(v, s) {
    return { x: v.x / s, y: v.y / s };
}
export function dot(a, b) {
    return a.x * b.x + a.y * b.y;
}
export function cross2d(a, b) {
    return a.x * b.y - a.y * b.x;
}
export function length(v) {
    return Math.sqrt(v.x * v.x + v.y * v.y);
}
export function lengthSq(v) {
    return v.x * v.x + v.y * v.y;
}
export function normalize(v) {
    const len = length(v);
    if (len < EPSILON)
        return { x: 0, y: 0 };
    return div(v, len);
}
export function distance(a, b) {
    return length(sub(a, b));
}
export function distanceSq(a, b) {
    return lengthSq(sub(a, b));
}
export function lerp(a, b, t) {
    return a + (b - a) * t;
}
export function lerpVec(a, b, t) {
    return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
}
export function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
}
export function clampVec(v, maxLen) {
    const len = length(v);
    if (len > maxLen)
        return mul(normalize(v), maxLen);
    return v;
}
export function angle(v) {
    return Math.atan2(v.y, v.x);
}
export function fromAngle(angle, len = 1) {
    return { x: Math.cos(angle) * len, y: Math.sin(angle) * len };
}
export function rotateAngle(angle, rotation) {
    return angle - rotation;
}
export function angleDiff(a, b) {
    let diff = b - a;
    while (diff > Math.PI)
        diff -= 2 * Math.PI;
    while (diff < -Math.PI)
        diff += 2 * Math.PI;
    return diff;
}
