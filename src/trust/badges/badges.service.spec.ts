import { qualifies } from './badges.service';

describe('Trusted adopter rule', () => {
  it('requires an active user, at least 3 evidenced adoptions, and a score of 80', () => {
    expect(qualifies(80, true, 3)).toBe(true);
    expect(qualifies(79.99, true, 3)).toBe(false);
    expect(qualifies(90, true, 2)).toBe(false);
    expect(qualifies(90, false, 4)).toBe(false);
  });
});
