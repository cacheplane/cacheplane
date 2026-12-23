// SPDX-License-Identifier: MIT
import { isDeepStrictEqual } from 'node:util';
import { expect, test } from 'vitest';
import { create, finish, push } from '../index';
import type { AstNode, JsonValue, StreamState } from '../index';

// Deterministic, so a failure can be repeated from its seed.
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function value(next: () => number, depth: number): unknown {
  const pick = Math.floor(next() * (depth > 4 ? 5 : 8));
  if (pick === 0) return null;
  if (pick === 1) return next() > 0.5;
  if (pick === 2) return Math.round(next() * 1e4) / 100;
  if (pick === 3) return -Math.floor(next() * 1e6);
  if (pick === 4) return 'a"\\\n\u2028é'.slice(0, Math.floor(next() * 7));
  const size = Math.floor(next() * 5);
  if (pick === 5) return Array.from({ length: size }, () => value(next, depth + 1));
  const entries = Array.from({ length: size }, () => [
    ['a', 'b', '', '__proto__', 'toString', 'c'][Math.floor(next() * 6)],
    value(next, depth + 1),
  ]);
  return Object.fromEntries(entries);
}

/** What a container's value must be, derived again from its children. */
function expected(state: StreamState, id: number): JsonValue | undefined {
  const node = state.nodes[id];
  if (node.kind === 'array')
    return node.children.map((child) => expected(state, child) as JsonValue);
  if (node.kind === 'object')
    return Object.fromEntries(
      node.keys.map((key, i) => [key, expected(state, node.children[i]) as JsonValue]),
    );
  return node.value;
}

const deepFreeze = (state: StreamState) => {
  for (const node of state.nodes) {
    Object.freeze(node);
    if ('children' in node) Object.freeze(node.children);
    if ('keys' in node) Object.freeze(node.keys);
    Object.freeze(node.value);
  }
  Object.freeze(state.nodes);
  return Object.freeze(state);
};

test('any chunking gives the same tree, keeps every value current and never writes to an earlier state', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const next = random(seed);
    let text = JSON.stringify(value(next, 0), null, next() > 0.5 ? 1 : 0);
    // Break some of them: cut the end off, or damage one character.
    const damage = next();
    if (damage < 0.2) text = text.slice(0, Math.floor(next() * text.length));
    else if (damage < 0.4) {
      const at = Math.floor(next() * text.length);
      text = text.slice(0, at) + ',}]x"'[Math.floor(next() * 5)] + text.slice(at + 1);
    }

    let one = create();
    for (const ch of text) one = push(one, ch);
    const byCharacter = finish(one);

    let state = create();
    let at = 0;
    while (at < text.length) {
      const size = 1 + Math.floor(next() * 12);
      // A write to the state before this chunk throws: it is frozen.
      const after = push(deepFreeze(state), text.slice(at, at + size));
      expect(after, `seed ${seed}`).not.toHaveProperty('draft');
      if (after.rootId !== null)
        expect(after.nodes[after.rootId].value, `seed ${seed}`).toEqual(
          expected(after, after.rootId),
        );
      after.nodes.forEach((node: AstNode, id) => {
        const before = state.nodes[id];
        if (before && before !== node)
          expect(isDeepStrictEqual(node, before), `seed ${seed} node ${id}`).toBe(false);
      });
      state = after;
      at += size;
    }
    state = finish(deepFreeze(state));
    expect(state, `seed ${seed}`).toEqual(byCharacter);
    if (damage >= 0.4) {
      expect(state.complete, `seed ${seed}`).toBe(true);
      expect(state.nodes[state.rootId as number].value).toEqual(JSON.parse(text));
    }
  }
});

test('the cost of a chunk does not multiply with the number of nodes', () => {
  // Counts copied node lists, not time: one per push, however many nodes.
  const slice = Array.prototype.slice;
  let copies = 0;
  Array.prototype.slice = function (this: unknown[], ...args) {
    if (this.length > 500) copies += 1;
    return slice.apply(this, args as []);
  };
  try {
    const text = JSON.stringify(Array.from({ length: 2000 }, (_, id) => ({ id })));
    let state = push(create(), text.slice(0, text.length / 2));
    state = push(state, text.slice(text.length / 2));
    expect(finish(state).complete).toBe(true);
  } finally {
    Array.prototype.slice = slice;
  }
  expect(copies).toBeLessThan(5);
});
