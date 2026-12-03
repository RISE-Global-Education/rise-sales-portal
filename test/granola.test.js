// Daily Checkin: a Granola summary becomes one short paragraph. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { condense } = require('../lib/granola');

const MD = `### Candidate Profile

- Bissi Medir, 10th grade
- Interests: math, engineering
- Goal: engineering early

### Program Overview

- 10-week program: original research paper
- Three support roles:
  - Research mentor: academic guidance
  - Writing coach: drafts

### Pricing

- Program fee: $3,250
- Payment: full or Klarna

### Next Steps

- Send Bissi the application link
- Send paper examples
`;

test('one paragraph: first point of each section, no headings, no sub-bullets, no list marks', () => {
  const p = condense(MD);
  assert.equal(p, 'Bissi Medir, 10th grade. 10-week program: original research paper. Program fee: $3,250. Send Bissi the application link.');
  assert.ok(!/\n|^#|^- |Research mentor/.test(p));
});

test('few sections: two points each; long points are clipped; the paragraph stays short', () => {
  assert.equal(condense('### A\n- one\n- two\n- three\n### B\n- four'), 'one. two. four.');
  const long = condense('### A\n- ' + 'word '.repeat(80));
  assert.ok(long.length < 200 && long.endsWith('….'));
  const many = condense(Array.from({ length: 60 }, (_, i) => `### S${i}\n- ${'point '.repeat(20)}${i}`).join('\n'));
  assert.ok(many.length <= 900);
});

test('no markdown: the start of the plain text; nothing: empty', () => {
  assert.equal(condense('', 'Just some text\nover two lines'), 'Just some text over two lines');
  assert.equal(condense('', ''), '');
});
